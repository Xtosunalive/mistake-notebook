import { moment } from "../utils/moment";
import { App, EventRef, Notice, normalizePath, TFile } from "obsidian";
import { setLucideIcon as setIcon } from "./lucide-icon";
import type { JDashboardSettings, LayoutMode } from "../types";
import { formatDate } from "../utils/misc";
import { createDailyNote, dailyNotePath } from "../utils/daily-note";
import { captureToInbox, listQuickCaptureTasks, splitQuickCapture } from "../utils/inbox";
import type { TalosTaskService } from "../modules/talos-tasks";
import { formatEstimateMinutes, suggestQuickTask, type NlToken } from "../modules/talos-tasks";
import { createNoteFromTemplate, DEFAULT_EVENT_TEMPLATE, DEFAULT_TODO_TEMPLATE, EVENT_TEMPLATE_FILE, TODO_TEMPLATE_FILE, readOrCreateTemplate } from "../utils/templates";
import { finishTemplaterFile } from "../utils/templater";
import { ensureFile, ensureFolder, findLeafWithFile, openFileAtLine, openOrRevealFile } from "../utils/vault";
import { buildMindmapTemplate } from "./mindmap-template";
import { TagAutocomplete } from "./tag-autocomplete";
import { TagIndex } from "./tag-index";
import { TemplatePickerModal } from "./template-modal";

/**
 * 快速记录模块（QuickRecord）。
 * 对应反编译包中的 pi：顶部「快速创建笔记或任务」输入区 + 回形针 / 标签等工具按钮 +
 * 发送按钮 + 六个快捷操作（日记 / 事项 / 待办 / 白板 / 绘图 / 导图），
 * 输入框内支持列表续行与 # 标签自动补全。
 */

/** 空列表项 / 空待办项，回车时不续行反而清掉前缀 */
const EMPTY_PREFIX_RE = /^\s*(- \[[ xX]\]\s*|- \s*|\d+\.\s*)$/;

/** 根据上一行内容推导回车后应续上的列表前缀；返回 null 表示不拦截回车 */
export function nextListPrefix(line: string): string | null {
  if (EMPTY_PREFIX_RE.test(line)) return null;
  const rules: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/^(\s*)(- \[[ xX]\] )(.+)/, (m) => `${m[1]}- [ ] `],
    [/^(\s*)(\d+\. )(.+)/, (m) => `${m[1]}${parseInt(m[2], 10) + 1}. `],
    [/^(\s*)(- )(.+)/, (m) => `${m[1]}- `],
  ];
  for (const [re, make] of rules) {
    const m = line.match(re);
    if (m) return make(m);
  }
  return null;
}

interface AppliedTaskMeta {
  deadline?: string;
  priority?: string;
  estimate_minutes?: number;
  tags: string[];
}

export class QuickRecord {
  private app: App;
  private getSettings: () => JDashboardSettings;
  private registerEvent: (ref: EventRef) => void;
  private layout: LayoutMode;
  private taskPool: TalosTaskService | null;

  private wrap!: HTMLDivElement;
  private textarea!: HTMLTextAreaElement;
  private footer!: HTMLDivElement;
  private sendBtn!: HTMLButtonElement;
  private moreBtn!: HTMLButtonElement;
  private quickActions!: HTMLDivElement;

  private actionBtns: HTMLButtonElement[] = [];
  private expanded = false;
  private collapsedCount = 0;
  private submitting = false;
  private resizeObserver: ResizeObserver | null = null;
  private layoutRaf: number | null = null;
  private actionsExitTimer: number | null = null;
  private swapTimer: number | null = null;
  private tagSuggest: TagAutocomplete | null = null;
  private tagIndex: TagIndex;
  private divider: HTMLElement | null = null;

  /** 待办行自然语言解析条 */
  private nlBar!: HTMLDivElement;
  private nlTokens: NlToken[] = [];
  private nlLineIndex = -1;
  /** 已采纳的建议按行号暂存，发送时写进任务字段 */
  private appliedByLine = new Map<number, AppliedTaskMeta>();
  private lastLines: string[] = [""];

  constructor(
    container: HTMLElement,
    app: App,
    getSettings: () => JDashboardSettings,
    registerEvent: (ref: EventRef) => void,
    layout: LayoutMode = "wide",
    taskPool: TalosTaskService | null = null,
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.registerEvent = registerEvent;
    this.layout = layout;
    this.taskPool = taskPool;
    this.tagIndex = new TagIndex(app);
    registerEvent(app.metadataCache.on("changed", () => this.tagIndex.invalidate()));
    registerEvent(app.vault.on("delete", () => this.tagIndex.invalidate()));
    registerEvent(app.vault.on("rename", () => this.tagIndex.invalidate()));
    this.render(container);
  }

  private render(container: HTMLElement): void {
    const wrap = container.createDiv({ cls: "jd-quick-record" });
    this.wrap = wrap;
    const inputWrap = wrap.createDiv({ cls: "jd-input-wrap" });
    this.textarea = inputWrap.createEl("textarea", {
      cls: "jd-input",
      attr: {
        placeholder: "快速创建笔记或任务（- [ ] 开头会自动加入待办任务）",
        rows: "6",
        "aria-label": "快速创建笔记或任务",
        "aria-haspopup": "listbox",
        "aria-expanded": "false",
      },
    });

    const footer = inputWrap.createDiv({ cls: "jd-qr-footer" });
    this.footer = footer;
    this.nlBar = wrap.createDiv({ cls: "jd-qr-nl" });
    this.nlBar.hide();
    const toolGroup = footer.createDiv({ cls: "jd-qr-tool-group" });
    const addTool = (icon: string, label: string, handler: () => void) => {
      const btn = toolGroup.createEl("button", { attr: { "aria-label": label, "data-jd-tip": label } });
      btn.addClass("jd-qr-tool-btn");
      setIcon(btn, icon);
      btn.addEventListener("click", handler);
      return btn;
    };
    addTool("square-check", "待办事项（发送后进入待办任务）", () => this.insertAtCursor("- [ ] "));
    addTool("tag", "标签", () => {
      this.insertAtCursor("#");
      this.tagSuggest?.open();
    });
    addTool("list", "无序列表", () => this.insertAtCursor("- "));
    addTool("list-ordered", "有序列表", () => this.insertAtCursor("1. "));
    addTool("image-plus", "添加附件", () => void this.attachFile());

    this.sendBtn = footer.createEl("button", {
      attr: {
        "aria-label": "发送（Shift+Enter）",
        "data-jd-tip": "发送（Shift+Enter）",
      },
    });
    this.sendBtn.addClass("jd-qr-send-btn");
    setIcon(this.sendBtn, "send");
    this.sendBtn.addEventListener("click", () => void this.submit());
    this.textarea.addEventListener("input", () => this.handleManualInput());
    for (const eventName of ["keyup", "click", "focus", "select"] as const) {
      this.textarea.addEventListener(eventName, () => this.refreshNlBar());
    }

    this.tagSuggest = new TagAutocomplete(this.textarea, this.tagIndex);
    this.tagSuggest.registerLifecycle();
    this.tagIndex.ensureReady().then(() => this.tagSuggest?.refresh());

    this.quickActions = wrap.createDiv({ cls: "jd-qr-actions" });
    const actions: Array<{ icon: string; name: string; title: string; fn: () => Promise<void> }> = [
      { icon: "book-open", name: "日记", title: "打开 / 创建今日日记", fn: () => this.openDiary() },
      { icon: "calendar-range", name: "事项", title: "打开 / 创建本月事项记录", fn: () => this.openMonthlyEvent() },
      { icon: "clipboard-list", name: "待办", title: "打开 / 创建本月待办记录", fn: () => this.openMonthlyTodo() },
      { icon: "layout-template", name: "模板", title: "从模板新建笔记", fn: () => this.openTemplatePicker() },
      { icon: "layout-grid", name: "白板", title: "打开 / 创建今日 Canvas", fn: () => this.openTodayCanvas() },
      { icon: "pen-tool", name: "绘图", title: "打开 / 创建今日 Excalidraw", fn: () => this.openTodayExcalidraw() },
      { icon: "network", name: "导图", title: "创建今日思维导图（simple-mind-map）", fn: () => this.openTodayMindmap() },
    ];
    for (const action of actions) {
      const btn = this.quickActions.createEl("button", { cls: "jd-btn jd-btn--action" });
      setIcon(btn, action.icon);
      btn.createSpan({ text: action.name });
      btn.addEventListener("click", async () => await action.fn());
      this.actionBtns.push(btn);
    }

    this.moreBtn = this.quickActions.createEl("button", {
      cls: "jd-btn jd-btn--action jd-qr-more",
      attr: {
        "aria-label": "展开更多快捷操作",
        "data-jd-tip": "展开更多快捷操作",
      },
    });
    setIcon(this.moreBtn, "ellipsis");
    this.moreBtn.addEventListener("click", () => this.toggleActions());
    this.quickActions.addEventListener("animationend", (ev) => {
      const target = ev.target;
      if (target instanceof HTMLElement && target.classList.contains("jd-qr-enter")) {
        target.classList.remove("jd-qr-enter");
        target.style.removeProperty("--jd-delay");
      }
    });

    this.scheduleLayout();
    this.resizeObserver = new ResizeObserver(() => this.scheduleLayout());
    this.resizeObserver.observe(this.quickActions);
    this.placeActions();

    this.textarea.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      if (ev.key === "Enter" && ev.shiftKey) {
        ev.preventDefault();
        void this.submit();
        return;
      }
      if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) {
        if (this.nlTokens.length > 0) {
          ev.preventDefault();
          this.applyAllTokens();
        }
        return;
      }
      if (ev.key === "Enter" && !ev.altKey) {
        this.handleEnterContinuation(ev);
      }
    });
  }

  private syncSendState(): void {
    this.sendBtn.setAttribute("aria-disabled", String(!this.textarea.value.trim()));
  }

  private insertAtCursor(text: string): void {
    const el = this.textarea;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    el.value = el.value.substring(0, start) + text + el.value.substring(end);
    el.selectionStart = el.selectionEnd = start + text.length;
    el.focus({ preventScroll: true });
    this.handleManualInput();
  }

  /** 回车时若光标所在行是列表 / 待办项，则自动续写下一行前缀 */
  private handleEnterContinuation(ev: KeyboardEvent): void {
    const el = this.textarea;
    const start = el.selectionStart ?? 0;
    if (start !== (el.selectionEnd ?? 0)) return;
    const value = el.value;
    let lineStart = value.lastIndexOf("\n", start - 1);
    lineStart = lineStart === -1 ? 0 : lineStart + 1;
    const currentLine = value.substring(lineStart, start);
    const prefix = nextListPrefix(currentLine);
    if (prefix === null) return;
    ev.preventDefault();
    const insertion = "\n" + prefix;
    el.value = value.substring(0, start) + insertion + value.substring(start);
    el.selectionStart = el.selectionEnd = start + insertion.length;
    this.handleManualInput();
  }

  /**
   * 发送快速记录：
   * - 未勾选的待办行（- [ ] 内容）批量创建为任务池 todo；
   * - 其余文本按收件箱模板创建捕获笔记（混合输入时两者都执行）。
   */
  async submit(): Promise<void> {
    if (this.submitting) return;
    const text = this.textarea.value.trim();
    if (!text) {
      this.textarea.focus();
      new Notice("请输入内容后再发送", 2500);
      return;
    }
    const split = splitQuickCapture(text);
    if (split.tasks.length === 0 && !split.rest) {
      this.textarea.focus();
      new Notice("待办内容不能为空", 2500);
      return;
    }
    this.submitting = true;
    try {
      this.tagSuggest?.close();

      let createdTasks = 0;
      let parsedCount = 0;
      if (split.tasks.length > 0) {
        if (!this.taskPool) {
          new Notice("待办任务服务尚未就绪，请稍后重试", 5000);
          return;
        }
        const taskLines = listQuickCaptureTasks(text);
        const inputs = taskLines.map(({ lineIndex, title }) => {
          const meta = this.appliedByLine.get(lineIndex);
          if (meta && (meta.deadline || meta.priority || meta.estimate_minutes !== undefined || meta.tags.length > 0)) {
            parsedCount++;
          }
          return {
            title,
            section: "todo" as const,
            source: "quick-capture",
            ...(meta?.deadline ? { deadline: meta.deadline } : {}),
            ...(meta?.priority ? { priority: meta.priority } : {}),
            ...(meta?.estimate_minutes !== undefined ? { estimate_minutes: meta.estimate_minutes } : {}),
            ...(meta?.tags?.length ? { tags: meta.tags } : {}),
          };
        });
        await this.taskPool.addTasks(inputs);
        createdTasks = inputs.length;
      }

      let path: string | null = null;
      if (split.rest) {
        path = await captureToInbox(this.app, this.getSettings(), split.rest);
        if (!path) {
          if (createdTasks > 0) {
            new Notice(`已创建 ${createdTasks} 条待办任务，但收件箱捕获失败`, 6000);
            this.textarea.value = split.rest;
            this.syncSendState();
            this.textarea.focus();
            return;
          }
          new Notice("捕获失败，请检查收件箱文件夹设置", 5000);
          return;
        }
      }

      const taskSummary = `已创建 ${createdTasks} 条待办任务${parsedCount > 0 ? `（${parsedCount} 条含识别信息）` : ""}`;
      if (createdTasks > 0 && path) {
        new Notice(`${taskSummary}，并捕获到 ${path}`, 5000);
      } else if (createdTasks > 0) {
        new Notice(taskSummary, 5000);
      } else if (path) {
        new Notice(`已捕获到 ${path}`, 5000);
      } else {
        return;
      }

      this.textarea.value = "";
      this.lastLines = [""];
      this.appliedByLine.clear();
      this.nlTokens = [];
      this.nlLineIndex = -1;
      this.nlBar.hide();
      this.syncSendState();
      this.sendBtn.addClass("is-sent");
      window.setTimeout(() => this.sendBtn.removeClass("is-sent"), 600);
      this.textarea.focus();
    } catch (err) {
      new Notice(`发送失败：${errorMessage(err)}`, 6000);
    } finally {
      this.submitting = false;
    }
  }

  /** 选择本地文件，复制到附件目录并在光标处插入 ![[文件名]] */
  private async attachFile(): Promise<void> {
    const input = document.createElement("input");
    input.type = "file";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const buffer = await file.arrayBuffer();
        const rawFolder = this.getSettings().attachmentFolder.trim();
        const folder = rawFolder ? normalizePath(rawFolder) : "";
        if (folder) await ensureFolder(this.app, folder);
        let name = file.name;
        const target = (fileName: string) => normalizePath(folder ? `${folder}/${fileName}` : fileName);
        if (this.app.vault.getAbstractFileByPath(target(name))) {
          const dot = name.lastIndexOf(".");
          const ext = dot !== -1 ? name.substring(dot) : "";
          name = `${dot !== -1 ? name.substring(0, dot) : name}_${Date.now()}${ext}`;
        }
        const fullPath = target(name);
        await this.app.vault.createBinary(fullPath, buffer);
        this.insertAtCursor(`![[${name}]]`);
        new Notice("附件已插入");
      } catch (err) {
        new Notice("附件插入失败");
      }
    };
    input.click();
  }

  onLayoutChange(layout: LayoutMode): void {
    if (layout === this.layout) return;
    this.layout = layout;
    this.placeActions();
  }

  private getOrCreateDivider(): HTMLElement {
    if (!this.divider) {
      this.divider = this.wrap.ownerDocument.createElement("div");
      this.divider.className = "jd-qr-divider";
    }
    return this.divider;
  }

  /** 宽屏时把快捷操作放进 footer；紧凑布局时移到输入框下方 */
  private placeActions(): void {
    if (!this.quickActions || !this.wrap) return;
    if (this.layout !== "compact") {
      this.footer.insertBefore(this.getOrCreateDivider(), this.sendBtn);
      this.footer.insertBefore(this.quickActions, this.sendBtn);
    } else {
      if (this.divider?.parentElement) this.divider.remove();
      this.wrap.appendChild(this.quickActions);
    }
    this.scheduleLayout();
  }

  private scheduleLayout(): void {
    if (this.layoutRaf !== null) return;
    this.layoutRaf = requestAnimationFrame(() => {
      this.layoutRaf = null;
      this.layoutActions();
    });
  }

  private toggleActions(): void {
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (this.actionsExitTimer !== null) {
      window.clearTimeout(this.actionsExitTimer);
      this.actionsExitTimer = null;
      for (const btn of this.actionBtns) btn.removeClass("jd-qr-exit");
      this.expanded = true;
      this.scheduleLayout();
      return;
    }
    if (!this.expanded) {
      this.expanded = true;
      if (this.layout !== "compact" && !reduced) {
        this.swapWithFade();
        return;
      }
      const before = new Set<HTMLButtonElement>();
      for (const btn of this.actionBtns) if (btn.style.display !== "none") before.add(btn);
      this.scheduleLayout();
      if (reduced) return;
      requestAnimationFrame(() => {
        if (!this.expanded) return;
        const entering = this.actionBtns.filter((btn) => btn.style.display !== "none" && !before.has(btn));
        this.playActionsIn(entering);
      });
      return;
    }
    this.expanded = false;
    if (this.layout !== "compact" && !reduced) {
      this.swapWithFade();
      return;
    }
    if (reduced) {
      this.scheduleLayout();
      return;
    }
    for (const btn of this.actionBtns) {
      btn.removeClass("jd-qr-enter");
      btn.addClass("jd-qr-exit");
    }
    this.actionsExitTimer = window.setTimeout(() => {
      this.actionsExitTimer = null;
      for (const btn of this.actionBtns) {
        btn.removeClass("jd-qr-exit");
        btn.style.removeProperty("--jd-delay");
      }
      this.expanded = false;
      this.scheduleLayout();
    }, 220);
  }

  private swapWithFade(): void {
    const el = this.quickActions;
    if (this.swapTimer !== null) window.clearTimeout(this.swapTimer);
    el.addClass("jd-qr-swap");
    void el.offsetWidth;
    el.addClass("is-fading");
    this.swapTimer = window.setTimeout(() => {
      this.swapTimer = null;
      this.layoutActions();
      el.removeClass("is-fading");
    }, 140);
  }

  private playActionsIn(buttons: HTMLButtonElement[]): void {
    if (buttons.length === 0) return;
    for (const btn of buttons) btn.removeClass("jd-qr-exit");
    for (const btn of buttons) btn.removeClass("jd-qr-enter");
    void this.quickActions.offsetWidth;
    buttons.forEach((btn, index) => {
      btn.style.setProperty("--jd-delay", `${index * 40}ms`);
      btn.addClass("jd-qr-enter");
    });
  }

  /** 根据可用宽度决定显示几个快捷操作，其余收进「更多」 */
  private layoutActions(): void {
    if (this.actionBtns.length === 0) return;
    const parent = this.quickActions.parentElement;
    if (!parent) return;
    const total = this.actionBtns.length;
    if (this.expanded) {
      this.quickActions.removeClass("jd-qr-collapsed");
      setIcon(this.moreBtn, "chevron-up");
      this.moreBtn.setAttribute("aria-label", "收起快捷操作");
      this.moreBtn.setAttribute("data-jd-tip", "收起快捷操作");
      if (this.layout === "compact") {
        for (const btn of this.actionBtns) btn.style.display = "";
        this.moreBtn.style.display = "";
        return;
      }
      const visibleFrom = Math.min(this.collapsedCount, total - 1);
      this.actionBtns.forEach((btn, index) => {
        btn.style.display = index >= visibleFrom ? "" : "none";
      });
      this.moreBtn.style.display = "";
      return;
    }

    const gap = parent === this.wrap ? 6 : 8;
    let available = parent.clientWidth;
    if (parent !== this.wrap) {
      for (const child of Array.from(parent.children) as HTMLElement[]) {
        if (child !== this.quickActions) available -= child.offsetWidth;
      }
      available -= gap * (parent.children.length - 1);
    }
    if (available <= 0) return;
    this.quickActions.addClass("jd-qr-collapsed");
    for (const btn of this.actionBtns) btn.style.display = "";
    this.moreBtn.style.display = "";
    setIcon(this.moreBtn, "ellipsis");
    let visible = total;
    while (visible > 1 && this.quickActions.scrollWidth > this.quickActions.clientWidth + 1) {
      this.actionBtns[visible - 1].style.display = "none";
      visible--;
    }
    this.collapsedCount = visible;
    if (visible === total) {
      this.moreBtn.style.display = "none";
      return;
    }
    this.moreBtn.setAttribute("aria-label", `展开更多快捷操作（${total - visible} 项）`);
    this.moreBtn.setAttribute("data-jd-tip", `展开更多快捷操作（${total - visible} 项）`);
  }

  private async openDiary(): Promise<void> {
    const path = dailyNotePath(this.getSettings());
    const existing = this.app.vault.getAbstractFileByPath(path);
    let created = false;
    if (!existing) {
      created = !!(await createDailyNote(this.app, this.getSettings()));
    }
    await openOrRevealFile(this.app, path);
    if (created) {
      new Notice(`已创建日记：${path}`, 4000);
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) await finishTemplaterFile(this.app, file);
    }
  }

  private async openTemplatePicker(): Promise<void> {
    new TemplatePickerModal(this.app, this.getSettings(), () => undefined).open();
  }

  private async openMonthlyEvent(): Promise<void> {
    const now = moment();
    const year = now.format("YYYY");
    const month = now.format("M");
    const folder = this.getSettings().workRecordFolder;
    const title = `${year}年${month}月事项记录`;
    const path = `${folder}/${title}.md`;
    let created = false;
    if (!this.app.vault.getAbstractFileByPath(path)) {
      const template = await readOrCreateTemplate(this.app, this.getSettings(), EVENT_TEMPLATE_FILE, DEFAULT_EVENT_TEMPLATE);
      created = !!(await createNoteFromTemplate(
        this.app,
        path,
        template,
        { year, month, date: now.format("YYYY-MM-DD"), title, folder },
        now,
      ));
    }
    await openOrRevealFile(this.app, path);
    if (created) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) await finishTemplaterFile(this.app, file);
    }
  }

  private async openMonthlyTodo(): Promise<void> {
    const now = moment();
    const year = now.format("YYYY");
    const month = now.format("M");
    const folder = this.getSettings().workRecordFolder;
    const title = `${year}年${month}月待办记录`;
    const path = `${folder}/${title}.md`;
    let created = false;
    if (!this.app.vault.getAbstractFileByPath(path)) {
      const template = await readOrCreateTemplate(this.app, this.getSettings(), TODO_TEMPLATE_FILE, DEFAULT_TODO_TEMPLATE);
      created = !!(await createNoteFromTemplate(
        this.app,
        path,
        template,
        { year, month, date: now.format("YYYY-MM-DD"), title, folder },
        now,
      ));
    }
    await openOrRevealFile(this.app, path);
    if (created) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) await finishTemplaterFile(this.app, file);
    }
  }

  private async openTodayCanvas(): Promise<void> {
    const name = formatDate(new Date());
    const path = `${this.getSettings().canvasFolder}/${name}.canvas`;
    if (!this.app.vault.getAbstractFileByPath(path)) {
      await ensureFile(this.app, path, JSON.stringify({ nodes: [], edges: [] }, null, 2));
    }
    await openOrRevealFile(this.app, path);
  }

  private async openTodayExcalidraw(): Promise<void> {
    const name = formatDate(new Date());
    const path = `${this.getSettings().excalidrawFolder}/${name}.excalidraw.md`;
    const opened = findLeafWithFile(this.app, path);
    if (opened) {
      this.app.workspace.setActiveLeaf(opened, { focus: true });
      return;
    }
    const plugins = (this.app as any).plugins;
    const excalidraw = plugins?.getPlugin?.("obsidian-excalidraw-plugin");
    if (!this.app.vault.getAbstractFileByPath(path)) {
      if (excalidraw?.api) {
        try {
          await excalidraw.api.createDrawing(true, path);
        } catch (err) {
          await this.createExcalidrawFallback(path);
        }
      } else {
        await this.createExcalidrawFallback(path);
      }
    }
    if (excalidraw) {
      try {
        await this.app.workspace.getLeaf("tab").setViewState({ type: "excalidraw", active: true, state: { file: path } });
        return;
      } catch (err) {
        // 退回到默认打开方式
      }
    }
    await openFileAtLine(this.app, path);
  }

  private async createExcalidrawFallback(path: string): Promise<void> {
    await ensureFile(
      this.app,
      path,
      `---
excalidraw-plugin: parsed
---
# Excalidraw

## TextElements
%%
## Drawing
\`\`\`json
{"type":"excalidraw","elements":[],"appState":{},"files":{}}
\`\`\`
`,
    );
  }

  private async openTodayMindmap(): Promise<void> {
    const pluginId = "simple-mind-map";
    if (!(this.app as any).plugins?.plugins?.[pluginId]) {
      new Notice(`❗ 未启用插件: ${pluginId}`, 4000);
      return;
    }
    const folder = this.getSettings().mindmapFolder;
    const date = moment().format("YYYY-MM-DD");
    const time = moment().format("HH.mm.ss");
    const path = `${folder}/MindMap ${date} ${time}.smm.md`;
    if (!this.app.vault.getAbstractFileByPath(path)) {
      await ensureFolder(this.app, folder);
      const template = buildMindmapTemplate(path);
      await this.app.vault.create(path, template);
    }
    await openOrRevealFile(this.app, path);
    new Notice(`已创建并打开：${date}`, 3000);
  }

  /** 手动编辑后：按行差异挪动 / 清理已采纳建议，并刷新解析条 */
  private handleManualInput(): void {
    const newLines = this.textarea.value.split("\n");
    const oldLines = this.lastLines;
    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix++;
    }
    const delta = newLines.length - oldLines.length;
    const next = new Map<number, AppliedTaskMeta>();
    for (const [index, meta] of this.appliedByLine) {
      if (index < prefix) next.set(index, meta);
      else if (index >= oldLines.length - suffix) next.set(index + delta, meta);
    }
    this.appliedByLine = next;
    this.lastLines = newLines;
    this.syncSendState();
    this.refreshNlBar();
  }

  /** 光标所在的未勾选待办行（返回行号与去掉复选框前缀后的内容） */
  private taskLineAtCursor(): { index: number; content: string; prefixLength: number } | null {
    const value = this.textarea.value;
    const pos = this.textarea.selectionStart ?? 0;
    const before = value.slice(0, pos);
    const lineStart = before.lastIndexOf("\n") + 1;
    const rawEnd = value.indexOf("\n", pos);
    const lineEnd = rawEnd === -1 ? value.length : rawEnd;
    const line = value.slice(lineStart, lineEnd);
    const index = before.split("\n").length - 1;
    const match = line.match(/^(\s*(?:[-*+]|\d+[.)])\s*\[([ xX]?)\]\s*)(.*)$/);
    if (!match) return null;
    if (/x/i.test(match[2] || "")) return null;
    const content = match[3] ?? "";
    if (!content.trim()) return null;
    return { index, content, prefixLength: match[1].length };
  }

  private refreshNlBar(): void {
    if (!this.nlBar) return;
    if (!this.getSettings().taskNaturalLanguage) {
      this.nlTokens = [];
      this.nlLineIndex = -1;
      this.nlBar.hide();
      return;
    }
    const ctx = this.taskLineAtCursor();
    if (!ctx) {
      this.nlTokens = [];
      this.nlLineIndex = -1;
      this.nlBar.hide();
      return;
    }
    const suggestion = suggestQuickTask(ctx.content, new Date());
    this.nlLineIndex = ctx.index;
    this.nlTokens = suggestion.tokens;
    this.renderNlBar();
  }

  private renderNlBar(): void {
    this.nlBar.empty();
    if (this.nlTokens.length === 0) {
      this.nlBar.hide();
      return;
    }
    this.nlBar.show();
    this.nlBar.createSpan({ cls: "jd-qr-nl-label", text: "识别到：" });
    for (const token of this.nlTokens) {
      const chip = this.nlBar.createEl("button", {
        cls: "jd-qr-nl-chip",
        attr: {
          type: "button",
          "data-jd-tip": "点击应用并从标题中移除",
          "aria-label": `应用建议：${this.tokenLabel(token)}`,
        },
        text: this.tokenLabel(token),
      });
      chip.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyToken(this.nlLineIndex, token);
      });
    }
    const allBtn = this.nlBar.createEl("button", {
      cls: "jd-qr-nl-all",
      attr: { type: "button", "aria-label": "应用全部识别结果" },
      text: "全部应用",
    });
    allBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.applyAllTokens();
    });
  }

  private tokenLabel(token: NlToken): string {
    if (token.field === "deadline") {
      const value = String(token.value);
      return `截止 ${value.slice(5)}`;
    }
    if (token.field === "priority") {
      return token.value === "red" ? "高优先级" : token.value === "yellow" ? "中优先级" : "低优先级";
    }
    if (token.field === "estimate") return `预计 ${formatEstimateMinutes(token.value)}`;
    return `#${String(token.value)}`;
  }

  private assignMeta(meta: AppliedTaskMeta, token: NlToken): void {
    if (token.field === "deadline") meta.deadline = String(token.value);
    else if (token.field === "priority") meta.priority = String(token.value);
    else if (token.field === "estimate") meta.estimate_minutes = Number(token.value);
    else if (token.field === "tag") {
      const name = String(token.value);
      if (name && !meta.tags.includes(name)) meta.tags.push(name);
    }
  }

  private lineStartOffset(lines: string[], lineIndex: number): number {
    let offset = 0;
    for (let i = 0; i < lineIndex && i < lines.length; i++) offset += lines[i].length + 1;
    return offset;
  }

  /** 采纳单条建议：从该行标题中移除对应文字并记录字段 */
  private applyToken(lineIndex: number, token: NlToken): void {
    if (lineIndex < 0) return;
    const lines = this.textarea.value.split("\n");
    const line = lines[lineIndex];
    if (line === undefined) return;
    const match = line.match(/^(\s*(?:[-*+]|\d+[.)])\s*\[([ xX]?)\]\s*)(.*)$/);
    if (!match) return;
    const prefix = match[1];
    const content = match[3] ?? "";
    let start = token.start;
    let end = token.end;
    if (content.slice(start, end) !== token.text) {
      const found = content.indexOf(token.text);
      if (found === -1) return;
      start = found;
      end = found + token.text.length;
    }
    const nextContent = (content.slice(0, start) + " " + content.slice(end)).replace(/\s+/g, " ").trim();
    lines[lineIndex] = `${prefix}${nextContent}`;
    const meta = this.appliedByLine.get(lineIndex) ?? { tags: [] };
    this.assignMeta(meta, token);
    this.appliedByLine.set(lineIndex, meta);
    this.textarea.value = lines.join("\n");
    this.lastLines = lines;
    const pos = this.lineStartOffset(lines, lineIndex) + lines[lineIndex].length;
    this.textarea.setSelectionRange(pos, pos);
    this.syncSendState();
    this.refreshNlBar();
  }

  private applyAllTokens(): void {
    const lineIndex = this.nlLineIndex;
    if (lineIndex < 0 || this.nlTokens.length === 0) return;
    const lines = this.textarea.value.split("\n");
    const line = lines[lineIndex];
    if (line === undefined) return;
    const match = line.match(/^(\s*(?:[-*+]|\d+[.)])\s*\[([ xX]?)\]\s*)(.*)$/);
    if (!match) return;
    const prefix = match[1];
    let content = match[3] ?? "";
    const meta = this.appliedByLine.get(lineIndex) ?? { tags: [] };
    const sorted = [...this.nlTokens].sort((a, b) => b.start - a.start);
    let appliedAny = false;
    for (const token of sorted) {
      let start = token.start;
      let end = token.end;
      if (content.slice(start, end) !== token.text) {
        const found = content.indexOf(token.text);
        if (found === -1) continue;
        start = found;
        end = found + token.text.length;
      }
      content = content.slice(0, start) + " " + content.slice(end);
      this.assignMeta(meta, token);
      appliedAny = true;
    }
    if (!appliedAny) return;
    this.appliedByLine.set(lineIndex, meta);
    lines[lineIndex] = `${prefix}${content.replace(/\s+/g, " ").trim()}`;
    this.textarea.value = lines.join("\n");
    this.lastLines = lines;
    const pos = this.lineStartOffset(lines, lineIndex) + lines[lineIndex].length;
    this.textarea.setSelectionRange(pos, pos);
    this.syncSendState();
    this.refreshNlBar();
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.actionsExitTimer !== null) {
      window.clearTimeout(this.actionsExitTimer);
      this.actionsExitTimer = null;
    }
    if (this.swapTimer !== null) {
      window.clearTimeout(this.swapTimer);
      this.swapTimer = null;
    }
    if (this.layoutRaf !== null) {
      cancelAnimationFrame(this.layoutRaf);
      this.layoutRaf = null;
    }
    this.tagSuggest?.destroy();
    this.tagSuggest = null;
    this.tagIndex.dispose();
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
