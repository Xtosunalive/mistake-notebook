import { App, Notice } from "obsidian";
import { setLucideIcon as setIcon } from "../../../ui/lucide-icon";
import { ConfirmModal } from "../../../ui/confirm-modal";
import { animateIn } from "../../../utils/motion";
import { basename } from "../../../utils/misc";
import { openFileAtLine } from "../../../utils/vault";
import {
  formatDeadlineLabel,
  formatEstimateMinutes,
  isVagueDoneWhen,
  taskKey,
  taskStatusLabel,
  taskTitle,
  todayString,
} from "../engine";
import { TalosTaskService } from "../service";
import { TalosTask, TalosTaskInputSection, TalosTasksSnapshot } from "../types";
import { TalosDeferModal } from "./defer-modal";
import { TalosTaskModal } from "./task-modal";

export interface TalosTaskPanelOptions {
  enabled: boolean;
  maxItems: number;
}

type TaskPoolView = "all" | "focus" | "todo";

/**
 * 仪表盘上的待办任务卡片内容。
 * 标题栏内嵌「焦点 / 待办 / 全部」切换标签，内容区只展示紧凑任务行。
 */
export class TalosTaskPanel {
  private app: App;
  private service: TalosTaskService;
  private bodyEl: HTMLElement;
  private headerEl: HTMLElement | null;
  private lastSignature = "";
  private filter: TaskPoolView = "all";
  private lastSnapshot: TalosTasksSnapshot | null = null;
  private lastOptions: TalosTaskPanelOptions | null = null;

  constructor(bodyEl: HTMLElement, app: App, service: TalosTaskService, headerEl?: HTMLElement) {
    this.bodyEl = bodyEl;
    this.app = app;
    this.service = service;
    this.headerEl = headerEl ?? null;
  }

  update(snapshot: TalosTasksSnapshot, opts: TalosTaskPanelOptions, animation: "always" | "auto" | "off" = "always"): void {
    this.lastSnapshot = snapshot;
    this.lastOptions = opts;
    const signature = `${opts.enabled}|${opts.maxItems}|${this.filter}|${snapshot.loaded}|${snapshot.error ?? ""}|${JSON.stringify(snapshot.doc)}`;
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (animation === "auto" && !changed) return;
    const animate = animation === "always" || (animation === "auto" && changed);

    this.bodyEl.empty();
    this.headerEl?.empty();
    if (!opts.enabled) return;

    if (snapshot.error) this.renderErrorBanner(snapshot);

    if (!snapshot.loaded) {
      this.bodyEl.createDiv({ cls: "jd-empty jd-talos-empty", text: "正在读取待办任务…" });
      return;
    }

    const doc = snapshot.doc;
    const today = todayString();
    const focusTasks = doc.active_focus.filter((task) => {
      const status = String(task.status ?? "active");
      return status !== "completed" && status !== "done";
    });
    const todoTasks = doc.todo.filter((task) => {
      const status = String(task.status ?? "pending");
      return status !== "completed" && status !== "done";
    });

    this.renderHeaderTabs(focusTasks.length, todoTasks.length, focusTasks.length + todoTasks.length);

    if (this.filter === "all") {
      const combined: Array<{ task: TalosTask; section: TalosTaskInputSection }> = [
        ...focusTasks.map((task) => ({ task, section: "active_focus" as const })),
        ...todoTasks.map((task) => ({ task, section: "todo" as const })),
      ];
      if (combined.length === 0) {
        this.renderEmpty("暂无待办任务");
        return;
      }
      const visible = combined.slice(0, Math.max(1, opts.maxItems));
      const list = this.bodyEl.createDiv({ cls: "jd-talos-list" });
      for (const item of visible) this.renderTaskRow(list, item.task, item.section, today);
      if (combined.length > visible.length) {
        this.bodyEl.createDiv({ cls: "jd-more", text: `还有 ${combined.length - visible.length} 条…` });
      }
      animateIn(this.bodyEl, ".jd-talos-row, .jd-more, .jd-empty", animate);
      return;
    }

    const tasks = this.filter === "focus" ? focusTasks : todoTasks;
    const section: TalosTaskInputSection = this.filter === "focus" ? "active_focus" : "todo";
    if (tasks.length === 0) {
      this.renderEmpty(this.filter === "focus" ? "暂无焦点任务" : "暂无待办任务");
      return;
    }
    const visible = tasks.slice(0, Math.max(1, opts.maxItems));
    const list = this.bodyEl.createDiv({ cls: "jd-talos-list" });
    for (const task of visible) this.renderTaskRow(list, task, section, today);
    if (tasks.length > visible.length) {
      this.bodyEl.createDiv({ cls: "jd-more", text: `还有 ${tasks.length - visible.length} 条…` });
    }
    animateIn(this.bodyEl, ".jd-talos-row, .jd-more, .jd-empty", animate);
  }

  private renderErrorBanner(snapshot: TalosTasksSnapshot): void {
    const banner = this.bodyEl.createDiv({ cls: "jd-talos-error", attr: { role: "alert" } });
    const icon = banner.createSpan({ cls: "jd-talos-error-icon" });
    setIcon(icon, "alert-triangle");
    icon.setAttribute("aria-hidden", "true");
    const text = banner.createDiv({ cls: "jd-talos-error-text" });
    const problems = snapshot.loadProblems ?? [];
    text.createDiv({ cls: "jd-talos-error-title", text: "待办任务文件读取失败，已暂停写入以保护原文件" });
    text.createDiv({ cls: "jd-talos-error-detail", text: snapshot.error });
    if (problems.length > 0) {
      const list = text.createEl("ul", { cls: "jd-talos-error-problems" });
      for (const problem of problems.slice(0, 8)) {
        list.createEl("li", { text: `${problem.entry}：${problem.reason}` });
      }
      if (problems.length > 8) list.createEl("li", { text: `…另有 ${problems.length - 8} 项` });
      text.createDiv({
        cls: "jd-talos-error-hint",
        text: "可先导出原文件人工修复；或先自动备份损坏文件，再放弃这些损坏项继续使用。",
      });
    } else {
      text.createDiv({ cls: "jd-talos-error-hint", text: "修复 JSON 或恢复备份后，重新打开仪表盘即可。" });
    }
    const actions = banner.createDiv({ cls: "jd-talos-error-actions" });
    const exportBtn = actions.createEl("button", { cls: "jd-talos-error-btn", text: "导出原文件" });
    exportBtn.addEventListener("click", () => {
      exportBtn.disabled = true;
      void this.service
        .exportRawData()
        .then((path) => new Notice(`已导出原文件：${path}`, 6000))
        .catch((err) => new Notice(`导出失败：${errorMessage(err)}`, 6000))
        .finally(() => {
          exportBtn.disabled = false;
        });
    });
    if (problems.length > 0) {
      let confirming = false;
      const salvageBtn = actions.createEl("button", {
        cls: "jd-talos-error-btn is-danger",
        text: `放弃损坏项并继续（${problems.length} 项）`,
      });
      salvageBtn.addEventListener("click", () => {
        if (!confirming) {
          confirming = true;
          salvageBtn.setText(`确认放弃 ${problems.length} 项损坏记录`);
          return;
        }
        salvageBtn.disabled = true;
        void this.service
          .loadDroppingInvalidEntries()
          .then((res) => new Notice(`已备份原文件并放弃 ${res.dropped} 项损坏记录，任务池恢复写入`, 6000))
          .catch((err) => {
            salvageBtn.disabled = false;
            new Notice(`放弃损坏项失败：${errorMessage(err)}`, 6000);
          });
      });
    }
  }

  private renderEmpty(text: string): void {
    this.bodyEl.createDiv({ cls: "jd-empty jd-talos-empty", text });
  }

  private renderHeaderTabs(focusCount: number, todoCount: number, allCount: number): void {
    if (!this.headerEl) return;
    const tabs = this.headerEl.createDiv({
      cls: "jd-header-tabs jd-talos-tabs",
      attr: { role: "tablist", "aria-label": "待办任务视图" },
    });
    const defs: Array<[TaskPoolView, string, number]> = [
      ["focus", "焦点", focusCount],
      ["todo", "待办", todoCount],
      ["all", "全部", allCount],
    ];
    for (const [view, label, count] of defs) {
      const active = this.filter === view;
      const btn = tabs.createEl("button", {
        cls: `jd-header-tab${active ? " is-active" : ""}`,
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": String(active),
        },
      });
      btn.createSpan({ text: label });
      btn.createSpan({ cls: "jd-header-tab-count", text: String(count) });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (this.filter === view) return;
        this.filter = view;
        if (!this.lastSnapshot || !this.lastOptions) return;
        this.lastSignature = "";
        this.update(this.lastSnapshot, this.lastOptions, "off");
      });
    }
  }

  private renderTaskRow(list: HTMLElement, task: TalosTask, section: TalosTaskInputSection, today: string): void {
    const key = taskKey(task);
    const row = list.createDiv({ cls: "jd-talos-row", attr: { "data-task-key": key } });
    const doneWhen = String(task.done_when ?? "").trim();
    const missingDone = section === "active_focus" && !task.source_path && isVagueDoneWhen(doneWhen);
    const deadline = String(task.deadline ?? "").trim();
    const overdue = !!deadline && deadline < today;

    const checkbox = row.createEl("button", {
      cls: "jd-talos-cb",
      attr: {
        role: "checkbox",
        "aria-checked": "false",
        "aria-label": "标记完成",
        "data-jd-tip": "标记完成并移入历史",
      },
    });
    checkbox.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (checkbox.disabled) return;
      checkbox.disabled = true;
      void this.service
        .completeTask(key)
        .then(() => new Notice(`已完成：${taskTitle(task)}`))
        .catch((err) => {
          checkbox.disabled = false;
          new Notice(`完成失败：${errorMessage(err)}`, 6000);
        });
    });

    const priority = priorityMeta(task.priority);
    const createdAt = String(task.created_at ?? "").trim();
    const sourcePath = String(task.source_path ?? "").trim();
    const source = sourceLabel(task.source);

    const tipParts = [taskTitle(task), `状态：${taskStatusLabel(task)}`];
    if (sourcePath) tipParts.push(`关联笔记：${sourcePath}`);
    if (priority) tipParts.push(`优先级：${priority.label}`);
    if (deadline) tipParts.push(`${formatDeadlineLabel(deadline, today)}（${deadline}）`);
    const tipEstimate = formatEstimateMinutes(task.estimate_minutes);
    if (tipEstimate) tipParts.push(`预计用时：${tipEstimate}`);
    const tipTags = Array.isArray(task.tags) ? task.tags.filter((tag) => String(tag ?? "").trim()) : [];
    if (tipTags.length > 0) tipParts.push(`标签：${tipTags.map((tag) => "#" + tag).join(" ")}`);
    if (createdAt) tipParts.push(`创建：${createdAt}`);
    if (source) tipParts.push(`来源：${source}`);
    if (doneWhen) tipParts.push(`完成标准：${doneWhen}`);
    if (missingDone) tipParts.push("需补完成标准");
    const note = String(task.note ?? "").trim();
    if (note) tipParts.push(`备注：${note}`);

    const originPath = String(task.origin_path ?? "").trim();
    if (originPath && originPath !== sourcePath) {
      const originBtn = row.createEl("button", {
        cls: "jd-talos-origin-btn",
        attr: { "aria-label": `打开来源笔记：${originPath}`, "data-jd-tip": `来源笔记：${originPath}` },
      });
      setIcon(originBtn, "link");
      originBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void openFileAtLine(this.app, originPath, 1);
      });
    }
    const titleEl = row.createSpan({
      cls: "jd-talos-title",
      attr: { role: "link", "data-jd-tip": tipParts.join(" · ") },
      text: taskTitle(task),
    });
    titleEl.addEventListener("click", () => {
      if (sourcePath) void openFileAtLine(this.app, sourcePath, task.source_line);
      else this.openEdit(task, section);
    });

    if (priority) {
      row.createSpan({
        cls: `jd-talos-priority-dot jd-talos-priority-dot--${priority.tone}`,
        attr: { "data-jd-tip": `优先级：${priority.tip}` },
      });
    }

    const metaParts: string[] = [];
    if (deadline) {
      const deadlineText = formatDeadlineLabel(deadline, today);
      metaParts.push(deadlineText.includes("逾期") ? deadlineText : `${deadlineText}`);
    }
    const estimate = formatEstimateMinutes(task.estimate_minutes);
    if (estimate) metaParts.push(estimate);
    const tags = Array.isArray(task.tags) ? task.tags.filter((tag) => String(tag ?? "").trim()) : [];
    if (tags.length > 0) metaParts.push(tags.map((tag) => `#${tag}`).join(" "));
    if (sourcePath) metaParts.push(basename(sourcePath).replace(/\.md$/i, ""));
    else if (createdAt) metaParts.push(shortDate(createdAt));
    if (source && !sourcePath) metaParts.push(source);
    if (metaParts.length > 0) {
      row.createSpan({
        cls: `jd-talos-row-meta${overdue ? " is-overdue" : ""}`,
        text: metaParts.join(" · "),
        attr: { "data-jd-tip": tipParts.join(" · ") },
      });
    }

    const actions = row.createDiv({ cls: "jd-talos-actions" });
    this.addAction(actions, "link", "复制任务链接", () => this.copyTaskLink(task));
    if (sourcePath) {
      this.addAction(actions, "file-text", "打开关联笔记", () =>
        void openFileAtLine(this.app, sourcePath, task.source_line),
      );
    }
    this.addAction(actions, "pencil", "编辑任务", () => this.openEdit(task, section));

    if (sourcePath) {
      // 笔记中的任务以 Markdown 行为准，降级 / 延后请在原笔记中调整
    } else if (section === "active_focus") {
      this.addAction(actions, "clock", "延后（移入待办，可设日期）", () => this.openDefer(task));
      this.addAction(actions, "arrow-down", "降级为待办", () => {
        void this.service
          .demoteTask(key)
          .then(() => new Notice(`已降级为待办：${taskTitle(task)}`))
          .catch((err) => new Notice(`降级失败：${errorMessage(err)}`, 6000));
      });
    } else {
      this.addAction(actions, "arrow-up", "升级为焦点任务", () => {
        this.openEdit(task, "todo", { promoteOnSave: true });
      });
      this.addAction(actions, "clock", "延后 / 修改顺延日期", () => this.openDefer(task));
      this.addAction(actions, "trash-2", "删除待办", () => this.confirmDelete(task));
    }
  }

  /** 从任务深链定位：切换到「全部」并滚动高亮；任务不在当前渲染范围时直接打开编辑弹窗 */
  revealTask(key: string): boolean {
    if (!this.lastSnapshot?.loaded) return false;
    const doc = this.lastSnapshot.doc;
    const pool: Array<{ task: TalosTask; section: TalosTaskInputSection }> = [
      ...doc.active_focus.map((task) => ({ task, section: "active_focus" as const })),
      ...doc.todo.map((task) => ({ task, section: "todo" as const })),
    ];
    const hit = pool.find((item) => taskKey(item.task) === key || String(item.task.id ?? "") === key);
    if (!hit) return false;
    if (this.filter !== "all") this.filter = "all";
    const opts = this.lastOptions;
    if (!opts) return false;
    this.lastSignature = "";
    this.update(this.lastSnapshot, opts, "off");
    const row = Array.from(this.bodyEl.querySelectorAll<HTMLElement>("[data-task-key]")).find(
      (el) => el.getAttribute("data-task-key") === key,
    );
    if (!row) {
      this.openEdit(hit.task, hit.section);
      return true;
    }
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.add("is-highlight");
    window.setTimeout(() => row.classList.remove("is-highlight"), 2200);
    return true;
  }

  private copyTaskLink(task: TalosTask): void {
    const key = taskKey(task);
    const vault = this.app.vault.getName();
    const link = `obsidian://j-dashboard?action=reveal-task&task=${encodeURIComponent(key)}&vault=${encodeURIComponent(vault)}`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(link)
        .then(() => new Notice("已复制任务链接"))
        .catch(() => new Notice(`复制失败，请手动复制：${link}`, 8000));
      return;
    }
    new Notice(`任务链接：${link}`, 8000);
  }

  private confirmDelete(task: TalosTask): void {
    const key = taskKey(task);
    new ConfirmModal(this.app, {
      title: "删除待办任务",
      message: `确定删除「${taskTitle(task)}」？删除后在提示消失前可点「撤销」恢复。`,
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        await this.service.deleteTodoTask(key);
      },
    }).open();
  }

  private addAction(actions: HTMLElement, icon: string, label: string, handler: () => void): void {
    const btn = actions.createEl("button", {
      cls: "jd-talos-action-btn",
      attr: { "aria-label": label, "data-jd-tip": label },
    });
    setIcon(btn, icon);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      handler();
    });
  }

  private openEdit(
    task: TalosTask,
    section: TalosTaskInputSection,
    extra?: { promoteOnSave?: boolean },
  ): void {
    new TalosTaskModal(this.app, this.service, {
      mode: "edit",
      section,
      task,
      ...extra,
    }).open();
  }

  private openDefer(task: TalosTask): void {
    new TalosDeferModal(this.app, this.service, task).open();
  }
}

interface PriorityMeta {
  label: string;
  tone: "red" | "yellow" | "green" | "default";
  tip: string;
}

function priorityMeta(raw: unknown): PriorityMeta | null {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return null;
  if (value === "red" || value === "high" || value === "urgent" || value === "p0") {
    return { label: "高优先级", tone: "red", tip: "高（red）" };
  }
  if (value === "yellow" || value === "amber" || value === "medium" || value === "mid" || value === "p1") {
    return { label: "中优先级", tone: "yellow", tip: "中（yellow）" };
  }
  if (value === "green" || value === "low" || value === "p2") {
    return { label: "低优先级", tone: "green", tip: "低（green）" };
  }
  return { label: `优先级 ${value}`, tone: "default", tip: value };
}

function sourceLabel(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value === "vault") return "笔记任务";
  if (value === "quick-capture") return "快速记录";
  if (value === "j-dashboard") return "仪表盘";
  if (value === "cli") return "命令行";
  return value;
}

function shortDate(raw: string): string {
  const m = raw.match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : raw;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}