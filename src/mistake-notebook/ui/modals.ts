import { App, FuzzySuggestModal, Modal, TFile, setIcon } from "obsidian";
import { choiceKey, choiceOptions } from "../domain/grading";
import { topics } from "../domain/knowledge";
import { attemptsForQuestion } from "../domain/review";
import { liveStatus } from "../domain/scheduler";
import { MESSAGES, getLocale, t, type MessageKey } from "../i18n";
import type { NotebookState, Question } from "../types";
import { escapeHtml, formatTime, questionDisplayTitle, todayString } from "../utils";
import { displayAnswer } from "../adapters/markdown";
import { TABLE_LABELS, actionButton, dataTable, resultStatus, statusPill } from "./components";
import { hydrateRichImages, renderRichText } from "./rich-text";
import { getCurrentThemePreset } from "../settings";

function tx(text: string): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, text) ? t(text as MessageKey) : text;
}

export type AppModalSize = "sm" | "md" | "lg";

export interface AppModalOptions {
  size?: AppModalSize;
  className?: string;
}

export interface AppModalFrame {
  header: string;
  body: string;
  footer?: string;
}

/**
 * 共享弹窗壳：固定宽度档位 + 固定顶栏 / 独立滚动正文 / 可选固定底栏。
 * 业务弹窗只负责传内容与动作，不再自己拼 `.modal-content` 骨架。
 */
export class AppModal extends Modal {
  private readonly frameSize: AppModalSize;
  private readonly frameClasses: string;

  constructor(app: App, options: AppModalOptions = {}) {
    super(app);
    this.frameSize = options.size || "md";
    this.frameClasses = options.className || "";
  }

  protected setFrame(frame: AppModalFrame): void {
    this.contentEl.empty();
    this.contentEl.addClass("mn-modal", "mn-app-modal", `mn-app-modal--${this.frameSize}`);
    // 弹窗与主视图共用同一外观主题预设，accent 隔离区保持一致。
    this.contentEl.dataset.theme = getCurrentThemePreset();
    this.frameClasses
      .split(/\s+/)
      .filter(Boolean)
      .forEach((className) => this.contentEl.addClass(className));
    (this.contentEl as HTMLElement & { mnModal?: Modal }).mnModal = this;
    this.contentEl.innerHTML = `
      <header class="mn-app-modal-head">${frame.header}</header>
      <div class="mn-app-modal-body">${frame.body}</div>
      ${frame.footer ? `<footer class="mn-app-modal-foot">${frame.footer}</footer>` : ""}
    `;
  }

  onOpen(): void {
    // 由具体业务弹窗调用 setFrame 渲染。
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface QuestionDetailProps {
  questionId: string;
  /** 从哪张卷子点进来；保留给后续隐藏/高亮“打开卷子”入口。 */
  currentPaperId?: string;
  defaultExpandAnswer?: boolean;
  onOpenPaper?: (paperId: string, questionId: string) => void;
  onOpenOriginal?: (paperId: string, questionId: string) => void;
  onEdit?: (questionId: string) => void;
  onLearn?: (tag: string) => void;
  onStartPractice?: (questionId: string) => void;
  onToggleArchive?: (questionId: string, archived: boolean) => void;
}

function questionTypeLabel(question: Question): string {
  if (question.type === "single_choice") return t("单选");
  if (question.type === "fill_blank") return t("填空");
  if (question.type === "subjective") return t("主观题");
  return t("拼写");
}

function renderDetailTags(tags: string[]): string {
  if (!tags.length) return "";
  return `<div class="mn-detail-tags">${tags.map((tag) => {
    if (!topics([tag]).length) return `<span class="mn-tag-prefix">${escapeHtml(tag)}</span>`;
    const parts = tag.split("/").map((part) => part.trim()).filter(Boolean);
    const leaf = parts.length ? parts[parts.length - 1] : tag;
    const prefix = parts.slice(0, -1).join(" / ");
    return `<button type="button" class="mn-detail-tag" data-detail-topic="${escapeHtml(tag)}">${prefix ? `<span class="mn-tag-prefix">${escapeHtml(prefix)} / </span>` : ""}<span class="mn-tag-leaf">${escapeHtml(leaf)}</span></button>`;
  }).join("")}</div>`;
}

function renderOptions(question: Question): string {
  if (!question.options.length) return "";
  const correctKey = choiceKey(question.options, question.answer);
  const options = choiceOptions(question.options);
  return `<ul class="mn-detail-options">${options.map((option) => {
    const isAnswer = correctKey ? option.key === correctKey : option.text.trim() === question.answer.trim();
    return `<li class="mn-detail-option${isAnswer ? " is-answer" : ""}"><span class="mn-option-key">${escapeHtml(option.key)}</span><span class="mn-option-text">${escapeHtml(option.text)}</span>${isAnswer ? `<span class="mn-option-mark">${escapeHtml(t("正确答案"))}</span>` : ""}</li>`;
  }).join("")}</ul>`;
}

function answerOneline(question: Question): string {
  const key = choiceKey(question.options, question.answer);
  if (!key) return "";
  const option = choiceOptions(question.options).find((item) => item.key === key);
  return option ? option.text : "";
}

export class QuestionDetailModal extends AppModal {
  constructor(
    app: App,
    private state: NotebookState,
    private props: QuestionDetailProps,
  ) {
    super(app, { size: "md", className: "mn-question-detail" });
  }

  onOpen(): void {
    const question = this.state.questions.find((item) => item.qid === this.props.questionId);
    if (!question) return;
    const links = this.state.paper_links.filter((link) => link.qid === this.props.questionId).sort((left, right) => left.order - right.order);
    const attempts = attemptsForQuestion(this.state.attempts, this.props.questionId);
    const correctCount = attempts.filter((attempt) => attempt.is_correct).length;
    const card = this.state.cards.find(item => item.qid === question.qid);
    const lastAttempt = attempts[attempts.length - 1];
    const answerText = answerOneline(question);
    const practiceAttrs = links.length ? "data-detail-practice" : "data-detail-practice disabled";
    const archived = card?.status === "archived";
    const countUnit = t("次");
    this.setFrame({
      header: getLocale() === "zh"
        ? `<h2 class="mn-app-modal-title">详情</h2>`
        : `<h2 class="mn-app-modal-title">${escapeHtml(t("详情"))}</h2>`,
      footer: this.props.onStartPractice || this.props.onToggleArchive
        ? `<div class="mn-modal-actions">
            ${links.length ? "" : `<span class="mn-detail-hint">${escapeHtml(t("该题未关联卷子"))}</span>`}
            ${this.props.onToggleArchive && card ? actionButton({
              label: archived ? "恢复复习卡" : "归档复习卡",
              variant: "subtle",
              attrs: archived ? 'data-detail-restore' : 'data-detail-archive',
            }) : ""}
            ${this.props.onStartPractice ? actionButton({ label: "练这题", variant: "primary", attrs: practiceAttrs }) : ""}
          </div>`
        : "",
      body: `
        <div class="mn-detail-meta">
          <span class="mn-tag mn-detail-type">${escapeHtml(questionTypeLabel(question))}</span>
          ${card ? statusPill(liveStatus(card, todayString())) : ""}
          ${renderDetailTags(question.tags)}
          ${this.props.onEdit ? actionButton({ label: "编辑知识点", attrs: "data-edit-topic", size: "sm" }) : ""}
        </div>
        ${attempts.length
          ? `<div class="mn-detail-stats">
              <span>${escapeHtml(t("累计作答"))} <strong>${attempts.length}</strong>${countUnit ? ` ${escapeHtml(countUnit)}` : ""}</span>
              <span>${escapeHtml(t("答对"))} <strong>${correctCount}</strong></span>
              <span>${escapeHtml(t("答错"))} <strong>${attempts.length - correctCount}</strong></span>
              ${lastAttempt ? `<span>${escapeHtml(t("最近一次"))} <strong>${escapeHtml(formatTime(lastAttempt.timestamp))}</strong></span>` : ""}
            </div>`
          : `<div class="mn-detail-stats"><span>${escapeHtml(t("暂无作答记录"))}</span></div>`}
        <section class="mn-detail-section mn-detail-question">
          <p class="mn-detail-stem">${renderRichText(question.stem)}</p>
          ${renderOptions(question)}
        </section>
        <section class="mn-detail-section mn-detail-answer">
          <div class="mn-detail-section-heading">${escapeHtml(t("答案与解析"))}</div>
          <div class="mn-detail-answer-line">
            <strong class="mn-detail-answer-key">${escapeHtml(displayAnswer(question.answer))}</strong>
            ${answerText ? `<span class="mn-detail-answer-text">${escapeHtml(answerText)}</span>` : ""}
          </div>
          ${question.explain ? `<p class="mn-detail-explain">${renderRichText(question.explain)}</p>` : ""}
        </section>
        <section class="mn-detail-section mn-detail-related">
          <div class="mn-detail-section-heading">${escapeHtml(t("关联卷子"))} <span class="mn-detail-count">${links.length}</span></div>
          ${links.length
            ? `<div class="mn-detail-paper-list">${links.map((link) => {
              const paper = this.state.papers.find((item) => item.id === link.paper_id);
              const paperId = escapeHtml(link.paper_id);
              return `<div class="mn-detail-paper">
                <span class="mn-detail-paper-info"><strong>${escapeHtml(paper?.title || t("未知卷子"))}</strong><small>${escapeHtml(t("第 {order} 题", { order: link.order }))}</small></span>
                <div class="mn-button-row">
                  ${actionButton({ label: "题库查看原卷", size: "sm", attrs: `data-detail-jump="${paperId}"` })}
                  ${actionButton({ label: "打开原卷文件", size: "sm", attrs: `data-detail-original="${paperId}"` })}
                </div>
              </div>`;
            }).join("")}</div>`
            : `<div class="mn-side-empty">${escapeHtml(t("暂无关联卷子"))}</div>`}
        </section>
      `,
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => {
      if (element.dataset.icon) setIcon(element, element.dataset.icon);
    });
    hydrateRichImages(this.contentEl, this.app);
    this.contentEl.querySelectorAll<HTMLElement>("[data-detail-jump]").forEach((button) => {
      button.addEventListener("click", () => {
        const paperId = button.dataset.detailJump || "";
        this.close();
        this.props.onOpenPaper?.(paperId, this.props.questionId);
      });
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-detail-original]").forEach((button) => {
      button.addEventListener("click", () => {
        this.close();
        this.props.onOpenOriginal?.(button.dataset.detailOriginal || "", this.props.questionId);
      });
    });
    this.contentEl.querySelector("[data-edit-topic]")?.addEventListener("click", () => {
      this.close();
      this.props.onEdit?.(question.qid);
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-detail-topic]").forEach((button) => {
      button.addEventListener("click", () => {
        this.close();
        this.props.onLearn?.(button.dataset.detailTopic || "");
      });
    });
    const practiceButton = this.contentEl.querySelector<HTMLButtonElement>("[data-detail-practice]");
    if (practiceButton && links.length && this.props.onStartPractice) {
      practiceButton.addEventListener("click", () => {
        const onStart = this.props.onStartPractice;
        this.close();
        onStart?.(this.props.questionId);
      });
    }
    this.contentEl.querySelector("[data-detail-archive]")?.addEventListener("click", () => {
      this.close();
      this.props.onToggleArchive?.(this.props.questionId, true);
    });
    this.contentEl.querySelector("[data-detail-restore]")?.addEventListener("click", () => {
      this.close();
      this.props.onToggleArchive?.(this.props.questionId, false);
    });
  }
}

export class QuestionHistoryModal extends AppModal {
  constructor(
    app: App,
    private state: NotebookState,
    private qid: string,
    private onJump: (paperId: string, qid: string) => void,
    private editCause: (id: string) => void,
  ) {
    super(app, { size: "lg", className: "mn-question-history" });
  }

  onOpen(): void {
    const question = this.state.questions.find((item) => item.qid === this.qid);
    const card = this.state.cards.find((item) => item.qid === this.qid);
    if (!question) return;
    const attempts = attemptsForQuestion(this.state.attempts, this.qid);
    const links = this.state.paper_links.filter((link) => link.qid === this.qid);
    this.setFrame({
      header: `<div class="mn-app-modal-title-row"><h2 class="mn-app-modal-title">${escapeHtml(questionDisplayTitle(question.stem))}</h2>${card ? statusPill(liveStatus(card, todayString())) : ""}</div>`,
      body: `
        <div class="mn-modal-links">${links.map((link) => {
          const paper = this.state.papers.find((item) => item.id === link.paper_id);
          return actionButton({
            label: escapeHtml(t("{title} 第 {order} 题", { title: paper?.title || t("错题本"), order: link.order })),
            variant: "subtle",
            attrs: `data-modal-jump="${escapeHtml(link.paper_id)}" title="${escapeHtml(t("在题库中查看第 {order} 题", { order: link.order }))}"`,
          });
        }).join("")}</div>
        ${dataTable({
          columns: [
            { key: "order", label: TABLE_LABELS.order, width: "44px", mono: true, align: "right" },
            { key: "time", label: TABLE_LABELS.time, width: "150px" },
            { key: "scene", label: TABLE_LABELS.scene, width: "116px" },
            { key: "responded", label: TABLE_LABELS.responded, mono: true },
            { key: "result", label: TABLE_LABELS.result, width: "92px" },
            { key: "causes", label: TABLE_LABELS.causes, width: "130px" },
            { key: "due", label: TABLE_LABELS.due, width: "108px", mono: true, nowrap: true },
          ],
          rows: attempts.map((attempt, index) => ({
            order: String(index + 1),
            time: escapeHtml(formatTime(attempt.timestamp)),
            scene: `${escapeHtml(attempt.practice_id ? t("重练卷") : attempt.scene === "first_attempt" ? t("导入") : t("练习"))} / ${escapeHtml(attempt.judge_mode === "manual_mark" ? t("手动") : t("自动"))}`,
            responded: attempt.judge_mode === "manual_mark" && /^\[独立勾[对错]\]$/.test(attempt.student_answer) ? escapeHtml(t("未记录"))
              : escapeHtml(attempt.student_answer || "—"),
            result: resultStatus(attempt.is_correct),
            causes: attempt.is_correct || !attempt.attempt_id ? "—" : actionButton({
              label: escapeHtml(this.state.knowledge.causes[attempt.attempt_id]?.join(t("、")) || t("标注错因")),
              size: "sm", attrs: `data-edit-cause="${escapeHtml(attempt.attempt_id)}"`,
            }),
            due: escapeHtml(attempt.due_after || "—"),
          })),
          empty: "暂无作答记录",
        })}
        ${attempts.map((attempt, index) => attempt.basis ? `
        <div class="mn-annotation mn-history-basis"><div><span>${escapeHtml(t("第 {order} 次作答时的原题", { order: index + 1 }))}</span> ${renderRichText(attempt.basis.stem)}</div><div><span>${escapeHtml(t("参考答案"))}</span> ${escapeHtml(attempt.basis.answer)}</div><div><span>${escapeHtml(t("当时知识点"))}</span> ${escapeHtml(topics(attempt.basis.tags).join(t("、")) || t("未分类"))}</div></div>` : "").join("")}
      `,
    });
    hydrateRichImages(this.contentEl, this.app);
    this.contentEl.querySelectorAll<HTMLElement>("[data-edit-cause]").forEach(button => {
      button.onclick = () => {
        this.close();
        this.editCause(button.dataset.editCause);
      };
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-modal-jump]").forEach((button) => {
      button.addEventListener("click", () => {
        this.close();
        this.onJump(button.dataset.modalJump || "", this.qid);
      });
    });
  }
}

export class ConfirmActionModal extends AppModal {
  private busy = false;

  constructor(
    app: App,
    private title: string,
    private detail: string,
    private confirmLabel: string,
    private onConfirm: () => void | Promise<void>,
    private destructive = false,
    private content: { size?: AppModalSize; extraHtml?: string } = {},
  ) {
    super(app, { size: content.size ?? "sm", className: "mn-confirm-modal" });
  }

  onOpen(): void {
    const confirmText = escapeHtml(tx(this.confirmLabel));
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(tx(this.title))}</h2>`,
      body: `<p class="mn-confirm-detail">${escapeHtml(tx(this.detail))}</p>${this.content.extraHtml ?? ""}<p class="mn-confirm-status" data-confirm-status role="status" aria-live="polite" hidden></p>`,
      footer: `<div class="mn-modal-actions">${actionButton({ label: "取消", variant: "subtle", attrs: "data-cancel" })}${actionButton({ label: confirmText, variant: this.destructive ? "danger" : "primary", attrs: "data-confirm" })}</div>`,
    });
    this.contentEl.querySelector("[data-cancel]")?.addEventListener("click", () => this.close());
    this.contentEl.querySelector("[data-confirm]")?.addEventListener("click", () => {
      void this.execute();
    });
  }

  close(): void {
    if (this.busy) return;
    super.close();
  }

  private async execute(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const status = this.contentEl.querySelector<HTMLElement>("[data-confirm-status]");
    const cancelButton = this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]");
    const confirmButton = this.contentEl.querySelector<HTMLButtonElement>("[data-confirm]");
    const confirmText = confirmButton?.querySelector<HTMLElement>("span:last-child");
    const failed = (error: unknown) => {
      this.busy = false;
      this.contentEl.setAttribute("aria-busy", "false");
      cancelButton?.removeAttribute("disabled");
      confirmButton?.removeAttribute("disabled");
      if (confirmText) confirmText.textContent = tx(this.confirmLabel);
      if (status) {
        status.classList.add("is-error");
        status.textContent = t("执行失败：{error}，可直接重试或取消。", { error: error instanceof Error ? error.message : String(error) });
        status.hidden = false;
      }
    };
    this.contentEl.setAttribute("aria-busy", "true");
    cancelButton?.setAttribute("disabled", "");
    confirmButton?.setAttribute("disabled", "");
    if (confirmText) confirmText.textContent = t("正在执行…");
    if (status) {
      status.classList.remove("is-error");
      status.textContent = t("正在执行，请勿关闭弹窗。");
      status.hidden = false;
    }
    try {
      await this.onConfirm();
      this.busy = false;
      super.close();
    } catch (error) {
      failed(error);
    }
  }
}

export class PaperPicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private choose: (file: TFile) => void) {
    super(app);
    this.setPlaceholder(t("搜索原卷文件名或路径"));
  }

  getItems(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }

  getItemText(file: TFile): string {
    return file.path;
  }

  onChooseItem(file: TFile): void {
    this.choose(file);
  }
}
