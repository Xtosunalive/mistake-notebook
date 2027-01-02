import { App, setIcon } from "obsidian";
import { AppModal } from "./modals";
import { answerGroup, renderAnswerCard } from "./answer-card";
import { hydrateRichImages, renderRichText } from "./rich-text";
import { actionButton } from "./components";
import { choiceOptions } from "../domain/grading";
import { gradingVersion, openPendingReviews } from "../domain/pending-review";
import { topics } from "../domain/knowledge";
import { t } from "../i18n";
import type { NotebookState } from "../types";
import { escapeHtml, typeLabel } from "../utils";

/** 主观题待评弹窗：一次显示一条待评作答，人工判对 / 判错或稍后再评。 */
export class PendingReviewModal extends AppModal {
  private skipped = new Set<string>();

  constructor(
    app: App,
    private readonly getState: () => NotebookState,
    private readonly grade: (attemptId: string, isCorrect: boolean, seenVersion: string) => Promise<void>,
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
    const paperOrder = state.paper_links.find((l) => l.paper_id === item.paper_id && l.qid === item.qid)!.order;
    const basis = item.basis;
    const current = open.filter((i) => this.skipped.has(i.attempt_id)).length + 1;
    const total = open.length;
    const header = `<h2 class="mn-app-modal-title">${escapeHtml(t("待评作答 {current} / {total}", { current, total }))}</h2>`;
    const source = `${paperTitle} · ${t("第 {order} 题", { order: basis ? basis.order : paperOrder })}`;

    if (!basis) {
      // 原题依据缺失时无法展示原题，只提供稍后再评入口。
      const body = `<div class="mn-stack">
        <div class="mn-import-notice mn-import-notice-warning">${escapeHtml(t("原题依据缺失"))}<br>${escapeHtml(t("撤销该批导入后可重新导入。"))}</div>
        <div>${escapeHtml(source)}</div>
        <div>${escapeHtml(item.student_answer)}</div>
        <div class="mn-session-actions">${actionButton({ label: t("稍后再评"), variant: "subtle", attrs: "data-pending-later" })}</div>
      </div>`;
      this.setFrame({ header, body });
      this.bindCommonIcons();
      this.contentEl.querySelector("[data-pending-later]")?.addEventListener("click", () => {
        this.skipped.add(item.attempt_id);
        this.renderCurrent();
      });
      return;
    }

    const seenVersion = gradingVersion(question);
    const topicName = topics(basis.tags).join(t("、")) || t("未分类");
    let annotationHtml = `<div class="mn-annotation"><div><span>${escapeHtml(t("知识点"))}</span> ${escapeHtml(topicName)}</div></div>`;
    const currentTopics = topics(question.tags).join(t("、")) || t("未分类");
    if (currentTopics !== topicName) {
      annotationHtml += `<div class="mn-annotation"><div><span>${escapeHtml(t("现知识点"))}</span> ${escapeHtml(currentTopics)}</div></div>`;
    }
    if ((question.explain || "") !== (basis.explain || "")) {
      annotationHtml += `<div class="mn-annotation"><div><span>${escapeHtml(t("现解析"))}</span> ${renderRichText(question.explain)}</div></div>`;
    }

    const changed = gradingVersion(basis) !== gradingVersion(question);
    let changedHtml = "";
    if (changed) {
      const options = question.options?.length
        ? `<div class="mn-annotation"><div><span>${escapeHtml(t("选项"))}</span> ${choiceOptions(question.options).map((o) => `${o.key}. ${escapeHtml(o.text)}`).join("<br>")}</div></div>`
        : "";
      changedHtml = `<div class="mn-stack">
        <div class="mn-import-notice mn-import-notice-warning">${escapeHtml(t("题目导入后已修改，现题如下。本次评定只补历史记录，不调整复习计划。"))}</div>
        <div class="mn-annotation"><div><span>${escapeHtml(t("现题型"))}</span> ${escapeHtml(typeLabel(question.type))}</div></div>
        <div class="mn-annotation"><div><span>${escapeHtml(t("现题干"))}</span> ${renderRichText(question.stem)}</div></div>
        ${options}
        <div class="mn-annotation"><div><span>${escapeHtml(t("现参考答案"))}</span> ${escapeHtml(question.answer)}</div></div>
        <label class="mn-confirm-option"><input type="checkbox" data-pending-verified><span>${escapeHtml(t("已按原题核对"))}</span></label>
      </div>`;
    }

    const actionsHtml = `${changedHtml}<div class="mn-session-actions">${actionButton({ label: t("稍后再评"), variant: "subtle", attrs: "data-pending-later" })}${actionButton({ label: t("答错"), variant: "subtle", className: "mn-wrong-button", attrs: "data-pending-wrong" })}${actionButton({ label: t("答对"), variant: "subtle", className: "mn-correct-button", attrs: "data-pending-correct" })}<div class="mn-inline-error" role="alert" hidden></div></div>`;
    this.setFrame({
      header,
      body: renderAnswerCard({
        // 卡片按导入时的原题渲染，题型固定为客观题可读形式，保证作答以只读文本显示。
        question: {
          ...question,
          stem: basis.stem,
          options: basis.options,
          answer: basis.answer,
          explain: basis.explain,
          tags: basis.tags,
          type: "subjective",
        },
        groupName: answerGroup(),
        value: item.student_answer,
        locked: true,
        reveal: true,
        header: {
          kind: "review",
          source,
          annotationHtml,
        },
        actionsHtml,
      }),
    });
    this.bindCommonIcons();
    hydrateRichImages(this.contentEl, this.app);

    const errorEl = this.contentEl.querySelector<HTMLElement>(".mn-inline-error");
    const laterButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-later]");
    const wrongButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-wrong]");
    const correctButton = this.contentEl.querySelector<HTMLButtonElement>("[data-pending-correct]");
    const verifiedCheckbox = this.contentEl.querySelector<HTMLInputElement>("[data-pending-verified]");
    let busy = false;

    // 题目被改过时，需勾选"已按原题核对"才能评定；勾选状态在忙 / 闲切换后仍然生效。
    const syncEnabled = () => {
      const checked = verifiedCheckbox ? verifiedCheckbox.checked : true;
      if (wrongButton) wrongButton.disabled = busy || !checked;
      if (correctButton) correctButton.disabled = busy || !checked;
      if (laterButton) laterButton.disabled = busy;
    };
    if (verifiedCheckbox) {
      verifiedCheckbox.addEventListener("change", syncEnabled);
    }
    syncEnabled();

    laterButton?.addEventListener("click", () => {
      this.skipped.add(item.attempt_id);
      this.renderCurrent();
    });

    const submit = async (isCorrect: boolean) => {
      busy = true;
      syncEnabled();
      if (errorEl) errorEl.hidden = true;
      try {
        await this.grade(item.attempt_id, isCorrect, seenVersion);
      } catch (error) {
        // 失败后从最新状态重新渲染并展示错误，避免在过期视图上重复提交。
        busy = false;
        const message = error instanceof Error ? error.message : String(error);
        this.renderCurrent();
        const freshError = this.contentEl.querySelector<HTMLElement>(".mn-inline-error");
        if (freshError) {
          freshError.textContent = message;
          freshError.hidden = false;
        }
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

  private bindCommonIcons(): void {
    this.contentEl.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
      const name = el.dataset.icon;
      if (name) setIcon(el, name);
    });
  }
}
