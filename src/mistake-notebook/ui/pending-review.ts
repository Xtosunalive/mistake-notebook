import { App, setIcon } from "obsidian";
import { AppModal } from "./modals";
import { answerGroup, renderAnswerCard } from "./answer-card";
import { hydrateRichImages } from "./rich-text";
import { actionButton } from "./components";
import { openPendingReviews } from "../domain/pending-review";
import { topics } from "../domain/knowledge";
import { t } from "../i18n";
import type { NotebookState } from "../types";
import { escapeHtml } from "../utils";

/** 主观题待评弹窗：一次显示一条待评作答，人工判对 / 判错或稍后再评。 */
export class PendingReviewModal extends AppModal {
  private skipped = new Set<string>();

  constructor(
    app: App,
    private readonly getState: () => NotebookState,
    private readonly grade: (attemptId: string, isCorrect: boolean) => Promise<void>,
    private readonly openHistory: (qid: string) => void,
  ) {
    super(app, { size: "md", className: "mn-pending-review" });
  }

  onOpen(): void {
    this.renderCurrent();
  }

  private renderCurrent(): void {
    // 每次都从最新状态取待评列表，不缓存快照，避免多窗口下评定到已失效的条目。
    const state = this.getState();
    const open = openPendingReviews(state);
    const item = open.find((i) => !this.skipped.has(i.attempt_id));
    if (!item) {
      this.close();
      return;
    }
    const question = state.questions.find((q) => q.qid === item.qid)!;
    const paperTitle = state.papers.find((p) => p.id === item.paper_id)!.title;
    const order = state.paper_links.find((l) => l.paper_id === item.paper_id && l.qid === item.qid)!.order;
    const current = open.filter((i) => this.skipped.has(i.attempt_id)).length + 1;
    const total = open.length;
    const topicName = topics(question.tags).join(t("、")) || t("未分类");
    const actionsHtml = `<div class="mn-session-actions">${actionButton({ label: t("稍后再评"), variant: "subtle", attrs: "data-pending-later" })}${actionButton({ label: t("答错"), variant: "subtle", className: "mn-wrong-button", attrs: "data-pending-wrong" })}${actionButton({ label: t("答对"), variant: "subtle", className: "mn-correct-button", attrs: "data-pending-correct" })}<div class="mn-inline-error" role="alert" hidden></div></div>`;
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(t("待评作答 {current} / {total}", { current, total }))}</h2>`,
      body: renderAnswerCard({
        // 固定按主观题渲染，保证题型后来被改过时原答仍以只读文本显示。
        question: { ...question, type: "subjective" },
        groupName: answerGroup(),
        value: item.student_answer,
        locked: true,
        reveal: true,
        header: {
          kind: "review",
          source: `${paperTitle} · ${t("第 {order} 题", { order })}`,
          annotationHtml: `<div class="mn-annotation"><div><span>${escapeHtml(t("知识点"))}</span> ${escapeHtml(topicName)}</div></div>`,
        },
        actionsHtml,
      }),
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
      const name = el.dataset.icon;
      if (name) setIcon(el, name);
    });
    hydrateRichImages(this.contentEl, this.app);

    const errorEl = this.contentEl.querySelector<HTMLElement>(".mn-inline-error");
    const laterButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-later]");
    const wrongButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-wrong]");
    const correctButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-correct]");
    const historyButton = this.contentEl.querySelector<HTMLButtonElement>("[data-session-history]");
    const buttons = [laterButton, wrongButton, correctButton, historyButton];
    const setBusy = (busy: boolean) => buttons.forEach((button) => { if (button) button.disabled = busy; });
    const showError = (message: string) => {
      if (!errorEl) return;
      errorEl.textContent = message;
      errorEl.hidden = false;
    };

    laterButton?.addEventListener("click", () => {
      this.skipped.add(item.attempt_id);
      this.renderCurrent();
    });

    const submit = async (isCorrect: boolean) => {
      setBusy(true);
      if (errorEl) errorEl.hidden = true;
      try {
        await this.grade(item.attempt_id, isCorrect);
      } catch (error) {
        setBusy(false);
        showError(error instanceof Error ? error.message : String(error));
        return;
      }
      // 评定成功后重新渲染，从最新状态取下一条，没有剩余则关闭。
      this.renderCurrent();
    };
    wrongButton?.addEventListener("click", () => void submit(false));
    correctButton?.addEventListener("click", () => void submit(true));

    this.contentEl.querySelector("[data-session-history]")?.addEventListener("click", () => {
      const qid = item.qid;
      this.close();
      this.openHistory(qid);
    });
  }
}

