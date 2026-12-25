import { EventRef, MarkdownView, Notice, Platform, Plugin, TFile, WorkspaceLeaf, normalizePath } from "obsidian";
// 副作用导入：确保 Chart.js 的控制器 / 元素 / 比例尺 / 插件在创建图表前完成注册
import "./charts/register";
import { DashboardDataSource } from "./data/data-source";
import { HOME_ICON_ID, registerHomeIcon } from "./icons";
import { DEFAULT_SETTINGS, VIEW_TYPE } from "./settings";
import { JDashboardSettingTab } from "./settings-tab";
import type { JDashboardSettings } from "./types";
import { JDashboardView } from "./view";
import { fillEmptyDailyNote } from "./utils/daily-note";
import { ensureDefaultTemplates } from "./utils/templates";
import { TemplatePickerModal } from "./ui/template-modal";
import {
  ReviewModal,
  TalosTaskInputSection,
  TalosTaskModal,
  TalosTaskService,
  TalosTriageModal,
  todayString,
} from "./modules/talos-tasks";
import { computeProjectTaskStats, isProjectFile } from "./utils/project";

/**
 * J Dashboard 插件入口。
 * 对应反编译包中的 ps（default export）。
 *
 * 负责：加载设置、创建数据源、注册视图 / 功能带图标 / 命令 / 设置页，
 * 以及主标签页去重、启动时自动打开、关闭标签后返回主页、移动端默认打开侧边栏等行为。
 */
export default class JDashboardPlugin extends Plugin {
  settings!: JDashboardSettings;
  dataSource!: DashboardDataSource;
  talosTasks!: TalosTaskService;

  private views = new Set<JDashboardView>();
  private homeEventRef: EventRef | null = null;
  private prevMainViewTypes: string[] = [];
  private saveChain: Promise<void> = Promise.resolve();
  private saveTimer: number | null = null;

  async onload(): Promise<void> {
    await this.loadSettings();
    await this.syncAttachmentFolder();

    this.dataSource = new DashboardDataSource(this.app, {
      pluginDir: this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`,
      version: this.manifest.version,
      getSettings: () => this.settings,
    });
    this.dataSource.start();
    this.register(() => this.dataSource.destroy());

    // 独立任务池：直接读写 .j-dashboard/tasks.json，不依赖外部环境
    this.talosTasks = new TalosTaskService(this.app, () => this.settings.taskPoolPath, {
      getBackupLimit: () => this.settings.taskBackupCount,
    });
    this.talosTasks.onConflict = (conflictPath) => {
      new Notice(`检测到任务池被外部修改，已保留冲突副本：${conflictPath}`, 8000);
    };
    this.talosTasks.onUndoable = (label) => this.showUndoNotice(label);
    await this.talosTasks.init();
    this.register(() => this.talosTasks.destroy());
    this.registerDomEvent(window, "focus", () => {
      void this.talosTasks.refresh();
    });
    this.register(() => document.body.removeClass("jd-home-locked"));
    this.register(() => {
      // 卸载时把尚未落盘的设置立即保存
      if (this.saveTimer === null) return;
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      const snapshot = this.settings;
      void this.saveChain.then(() => this.saveData(snapshot));
    });

    this.registerView(VIEW_TYPE, (leaf) => {
      const view = new JDashboardView(
        leaf,
        this.settings,
        (next) => void this.updateSettings(next),
        this.dataSource,
        () => {
          this.views.delete(view);
        },
        this.talosTasks,
      );
      this.views.add(view);
      return view;
    });

    registerHomeIcon();
    this.addRibbonIcon(HOME_ICON_ID, "打开 J Dashboard", () => void this.activateView(false));
    this.addCommand({
      id: "open-dashboard",
      name: "打开仪表盘（主标签页）",
      callback: () => void this.activateView(false),
    });
    this.addCommand({
      id: "open-dashboard-sidebar",
      name: "打开仪表盘（侧边栏）",
      callback: () => void this.activateView(true),
    });
    this.addCommand({
      id: "new-note-from-template",
      name: "从模板新建笔记",
      callback: () => new TemplatePickerModal(this.app, this.settings, () => undefined).open(),
    });
    this.addCommand({
      id: "talos-new-focus-task",
      name: "新建焦点任务",
      callback: () =>
        new TalosTaskModal(this.app, this.talosTasks, { mode: "create", section: "active_focus" }).open(),
    });
    this.addCommand({
      id: "talos-new-todo-task",
      name: "新建待办任务",
      callback: () => new TalosTaskModal(this.app, this.talosTasks, { mode: "create", section: "todo" }).open(),
    });
    this.addCommand({
      id: "talos-triage-todo",
      name: "逐条整理待办任务",
      callback: () => {
        const snapshot = this.talosTasks.getSnapshot();
        if (!snapshot.loaded || snapshot.error) {
          new Notice("任务池尚未加载完成，暂时无法整理待办");
          return;
        }
        new TalosTriageModal(this.app, this.talosTasks).open();
      },
    });
    this.addCommand({
      id: "talos-generate-review",
      name: "生成复盘笔记…",
      callback: () => void this.openReviewModal(),
    });
    this.addCommand({
      id: "talos-new-todo-from-note",
      name: "从当前笔记新建待办任务",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        const file = view?.file;
        if (!file) return false;
        if (!checking) {
          const selection = view.editor?.getSelection() ?? "";
          this.openNewTaskFromNote("todo", { selection, file });
        }
        return true;
      },
    });
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        const file = view.file;
        if (!file) return;
        const selection = editor.getSelection();
        menu.addItem((item) =>
          item
            .setTitle("新建待办任务（引用当前笔记/选区）")
            .setIcon("check-square")
            .onClick(() => this.openNewTaskFromNote("todo", { selection, file })),
        );
        menu.addItem((item) =>
          item
            .setTitle("新建焦点任务（引用当前笔记/选区）")
            .setIcon("target")
            .onClick(() => this.openNewTaskFromNote("active_focus", { selection, file })),
        );
      }),
    );
    this.registerObsidianProtocolHandler("j-dashboard", (params) => {
      const action = String(params.action ?? "reveal-task").trim();
      const key = String(params.task ?? "").trim();
      if (action !== "reveal-task" || !key) return;
      const vault = String(params.vault ?? "").trim();
      if (vault && vault !== this.app.vault.getName()) {
        new Notice(`任务链接来自其它库：${vault}`, 6000);
        return;
      }
      void this.revealTaskFromLink(key);
    });
    this.addSettingTab(new JDashboardSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      // 等待 vault 索引就绪后再补齐默认模板，避免启动早期误判模板缺失并触发创建失败
      void ensureDefaultTemplates(this.app, this.settings);
      this.registerEvent(this.app.vault.on("create", (file) => this.handleEmptyDailyFile(file)));
      this.dedupeDashboardLeaves();
      if (this.settings.openOnStartup) void this.openDashboardOnStartup();
      this.syncHomeBehavior();
      if (Platform.isMobile) void this.ensureMobileSidebar();
    });
  }

  /** 命令面板「生成复盘笔记…」：扫描当前库计算项目健康度后打开弹窗 */
  private async openReviewModal(): Promise<void> {
    try {
      const snapshot = this.talosTasks.getSnapshot();
      if (!snapshot || !snapshot.loaded || snapshot.error) {
        new Notice("任务池尚未加载完成，暂时无法生成复盘");
        return;
      }
      const data = await this.dataSource.scan().catch(() => null);
      const files = data?.files ?? [];
      const projectPaths = files.filter((file) => isProjectFile(this.app, file.path, this.settings)).map((file) => file.path);
      const projectStats = computeProjectTaskStats(this.app, files, projectPaths, todayString());
      new ReviewModal(this.app, snapshot.doc, projectStats, this.settings, { range: "week" }).open();
    } catch (err) {
      const detail = err instanceof Error ? err.stack || err.message : String(err);
      void (this.app.vault.adapter as unknown as { write?: (path: string, data: string) => Promise<void> })
        .write?.(".j-dashboard/review-error.log", `${new Date().toISOString()}\n${detail}`)
        .catch(() => undefined);
      new Notice(`打开复盘弹窗失败：${err instanceof Error ? err.message : String(err)}（详情已写入 .j-dashboard/review-error.log）`, 10000);
    }
  }

  /** 从编辑器选区 / 命令面板新建任务：首行作标题、余下作备注，并记录来源笔记 */
  private openNewTaskFromNote(
    section: TalosTaskInputSection,
    ctx: { selection?: string; file: TFile },
  ): void {
    const file = ctx.file;
    const raw = String(ctx.selection ?? "").replace(/\r\n/g, "\n").trim();
    const lines = raw
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/, "")
          .replace(/^#+\s*/, "")
          .trim(),
      )
      .filter(Boolean);
    const title = (lines[0] ?? file.basename).slice(0, 80);
    const note = lines.length > 1 ? lines.slice(1).join("\n").trim() : "";
    new TalosTaskModal(this.app, this.talosTasks, {
      mode: "create",
      section,
      prefill: {
        title,
        note,
        originPath: file.path,
        targetPath: file.path,
        writeToNote: section === "todo",
      },
    }).open();
  }

  /** 处理 obsidian://j-dashboard?action=reveal-task&task=... */
  private async revealTaskFromLink(key: string): Promise<void> {
    await this.activateView(false);
    window.setTimeout(() => {
      let revealed = false;
      for (const view of this.views) {
        if (view.revealTask(key)) revealed = true;
      }
      if (!revealed) new Notice("未找到链接指向的任务（可能已删除或来自其它任务池）", 6000);
    }, 60);
  }

  /** 点击日记里的昨天/明天双链会由 Obsidian 创建空文件；这里补上目录校验和日记模板 */
  private handleEmptyDailyFile(file: unknown): void {
    if (!(file instanceof TFile) || file.extension !== "md") return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(file.basename)) return;
    const folder = normalizePath(this.settings.dailyNoteFolder.trim());
    const parent = file.parent?.path ?? "";
    if (parent !== folder) return;
    const path = file.path;
    window.setTimeout(() => {
      void (async () => {
        const current = this.app.vault.getAbstractFileByPath(path);
        if (!(current instanceof TFile)) return;
        if (current.stat.size > 0) return;
        const content = await this.app.vault.read(current).catch(() => "");
        if (content.trim().length > 0) return;
        await fillEmptyDailyNote(this.app, this.settings, current);
      })();
    }, 250);
  }

  /** 底部提示：操作完成 + 撤销按钮（⌘Z 也可以在仪表盘内撤销） */
  private showUndoNotice(label: string): void {
    const notice = new Notice("", 6000);
    const el = notice.noticeEl;
    el.empty();
    el.addClass("jd-undo-notice");
    el.createSpan({ text: label });
    const btn = el.createEl("button", { cls: "jd-undo-notice-btn", text: "撤销" });
    btn.setAttribute("aria-label", `撤销：${label}`);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void this.talosTasks.undo().then((result) => {
        new Notice(result.message, 4000);
        notice.hide();
      });
    });
  }

  async loadSettings(): Promise<void> {
    const raw = (await this.loadData()) ?? {};
    const hadLegacyKeys = "talosTasksEnabled" in raw || "talosTasksPath" in raw;
    if (raw.taskPoolEnabled === undefined && typeof raw.talosTasksEnabled === "boolean") {
      raw.taskPoolEnabled = raw.talosTasksEnabled;
    }
    // 任务池是新系统：丢弃旧 Talos 路径键，改用独立默认路径 .j-dashboard/tasks.json
    delete raw.talosTasksEnabled;
    delete raw.talosTasksPath;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw);
    if (hadLegacyKeys) await this.saveData(this.settings);
  }

  /** 把插件的附件目录同步到 Obsidian 原生「新附件的默认位置」，让粘贴图片也进附件文件夹 */
  private async syncAttachmentFolder(): Promise<void> {
    const raw = (this.settings.attachmentFolder ?? "").trim();
    const target = raw ? normalizePath(raw) : "/";
    const vault = this.app.vault as unknown as {
      getConfig?: (key: string) => unknown;
      setConfig?: (key: string, value: unknown) => Promise<void> | void;
    };
    if (typeof vault.setConfig !== "function") return;
    if (vault.getConfig?.("attachmentFolderPath") === target) return;
    await vault.setConfig("attachmentFolderPath", target);
  }

  async saveSettings(): Promise<void> {
    const snapshot = this.settings;
    const saving = this.saveChain.then(() => this.saveData(snapshot));
    this.saveChain = saving.then(
      () => undefined,
      () => undefined,
    );
    await saving;
  }

  /** 更新设置：同步「关闭后返回主页」行为、通知所有已打开视图，并延迟落盘 */
  async updateSettings(settings: JDashboardSettings): Promise<void> {
    const pathChanged = this.settings.taskPoolPath !== settings.taskPoolPath;
    const attachmentChanged = this.settings.attachmentFolder !== settings.attachmentFolder;
    this.settings = settings;
    this.syncHomeBehavior();
    if (pathChanged && this.talosTasks) void this.talosTasks.refresh();
    if (attachmentChanged) void this.syncAttachmentFolder();
    const snapshot = this.settings;
    for (const view of this.views) view.updateSettings(snapshot);
    this.scheduleSave();
  }

  private scheduleSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveSettings();
    }, 400);
  }

  /** 打开仪表盘：sidebar=true 时优先放到右侧边栏，否则放到主区域新标签 */
  async activateView(sidebar: boolean): Promise<void> {
    let leaf: WorkspaceLeaf | null = null;
    if (sidebar) leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) leaf = this.app.workspace.getLeaf(true);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }

  private async openDashboardOnStartup(): Promise<void> {
    const existing = this.findMainDashboardLeaf();
    if (existing) {
      this.app.workspace.setActiveLeaf(existing, { focus: false });
      void this.app.workspace.revealLeaf(existing);
      return;
    }
    const leaf = this.app.workspace.getLeaf(true);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }

  /** 根据 alwaysReturnHome 开关挂载 / 卸载「关闭标签后返回仪表盘」监听 */
  private syncHomeBehavior(): void {
    const enabled = this.settings.alwaysReturnHome;
    if (enabled) document.body.addClass("jd-home-locked");
    else document.body.removeClass("jd-home-locked");

    if (enabled && !this.homeEventRef) {
      this.prevMainViewTypes = this.readMainViewTypes();
      const ref = this.app.workspace.on("layout-change", () => this.onLayoutChange());
      this.homeEventRef = ref;
      this.registerEvent(ref);
    } else if (!enabled && this.homeEventRef) {
      this.app.workspace.offref(this.homeEventRef);
      this.homeEventRef = null;
    }
  }

  private readMainViewTypes(): string[] {
    const types: string[] = [];
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!this.isSidebarLeaf(leaf)) types.push(leaf.view.getViewType());
    });
    return types;
  }

  private onLayoutChange(): void {
    const types = this.readMainViewTypes();
    const closedOne = types.length < this.prevMainViewTypes.length;
    this.prevMainViewTypes = types;
    if (closedOne) window.setTimeout(() => this.returnHome(), 0);
  }

  private returnHome(): void {
    if (!this.settings.alwaysReturnHome) return;
    const leaf = this.findMainDashboardLeaf();
    if (!leaf) return;
    if (this.app.workspace.getMostRecentLeaf() === leaf) return;
    this.app.workspace.setActiveLeaf(leaf, { focus: false });
    void this.app.workspace.revealLeaf(leaf);
  }

  private findMainDashboardLeaf(): WorkspaceLeaf | null {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).find((leaf) => !this.isSidebarLeaf(leaf)) ?? null;
  }

  private isSidebarLeaf(leaf: WorkspaceLeaf): boolean {
    const root = leaf.getRoot();
    return root === this.app.workspace.leftSplit || root === this.app.workspace.rightSplit;
  }

  /** 工作区恢复时可能残留多个仪表盘标签，只保留一个主标签 + 一个侧边栏标签 */
  private dedupeDashboardLeaves(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE);
    if (leaves.length <= 1) return;
    const main = leaves.find((leaf) => !this.isSidebarLeaf(leaf));
    const sidebar = leaves.find((leaf) => leaf !== main && this.isSidebarLeaf(leaf));
    for (const leaf of leaves) {
      if (leaf !== main && leaf !== sidebar) leaf.detach();
    }
  }

  /** 移动端：默认在右侧边栏打开一个仪表盘（若已有则去重） */
  private async ensureMobileSidebar(): Promise<void> {
    const sidebars = this.app.workspace.getLeavesOfType(VIEW_TYPE).filter((leaf) => this.isSidebarLeaf(leaf));
    if (sidebars.length > 0) {
      for (const leaf of sidebars.slice(1)) leaf.detach();
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getRightLeaf(true);
    if (leaf) await leaf.setViewState({ type: VIEW_TYPE, active: false });
  }
}