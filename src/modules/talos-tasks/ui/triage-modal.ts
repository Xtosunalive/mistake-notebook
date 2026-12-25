import { App, Modal, Notice, TFile } from "obsidian";
import { ConfirmModal } from "../../../ui/confirm-modal";
import { SearchableSelect } from "../../../ui/searchable-select";
import { taskKey, taskTitle } from "../engine";
import { TalosTaskService } from "../service";
import { TalosTask } from "../types";
import { TalosTaskDetailModal } from "./task-modal";

function normalizePriority(value: unknown): "red" | "yellow" | "green" {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "yellow" || v === "amber" || v === "medium" || v === "mid") return "yellow";
  if (v === "green" || v === "low") return "green";
  return "red";
}

const PRIORITY_OPTIONS = [
  { value: "", label: "无" },
  { value: "red", label: "高（红）" },
  { value: "yellow", label: "中（黄）" },
  { value: "green", label: "低（绿）" },
];

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface TriageStats {
  saved: number;
  skipped: number;
  deleted: number;
}

/** 逐条整理待办任务：1 保留 · 2 升级 · 3 延后 · 4 删除；⌘Enter 保存下一条 · ⌘⇧S 跳过 · ⌘⌫ 删除 */
export class TalosTriageModal extends Modal {
  private service: TalosTaskService;
  private queue: TalosTask[] = [];
  private skipped: TalosTask[] = [];
  private total = 0;
  private index = 0;
  private stats: TriageStats = { saved: 0, skipped: 0, deleted: 0 };
  private upgradeOpen = false;
  private busy = false;
  private controls: SearchableSelect[] = [];
  private onDone?: () => void;

  constructor(app: App, service: TalosTaskService, opts?: { onDone?: () => void }) {
    super(app);
    this.service = service;
    this.onDone = opts?.onDone;
  }

  onOpen(): void {
    this.titleEl.setText("逐条整理待办任务");
    this.modalEl.addClass("jd-triage-modal");
    const snapshot = this.service.getSnapshot();
    const doc = snapshot.doc;
    this.queue = doc.todo.filter((task) => {
      const status = String(task.status ?? "pending");
      return status !== "completed" && status !== "done";
    });
    this.total = this.queue.length;
    this.index = 0;
    this.skipped = [];
    this.stats = { saved: 0, skipped: 0, deleted: 0 };
    this.upgradeOpen = false;
    this.contentEl.addEventListener("keydown", (ev) => this.handleKeydown(ev));
    this.renderCurrent();
  }

  onClose(): void {
    for (const control of this.controls) control.destroy();
    this.controls = [];
    this.contentEl.empty();
    this.onDone?.();
  }

  private current(): TalosTask | null {
    return this.queue[this.index] ?? null;
  }

  private handleKeydown(ev: KeyboardEvent): void {
    if (this.busy) return;
    const mod = ev.metaKey || ev.ctrlKey;
    const target = ev.target as HTMLElement | null;
    const inField = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA");
    if (mod && ev.key === "Enter") {
      ev.preventDefault();
      void (this.upgradeOpen ? this.confirmUpgrade() : this.saveCurrent());
      return;
    }
    if (mod && ev.shiftKey && String(ev.key).toLowerCase() === "s") {
      ev.preventDefault();
      this.skipCurrent();
      return;
    }
    if (mod && (ev.key === "Backspace" || ev.key === "Delete")) {
      ev.preventDefault();
      this.confirmDelete();
      return;
    }
    if (inField || mod || ev.altKey) return;
    if (ev.key === "1") {
      ev.preventDefault();
      void this.saveCurrent();
    } else if (ev.key === "2") {
      ev.preventDefault();
      this.openUpgrade();
    } else if (ev.key === "3") {
      ev.preventDefault();
      void this.deferCurrent();
    } else if (ev.key === "4") {
      ev.preventDefault();
      this.confirmDelete();
    }
  }

  private renderCurrent(): void {
    for (const control of this.controls) control.destroy();
    this.controls = [];
    const el = this.contentEl;
    el.empty();
    const task = this.current();
    if (!task) {
      this.renderSummary();
      return;
    }
    this.upgradeOpen = false;
    const progress = el.createDiv({ cls: "jd-triage-progress" });
    progress.createSpan({ text: `第 ${this.index + 1}/${this.queue.length} 条` });
    if (task.source_path) {
      progress.createSpan({ cls: "jd-triage-source", text: "笔记任务" });
    }

    const form = el.createDiv({ cls: "jd-triage-form" });
    const titleField = form.createDiv({ cls: "jd-create-field" });
    titleField.createEl("label", { text: "标题" });
    const titleInput = titleField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "任务标题" },
    });
    titleInput.value = taskTitle(task);

    const row = form.createDiv({ cls: "jd-create-field-row" });
    const priorityField = row.createDiv({ cls: "jd-create-field" });
    priorityField.createEl("label", { text: "优先级" });
    const prioritySelect = new SearchableSelect(priorityField, {
      ariaLabel: "优先级",
      placeholder: "选择优先级…",
      options: PRIORITY_OPTIONS,
      initialValue: String(task.priority ?? "").trim().toLowerCase(),
    });
    this.controls.push(prioritySelect);

    const deadlineField = row.createDiv({ cls: "jd-create-field" });
    deadlineField.createEl("label", { text: "截止日期（可选）" });
    const deadlineInput = deadlineField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "date", "aria-label": "截止日期" },
    });
    deadlineInput.value = String(task.deadline ?? "");

    const noteField = form.createDiv({ cls: "jd-create-field" });
    noteField.createEl("label", { text: "备注（可选）" });
    const noteInput = noteField.createEl("textarea", {
      cls: "jd-create-input jd-triage-note",
      attr: { rows: "2", "aria-label": "备注" },
    });
    noteInput.value = String(task.note ?? "");

    const upgradePanel = el.createDiv({ cls: "jd-triage-upgrade" });
    upgradePanel.hide();

    const errorEl = el.createDiv({ cls: "jd-create-error" });
    errorEl.setAttribute("aria-live", "polite");

    const readPatch = () => {
      const title = titleInput.value.replace(/\s+/g, " ").trim();
      const rawPriority = String(prioritySelect.value ?? "").trim();
      return {
        title,
        priority: rawPriority ? normalizePriority(rawPriority) : "",
        deadline: deadlineInput.value.trim(),
        note: noteInput.value.trim(),
      };
    };

    const actions = el.createDiv({ cls: "jd-triage-actions" });
    const makeAction = (label: string, keyHint: string, cls: string, handler: () => void) => {
      const btn = actions.createEl("button", {
        cls: `jd-btn jd-triage-action ${cls}`,
        attr: { type: "button", "aria-label": `${label}（${keyHint}）` },
      });
      btn.createSpan({ cls: "jd-triage-key", text: keyHint });
      btn.createSpan({ text: label });
      btn.addEventListener("click", handler);
      return btn;
    };
    makeAction("保留", "1", "is-primary", () => void this.saveCurrent());
    makeAction("升级为焦点", "2", "", () => this.openUpgrade());
    makeAction("延后", "3", "", () => void this.deferCurrent());
    makeAction("删除", "4", "is-danger", () => this.confirmDelete());
    makeAction("跳过", "⌘⇧S", "", () => this.skipCurrent());

    const footer = el.createDiv({ cls: "jd-triage-footer" });
    const tip = footer.createSpan({
      cls: "jd-triage-tip",
      text: "⌘Enter 保存下一条 · ⌘⇧S 跳过 · ⌘⌫ 删除 · Esc 退出",
    });
    tip.setAttribute("aria-hidden", "true");

    this.formReader = { readPatch, titleInput, deadlineInput, noteInput, upgradePanel, errorEl, titleField };
    window.setTimeout(() => titleInput.focus(), 0);
  }

  private formReader: {
    readPatch: () => { title: string; priority: string; deadline: string; note: string };
    titleInput: HTMLInputElement;
    deadlineInput: HTMLInputElement;
    noteInput: HTMLTextAreaElement;
    upgradePanel: HTMLElement;
    errorEl: HTMLElement;
    titleField: HTMLElement;
  } | null = null;

  private openUpgrade(): void {
    const task = this.current();
    const form = this.formReader;
    if (!task || !form || this.busy) return;
    if (task.source_path) {
      form.errorEl.setText("笔记中的任务请在原笔记中调整或删除，无法直接升级");
      return;
    }
    if (this.upgradeOpen) return;
    this.upgradeOpen = true;
    const panel = form.upgradePanel;
    panel.empty();
    panel.show();
    const row = panel.createDiv({ cls: "jd-create-field-row" });
    const targetField = row.createDiv({ cls: "jd-create-field" });
    targetField.createEl("label", { text: "关联笔记 / 项目（必填）" });
    const targetSelect = new SearchableSelect(targetField, {
      ariaLabel: "关联笔记或项目",
      placeholder: "输入名称搜索…",
      options: this.app.vault
        .getMarkdownFiles()
        .map((file: TFile) => ({ value: file.path, label: file.path.replace(/\.md$/i, "") })),
      initialValue: "",
    });
    this.controls.push(targetSelect);
    const doneField = row.createDiv({ cls: "jd-create-field" });
    doneField.createEl("label", { text: "完成标准（必填）" });
    const doneInput = doneField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "完成标准", placeholder: "怎样算完成？" },
    });
    doneInput.value = String(task.done_when ?? "");
    const confirmRow = panel.createDiv({ cls: "jd-triage-upgrade-actions" });
    const confirmBtn = confirmRow.createEl("button", {
      cls: "jd-btn mod-cta",
      text: "确认升级（⌘Enter）",
      attr: { type: "button" },
    });
    confirmBtn.addEventListener("click", () => void this.confirmUpgrade());
    this.upgradeReader = { targetSelect, doneInput };
    window.setTimeout(() => doneInput.focus(), 0);
  }

  private upgradeReader: {
    targetSelect: SearchableSelect;
    doneInput: HTMLInputElement;
  } | null = null;

  private async confirmUpgrade(): Promise<void> {
    const task = this.current();
    const form = this.formReader;
    const reader = this.upgradeReader;
    if (!task || !form || !reader || this.busy) return;
    if (task.source_path) {
      form.errorEl.setText("笔记中的任务请在原笔记中调整或删除，无法直接升级");
      return;
    }
    const patch = form.readPatch();
    if (!patch.title) {
      form.errorEl.setText("请输入任务标题");
      form.titleInput.focus();
      return;
    }
    const target = String(reader.targetSelect.value ?? "").trim();
    const doneWhen = String(reader.doneInput.value ?? "").replace(/\s+/g, " ").trim();
    if (!target) {
      form.errorEl.setText("升级为焦点任务必须选择关联的项目或笔记");
      return;
    }
    if (!doneWhen) {
      form.errorEl.setText("升级为焦点任务必须填写完成标准");
      return;
    }
    this.busy = true;
    try {
      await this.service.updateTask(taskKey(task), { ...patch, done_when: doneWhen });
      await this.service.promoteTask(taskKey(task), target);
      this.stats.saved += 1;
      this.advance();
    } catch (err) {
      form.errorEl.setText(errorMessage(err));
    } finally {
      this.busy = false;
    }
  }

  private async saveCurrent(): Promise<void> {
    const task = this.current();
    const form = this.formReader;
    if (!task || !form || this.busy) return;
    const patch = form.readPatch();
    if (!patch.title) {
      form.errorEl.setText("请输入任务标题");
      form.titleInput.focus();
      return;
    }
    this.busy = true;
    try {
      await this.service.updateTask(taskKey(task), patch);
      this.stats.saved += 1;
      this.advance();
    } catch (err) {
      form.errorEl.setText(errorMessage(err));
    } finally {
      this.busy = false;
    }
  }

  private async deferCurrent(): Promise<void> {
    const task = this.current();
    const form = this.formReader;
    if (!task || !form || this.busy) return;
    if (task.source_path) {
      form.errorEl.setText("笔记中的任务请在原笔记中调整，无法直接延后");
      return;
    }
    const patch = form.readPatch();
    this.busy = true;
    try {
      await this.service.updateTask(taskKey(task), patch);
      await this.service.deferTask(taskKey(task), patch.deadline || undefined);
      this.stats.saved += 1;
      this.advance();
    } catch (err) {
      form.errorEl.setText(errorMessage(err));
    } finally {
      this.busy = false;
    }
  }

  private confirmDelete(): void {
    const task = this.current();
    const form = this.formReader;
    if (!task || !form || this.busy) return;
    if (task.source_path) {
      form.errorEl.setText("笔记中的任务请在原笔记中删除");
      return;
    }
    new ConfirmModal(this.app, {
      title: "删除待办任务",
      message: `确定删除「${taskTitle(task)}」？`,
      confirmText: "删除",
      danger: true,
      onConfirm: async () => {
        try {
          await this.service.deleteTodoTask(taskKey(task));
          this.stats.deleted += 1;
          this.advance();
        } catch (err) {
          this.formReader?.errorEl.setText(errorMessage(err));
        }
      },
    }).open();
  }

  private skipCurrent(): void {
    const task = this.current();
    if (!task || this.busy) return;
    this.skipped.push(task);
    this.stats.skipped += 1;
    this.advance();
  }

  private advance(): void {
    this.index += 1;
    this.upgradeOpen = false;
    this.upgradeReader = null;
    this.formReader = null;
    this.renderCurrent();
  }

  private renderSummary(): void {
    this.formReader = null;
    this.upgradeReader = null;
    const el = this.contentEl;
    el.empty();
    const summary = el.createDiv({ cls: "jd-triage-summary" });
    summary.createDiv({
      cls: "jd-triage-summary-line",
      text: `整理完成：保存 ${this.stats.saved} · 跳过 ${this.stats.skipped} · 删除 ${this.stats.deleted}`,
    });
    if (this.skipped.length > 0) {
      summary.createDiv({ cls: "jd-triage-summary-hint", text: `还有 ${this.skipped.length} 条跳过的任务没整理` });
    }
    const actions = el.createDiv({ cls: "modal-button-container" });
    if (this.skipped.length > 0) {
      const again = actions.createEl("button", {
        cls: "jd-btn jd-triage-again",
        text: "再过一遍跳过的",
        attr: { type: "button" },
      });
      again.addEventListener("click", () => {
        this.queue = this.skipped.slice();
        this.skipped = [];
        this.index = 0;
        this.renderCurrent();
      });
    }
    const closeBtn = actions.createEl("button", { cls: "mod-cta", text: "关闭", attr: { type: "button" } });
    closeBtn.addEventListener("click", () => this.close());
    window.setTimeout(() => closeBtn.focus(), 0);
  }
}
