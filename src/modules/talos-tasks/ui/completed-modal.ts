import { App, Modal, Notice } from "obsidian";
import { ConfirmModal } from "../../../ui/confirm-modal";
import { setLucideIcon as setIcon } from "../../../ui/lucide-icon";
import { openFileAtLine } from "../../../utils/vault";
import { formatDeadlineLabel, taskKey, taskTitle, todayString } from "../engine";
import { isOnTimeCompleted } from "../review";
import { TalosTaskService } from "../service";
import { TalosTask } from "../types";
import { TalosTaskDetailModal } from "./task-modal";

type HistoryFilter = "all" | "ontime" | "overdue" | "outcome";

const FILTER_LABELS: Array<{ key: HistoryFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "ontime", label: "按期" },
  { key: "overdue", label: "逾期完成" },
  { key: "outcome", label: "有成果" },
];

function isOverdueCompleted(task: TalosTask): boolean {
  const deadline = String(task.deadline ?? "").trim();
  const completedAt = String(task.completed_at ?? "").trim().slice(0, 10);
  return !!deadline && !!completedAt && completedAt > deadline;
}

/** 数据统计「完成任务」卡片弹窗：搜索 / 筛选 / 逾期标记 / 打开成果 / 生成本期复盘 */
export class TalosCompletedTasksModal extends Modal {
  private tasks: TalosTask[];
  private focusKey: string;
  private onGenerateReview?: () => void;
  private service?: TalosTaskService;
  private query = "";
  private filter: HistoryFilter = "all";
  private listEl: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    app: App,
    tasks: TalosTask[],
    opts?: { focusKey?: string; onGenerateReview?: () => void; service?: TalosTaskService },
  ) {
    super(app);
    this.tasks = tasks;
    this.focusKey = String(opts?.focusKey ?? "");
    this.onGenerateReview = opts?.onGenerateReview;
    this.service = opts?.service;
  }

  onOpen(): void {
    this.unsubscribe = this.service?.subscribe(() => this.applySnapshot()) ?? null;
    this.renderAll();
    this.applySnapshot();
  }

  /** 任务池异步同步完成后，刷新已打开弹窗里的计数与列表 */
  private applySnapshot(): void {
    if (!this.service) return;
    const snapshot = this.service.getSnapshot();
    if (!snapshot?.loaded || snapshot.error) return;
    const next = snapshot.doc.historical_focus_pool;
    if (JSON.stringify(next) === JSON.stringify(this.tasks)) return;
    const wasEmpty = this.tasks.length === 0;
    this.tasks = next;
    if (wasEmpty !== (next.length === 0)) {
      this.renderAll();
      return;
    }
    this.titleEl.setText(`已完成任务（${this.tasks.length}）`);
    this.renderList();
  }

  private renderAll(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.listEl = null;
    this.titleEl.setText(`已完成任务（${this.tasks.length}）`);
    if (this.tasks.length === 0) {
      contentEl.createDiv({ cls: "jd-empty", text: "暂无已完成任务" });
    } else {
      const toolbar = contentEl.createDiv({ cls: "jd-history-toolbar" });
      const searchWrap = toolbar.createDiv({ cls: "jd-history-search" });
      const searchInput = searchWrap.createEl("input", {
        cls: "jd-create-input jd-history-search-input",
        attr: {
          type: "text",
          role: "searchbox",
          placeholder: "搜索标题、备注、标签或成果…",
          "aria-label": "搜索已完成任务",
          autocomplete: "off",
          spellcheck: "false",
        },
      });
      searchInput.value = this.query;
      searchInput.addEventListener("input", () => {
        this.query = searchInput.value.trim().toLowerCase();
        this.renderList();
      });

      const filters = toolbar.createDiv({ cls: "jd-history-filters", attr: { role: "group", "aria-label": "筛选已完成任务" } });
      const buttons: Array<{ key: HistoryFilter; el: HTMLButtonElement }> = [];
      for (const item of FILTER_LABELS) {
        const btn = filters.createEl("button", {
          cls: "jd-history-filter-btn",
          text: item.label,
          attr: { type: "button", "aria-pressed": String(this.filter === item.key) },
        });
        btn.addEventListener("click", () => {
          this.filter = item.key;
          for (const entry of buttons) entry.el.setAttribute("aria-pressed", String(entry.key === item.key));
          this.renderList();
        });
        buttons.push({ key: item.key, el: btn });
      }

      this.listEl = contentEl.createDiv({ cls: "jd-talos-list jd-talos-history-list" });
      this.listEl.style.maxHeight = "52vh";
      this.listEl.style.overflowY = "auto";
      this.renderList();
    }
    const buttonsRow = contentEl.createDiv({ cls: "modal-button-container jd-history-footer" });
    if (this.onGenerateReview) {
      const reviewBtn = buttonsRow.createEl("button", {
        cls: "jd-btn jd-history-review-btn",
        text: "生成本期复盘",
        attr: { type: "button" },
      });
      reviewBtn.addEventListener("click", () => {
        const handler = this.onGenerateReview;
        this.close();
        window.setTimeout(() => handler?.(), 0);
      });
    }
    const closeBtn = buttonsRow.createEl("button", { cls: "mod-cta", text: "关闭", attr: { type: "button" } });
    closeBtn.addEventListener("click", () => this.close());
  }

  private filteredTasks(): TalosTask[] {
    return this.tasks.filter((task) => {
      if (this.filter === "ontime" && !isOnTimeCompleted(task)) return false;
      if (this.filter === "overdue" && !isOverdueCompleted(task)) return false;
      if (this.filter === "outcome" && !String(task.outcome ?? "").trim()) return false;
      if (!this.query) return true;
      const haystack = [
        taskTitle(task),
        String(task.note ?? ""),
        Array.isArray(task.tags) ? task.tags.join(" ") : "",
        String(task.outcome ?? ""),
      ]
        .join("\n")
        .toLowerCase();
      return haystack.includes(this.query);
    });
  }

  private renderList(): void {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    const visible = this.filteredTasks();
    if (visible.length === 0) {
      list.createDiv({ cls: "jd-empty", text: "没有符合条件的已完成任务" });
      return;
    }
    const today = todayString();
    let focusRow: HTMLElement | null = null;
    for (const task of visible) {
      const key = taskKey(task);
      const isFocus = !!this.focusKey && (key === this.focusKey || String(task.id ?? "") === this.focusKey);
      const row = list.createDiv({
        cls: `jd-talos-row jd-talos-row--history${isFocus ? " is-highlight" : ""}`,
        attr: {
          role: "button",
          tabindex: "0",
          "data-task-key": key,
          "aria-label": `查看已完成任务：${taskTitle(task)}`,
          "data-jd-tip": "点击查看任务详情",
        },
      });
      if (isFocus) focusRow = row;
      const open = () => new TalosTaskDetailModal(this.app, task).open();
      row.addEventListener("click", open);
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          open();
        }
      });
      const check = row.createSpan({ cls: "jd-talos-history-check" });
      setIcon(check, "check-check");
      check.setAttribute("aria-hidden", "true");
      const main = row.createDiv({ cls: "jd-talos-main" });
      const titleLine = main.createDiv({ cls: "jd-talos-title-line" });
      titleLine.createSpan({ cls: "jd-talos-title", text: taskTitle(task) });
      const completedAt = String(task.completed_at ?? "").trim();
      if (completedAt) {
        titleLine.createSpan({ cls: "jd-talos-history-date", text: completedAt });
      }
      const overdue = isOverdueCompleted(task);
      if (overdue) {
        const deadline = String(task.deadline ?? "").trim();
        titleLine.createSpan({
          cls: "jd-history-flag is-overdue",
          text: `逾期完成 · ${formatDeadlineLabel(deadline, today)}`,
        });
      }
      const outcome = String(task.outcome ?? "").trim();
      if (outcome) {
        const outcomeBtn = titleLine.createEl("button", {
          cls: "jd-history-outcome-btn",
          attr: {
            type: "button",
            "aria-label": `打开成果：${outcome}`,
            "data-jd-tip": `打开成果：${outcome}`,
          },
        });
        const icon = outcomeBtn.createSpan({ cls: "jd-history-outcome-icon" });
        setIcon(icon, "external-link");
        icon.setAttribute("aria-hidden", "true");
        outcomeBtn.createSpan({ text: "打开成果" });
        outcomeBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          void openFileAtLine(this.app, outcome, 1);
        });
        outcomeBtn.addEventListener("keydown", (ev) => ev.stopPropagation());
      }

      const actions = row.createDiv({ cls: "jd-talos-actions" });
      this.addRowAction(actions, "link", "复制任务链接", () => this.copyTaskLink(task));
      this.addRowAction(actions, "trash-2", "删除已完成任务", () => this.confirmDelete(task));
    }
    if (focusRow) {
      window.setTimeout(() => {
        focusRow?.scrollIntoView({ block: "center", behavior: "smooth" });
        window.setTimeout(() => focusRow?.classList.remove("is-highlight"), 2200);
      }, 30);
    }
  }

  private addRowAction(actions: HTMLElement, icon: string, label: string, handler: () => void): void {
    const btn = actions.createEl("button", {
      cls: "jd-talos-action-btn",
      attr: { type: "button", "aria-label": label, "data-jd-tip": label },
    });
    setIcon(btn, icon);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      handler();
    });
    btn.addEventListener("keydown", (ev) => ev.stopPropagation());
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
    const service = this.service;
    if (!service) {
      new Notice("当前无法删除任务：任务服务未就绪");
      return;
    }
    const sourcePath = String(task.source_path ?? "").trim();
    const message = sourcePath
      ? `确定删除已完成任务「${taskTitle(task)}」？会同时删除原笔记（${sourcePath}）中的这一行任务，删除后无法撤销。`
      : `确定删除已完成任务「${taskTitle(task)}」？删除后在提示消失前可点「撤销」恢复。`;
    new ConfirmModal(this.app, {
      title: "删除已完成任务",
      message,
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        await service.deleteCompletedTask(taskKey(task));
        const key = taskKey(task);
        this.tasks = this.tasks.filter((item) => taskKey(item) !== key && String(item.id ?? "") !== String(task.id ?? ""));
        this.titleEl.setText(`已完成任务（${this.tasks.length}）`);
        if (sourcePath) new Notice(`已删除已完成任务：${taskTitle(task)}`);
        if (this.tasks.length === 0) {
          this.contentEl.empty();
          this.contentEl.createDiv({ cls: "jd-empty", text: "暂无已完成任务" });
          const buttonsRow = this.contentEl.createDiv({ cls: "modal-button-container" });
          const closeBtn = buttonsRow.createEl("button", { cls: "mod-cta", text: "关闭", attr: { type: "button" } });
          closeBtn.addEventListener("click", () => this.close());
          return;
        }
        this.renderList();
      },
    }).open();
  }

  onClose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.contentEl.empty();
    this.listEl = null;
  }
}
