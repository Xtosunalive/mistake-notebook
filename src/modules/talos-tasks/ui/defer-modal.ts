import { App, Modal, Notice } from "obsidian";
import { taskKey, taskTitle, todayString } from "../engine";
import { TalosTaskService } from "../service";
import { TalosTask } from "../types";

/** 延后 / 改天做：把任务移入 todo，并可选设置顺延日期 */
export class TalosDeferModal extends Modal {
  private service: TalosTaskService;
  private task: TalosTask;
  private onDone?: () => void;
  private submitting = false;

  constructor(app: App, service: TalosTaskService, task: TalosTask, onDone?: () => void) {
    super(app);
    this.service = service;
    this.task = task;
    this.onDone = onDone;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("延后任务");

    const info = contentEl.createDiv({ cls: "jd-talos-defer-task" });
    info.createSpan({ text: taskTitle(this.task) });

    const field = contentEl.createDiv({ cls: "jd-create-field" });
    field.createEl("label", { text: "顺延到（可选）" });
    const dateInput = field.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "date", "aria-label": "顺延日期" },
    });
    const existing = String(this.task.deadline ?? "").trim();
    if (existing && existing >= todayString()) dateInput.value = existing;

    const hint = contentEl.createDiv({ cls: "jd-talos-field-hint" });
    hint.setText("不填日期也可以；任务会以「已延后」状态移入待办区。");

    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    const confirmBtn = buttons.createEl("button", { cls: "mod-cta", text: "移到待办" });

    const submit = async () => {
      if (this.submitting) return;
      const deadline = dateInput.value.trim();
      this.submitting = true;
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        await this.service.deferTask(taskKey(this.task), deadline || undefined);
        new Notice(deadline ? `已延后到 ${deadline}：${taskTitle(this.task)}` : `已延后：${taskTitle(this.task)}`);
        this.close();
        this.onDone?.();
      } catch (err) {
        this.submitting = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        errorEl.setText(`延后失败：${errorMessage(err)}`);
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    confirmBtn.addEventListener("click", () => void submit());
    dateInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });
    window.setTimeout(() => dateInput.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}