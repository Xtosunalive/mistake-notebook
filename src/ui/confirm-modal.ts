import { App, Modal } from "obsidian";

export interface ConfirmModalOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

/** 通用二次确认弹窗（删除等不可直接撤销的操作） */
export class ConfirmModal extends Modal {
  private opts: ConfirmModalOptions;
  private busy = false;

  constructor(app: App, opts: ConfirmModalOptions) {
    super(app);
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText(this.opts.title);

    const message = contentEl.createDiv({ cls: "jd-confirm-message", text: this.opts.message });
    message.setAttribute("aria-live", "polite");

    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: this.opts.cancelText ?? "取消" });
    const confirmBtn = buttons.createEl("button", {
      cls: this.opts.danger ? "mod-warning" : "mod-cta",
      text: this.opts.confirmText ?? "确认",
    });

    const submit = async () => {
      if (this.busy) return;
      this.busy = true;
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        await this.opts.onConfirm();
        this.close();
      } catch (err) {
        this.busy = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        errorEl.setText(err instanceof Error ? err.message : String(err));
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    confirmBtn.addEventListener("click", () => void submit());
    window.setTimeout(() => cancelBtn.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}