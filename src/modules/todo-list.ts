import { moment } from "../utils/moment";
import { App, Notice, TFile } from "obsidian";
import { setLucideIcon as setIcon } from "../ui/lucide-icon";
import { cleanTaskText, COMPLETION_MARK_RE } from "../data/task-parser";
import type { AnimationMode, DashboardData, TaskItem } from "../types";
import { animateIn } from "../utils/motion";
import { pathMatchesFolders } from "../utils/misc";
import { openFileAtLine } from "../utils/vault";

/**
 * 「待办任务」列表模块。
 * 对应反编译包中的 mi：汇总全库（排除配置文件夹）未完成任务，点击复选框直接回写源文件。
 * 写回前会校验该行是否被外部改动；写入异常会恢复勾选状态并给出提示。
 */

export interface TodoListOptions {
  excludeFolders: string[];
  maxItems: number;
}

/** 内联渲染文本中的标签与 **加粗** */
const INLINE_MARKUP_RE = /(#[\w\u4e00-\u9fa5][\w\u4e00-\u9fa5\/-]*)|(\*\*[^*\n]+\*\*)/g;
const PRIORITY_ICONS = ["", "chevrons-up", "chevron-up", "chevron-down"];

export class TodoListModule {
  private app: App;
  private bodyEl: HTMLElement;
  private lastSignature = "";
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(bodyEl: HTMLElement, app: App) {
    this.app = app;
    this.bodyEl = bodyEl;
  }

  update(data: DashboardData, opts: TodoListOptions, animation: AnimationMode = "always"): void {
    const pending: TaskItem[] = [];
    for (const file of data.files) {
      if (pathMatchesFolders(file.path, opts.excludeFolders)) continue;
      for (const task of file.tasks) {
        if (!task.completed) pending.push(task);
      }
    }
    pending.sort((a, b) =>
      a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path),
    );
    const visible = pending.slice(0, opts.maxItems);
    const signature =
      `${pending.length}|` +
      visible
        .map(
          (task) =>
            `${task.path}:${task.line}:${task.completed ? 1 : 0}:${task.indent}:${task.priority}:${task.due ?? ""}:${task.text}`,
        )
        .join("|");
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (animation === "auto" && !changed) return;
    const animate = animation === "always" || (animation === "auto" && changed);
    const createdTimes = new Map(data.files.map((file) => [file.path, file.ctime]));

    this.bodyEl.empty();
    if (visible.length === 0) {
      const empty = this.bodyEl.createDiv({ cls: "jd-empty" });
      const icon = empty.createSpan({ cls: "jd-empty-icon" });
      setIcon(icon, "check-check");
      icon.setAttribute("aria-hidden", "true");
      empty.createSpan({ text: "暂无待办任务" });
      animateIn(this.bodyEl, ".jd-empty", animate);
      return;
    }

    const list = this.bodyEl.createDiv({ cls: "jd-task-list" });
    for (const task of visible) this.renderTask(list, task, createdTimes.get(task.path) ?? 0);
    if (pending.length > visible.length) {
      this.bodyEl.createDiv({ cls: "jd-more", text: `还有 ${pending.length - visible.length} 条…` });
    }
    animateIn(this.bodyEl, ".jd-task-row, .jd-more", animate);
  }

  private renderTask(list: HTMLElement, task: TaskItem, ctime: number): void {
    const row = list.createDiv({ cls: "jd-task-row" + (task.indent > 0 ? " jd-task--indented" : "") });
    row.style.setProperty("--indent", String(task.indent));

    const checkbox = row.createEl("button", {
      cls: "jd-task-cb" + (task.completed ? " done" : ""),
      attr: {
        role: "checkbox",
        "aria-checked": String(!!task.completed),
        "aria-label": "点击完成 / 取消",
        "data-jd-tip": "点击完成 / 取消",
      },
    });
    checkbox.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      checkbox.addClass("done");
      row.classList.add("jd-task--leaving");
      window.setTimeout(
        () =>
          this.enqueueToggle(task, () => {
            checkbox.removeClass("done");
            row.classList.remove("jd-task--leaving");
          }),
        280,
      );
    });

    const textEl = row.createDiv({
      cls: "jd-task-text",
      attr: {
        role: "link",
        tabindex: "0",
        "aria-label": `打开 ${task.path} 第 ${task.line + 1} 行`,
        "data-jd-tip": `打开 ${task.path} 第 ${task.line + 1} 行`,
      },
    });
    const inlineTags = this.renderTaskText(textEl, task.text);

    if (task.priority > 0) {
      const pri = textEl.createSpan({ cls: "jd-task-pri" });
      setIcon(pri, PRIORITY_ICONS[task.priority]);
    }
    if (task.due) {
      const overdue = task.due < moment().format("YYYY-MM-DD");
      const dueEl = textEl.createSpan({ cls: "jd-task-due" + (overdue ? " overdue" : "") });
      setIcon(dueEl, "calendar");
      dueEl.createSpan({ text: task.due.slice(5) });
    }
    const tagAlreadyShown = (tag: string) =>
      [...inlineTags].some((shown) => shown === "#" + tag || shown.startsWith("#" + tag + "/"));
    for (const tag of task.tags.filter((t) => !tagAlreadyShown(t))) {
      textEl
        .createEl("a", {
          cls: "tag jd-task-tag",
          attr: { href: "#" + tag, tabindex: "-1" },
          text: "#" + tag,
        })
        .addEventListener("click", (ev) => ev.preventDefault());
    }

    const source = row.createDiv({ cls: "jd-task-src" });
    source.createSpan({ text: task.path });
    source.createSpan({ text: " · " + moment(ctime).format("YYYY-MM-DD HH:mm") });

    const openTask = () => void openFileAtLine(this.app, task.path, task.line);
    row.addEventListener("click", openTask);
    textEl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openTask();
      }
    });
  }

  /** 将任务文本中的 #标签 与 **加粗** 转成对应元素；返回文本里已内联出现的标签集合 */
  private renderTaskText(container: HTMLElement, text: string): Set<string> {
    const seen = new Set<string>();
    const re = new RegExp(INLINE_MARKUP_RE.source, "g");
    let cursor = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      if (match.index > cursor) container.createSpan({ text: text.slice(cursor, match.index) });
      if (match[1]) {
        seen.add(match[1]);
        container
          .createEl("a", { cls: "tag", attr: { href: match[1] }, text: match[1] })
          .addEventListener("click", (ev) => ev.preventDefault());
      } else if (match[2]) {
        container.createEl("strong", { text: match[2].slice(2, -2) });
      }
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) container.createSpan({ text: text.slice(cursor) });
    return seen;
  }

  private enqueueToggle(task: TaskItem, revert: () => void): void {
    this.writeQueue = this.writeQueue.then(() => this.toggleTask(task, revert));
  }

  /** 在源文件中把对应行从 [ ] ↔ [x] 翻转；完成时追加 [completion:: YYYY-MM-DD] */
  private async toggleTask(task: TaskItem, revert: () => void): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(task.path);
    if (!(file instanceof TFile)) {
      revert();
      return;
    }
    try {
      const lines = (await this.app.vault.read(file)).split("\n");
      const line = lines[task.line];
      if (!line || cleanTaskText(line) !== cleanTaskText(task.text)) {
        revert();
        new Notice("这条任务已被改动，本次勾选没有写入；列表稍后自动刷新，请再试一次");
        return;
      }
      if (task.completed) {
        lines[task.line] = line.replace(/\[(x|X)\]/, "[ ]").replace(COMPLETION_MARK_RE, "");
      } else {
        const checked = line.replace(/\[ \]/, "[x]").replace(COMPLETION_MARK_RE, "").trimEnd();
        lines[task.line] = `${checked} [completion:: ${moment().format("YYYY-MM-DD")}]`;
      }
      await this.app.vault.modify(file, lines.join("\n"));
    } catch (err) {
      revert();
      new Notice("写入失败（文件可能被占用），本次勾选未生效");
    }
  }
}

// 保留引用，便于后续在测试中直接解析单行任务
