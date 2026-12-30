import { Notice } from "obsidian";
import { choiceKey, choiceOptions } from "../domain/grading";
import { topics } from "../domain/knowledge";
import type { Attempt, Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton, collapsibleCard, iconButton, linkButton } from "./components";
import type { PageMetrics, PageState } from "./paging";

export interface AnswerActions {
  collapsed: Set<string>;
  answer: (question: Question, paperId: string, answer: string) => Promise<Attempt>;
  history: (qid: string) => void;
  learn: (question: Question, attempt: Attempt, tag: string) => void;
  render: () => void;
}

interface Draft {
  value: string;
  saving?: boolean;
  attempt?: Attempt;
}

export function answerField(question: Question, draft: Draft): string {
  const qid = escapeHtml(question.qid);
  const disabled = draft.saving || draft.attempt ? " disabled" : "";
  if (question.type !== "single_choice") {
    const placeholder = question.type === "spelling" ? "输入英文拼写" : "填入缺少的词";
    return `<input class="mn-text-answer" data-lib-answer="${qid}" type="text" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(draft.value)}" autocomplete="off" autocapitalize="off"${disabled}>`;
  }
  const correct = choiceKey(question.options, question.answer);
  return `<div class="mn-options">${choiceOptions(question.options).map(({ key, text }) => {
    const selected = draft.value === key;
    const mark = !draft.attempt ? "" : key === correct ? "正确答案" : selected ? "你选的" : "";
    const style = draft.attempt ? key === correct ? "is-correct" : selected ? "is-wrong" : "is-dimmed" : selected ? "is-selected" : "";
    return `<label class="mn-option ${style}"><input type="radio" name="mn-lib-${qid}" data-lib-answer="${qid}" value="${escapeHtml(key)}"${selected ? " checked" : ""}${disabled}>
      <span class="mn-option-letter">${escapeHtml(key)}</span><span class="mn-option-copy">${escapeHtml(text)}</span>${mark ? `<span class="mn-option-mark">${mark}</span>` : ""}</label>`;
  }).join("")}</div>`;
}

export function feedback(question: Question, attempt: Attempt | null, revealed = false): string {
  const tags = topics(question.tags).map(tag => linkButton({ label: escapeHtml(tag), attrs: `data-lib-learn="${escapeHtml(tag)}"` })).join("");
  const correct = question.type === "single_choice" ? choiceOptions(question.options).find(option => option.key === choiceKey(question.options, question.answer)) : undefined;
  const verdict = revealed ? "" : `<div class="mn-feedback-verdict"><strong>${attempt!.is_correct ? "答对了" : "答错了"}</strong>${tags}</div>`;
  return `<div class="mn-session-feedback" role="status">
    ${verdict}
    <div>正确答案 <strong>${escapeHtml(correct ? `${correct.key}. ${correct.text}` : question.answer)}</strong></div>
    ${question.explain ? `<div class="mn-feedback-explanation"><p>${escapeHtml(question.explain)}</p></div>` : ""}
    ${attempt ? `<div class="mn-feedback-schedule">${attempt.due_after ? `下次复习：${escapeHtml(attempt.due_after)}` : "已记录作答"}</div>` : ""}
  </div>`;
}

export class LibraryAnswers {
  private drafts = new Map<string, Draft>();
  private revealed = new Set<string>();

  submitted(qid: string): boolean {
    return Boolean(this.drafts.get(qid)?.attempt);
  }

  reset(): void {
    for (const [qid, draft] of this.drafts) {
      if (!draft.saving) {
        this.drafts.delete(qid);
        this.revealed.delete(qid);
      }
    }
  }

  metrics(rows: Question[], page: PageState, collapsed: Set<string>): PageMetrics {
    const start = page.page * page.size;
    const count = rows.slice(start, start + (page.size || 5)).filter(question => collapsed.has(`solve-${question.qid}`) || this.revealed.has(question.qid)).length;
    return { row: 280, rowNarrow: 420, reserve: 108 - count * 220 };
  }

  card(question: Question, number: string, context: string, collapsed: Set<string>): string {
    const id = `solve-${question.qid}`;
    const qid = escapeHtml(question.qid);
    const draft: Draft = this.drafts.get(question.qid) ?? { value: "" };
    const revealed = this.revealed.has(question.qid);
    const submit = actionButton({ label: draft.saving ? "提交中…" : "提交答案", variant: "primary",
      attrs: `data-lib-submit="${qid}"${draft.value.trim() && !draft.saving ? "" : " disabled"}` });
    const reveal = !draft.attempt && question.explain
      ? actionButton({ label: "解析", variant: "subtle", attrs: `data-lib-reveal="${qid}"` })
      : "";
    return collapsibleCard({ id, collapsed: collapsed.has(id), className: "mn-library-answer-card",
      title: escapeHtml(number), subtitle: context, titleAttr: context,
      actions: iconButton({ icon: "history", label: "作答记录", attrs: `data-history="${qid}"` }),
      body: `<div class="mn-stack" data-lib-answer-row="${qid}"><p class="mn-stem-text">${escapeHtml(question.stem)}</p>
        ${answerField(question, draft)}${draft.attempt || revealed ? feedback(question, draft.attempt ?? null, revealed) : ""}
        <div class="mn-session-actions">${reveal}${submit}</div></div>`,
    });
  }

  bind(root: HTMLElement, questions: Question[], paperFor: (qid: string) => string, actions: AnswerActions): void {
    root.oninput = event => {
      const input = event.target as HTMLInputElement;
      const qid = input.dataset.libAnswer;
      const card = input.closest<HTMLElement>("[data-lib-answer-row]");
      if (!qid || !card || input.disabled || (input.type === "radio" && !input.checked)) return;
      this.drafts.set(qid, { value: input.value });
      card.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach(option => {
        option.closest(".mn-option")?.classList.toggle("is-selected", option.checked);
      });
      card.querySelector<HTMLButtonElement>("[data-lib-submit]").disabled = !input.value.trim();
    };
    root.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || !(event.target as Element).matches("[data-lib-answer]")) return;
      event.preventDefault();
      (event.target as Element).closest("[data-lib-answer-row]")?.querySelector<HTMLButtonElement>("[data-lib-submit]")?.click();
    };
    root.onclick = async event => {
      const button = (event.target as Element).closest<HTMLButtonElement>("button");
      if (!button) return;
      if (button.dataset.history) return actions.history(button.dataset.history);
      const card = button.closest<HTMLElement>("[data-lib-answer-row]");
      const question = questions.find(item => item.qid === card?.dataset.libAnswerRow);
      if (!question) return;
      const draft = this.drafts.get(question.qid);
      if (button.dataset.libLearn && draft?.attempt) return actions.learn(question, draft.attempt, button.dataset.libLearn);
      if (button.dataset.libReveal && !draft?.attempt) {
        this.revealed.add(question.qid);
        return actions.render();
      }
      if (!button.dataset.libSubmit || !draft?.value.trim() || draft.saving || draft.attempt) return;
      draft.saving = true;
      button.disabled = true;
      card.querySelectorAll<HTMLInputElement>("input").forEach(input => input.disabled = true);
      try {
        draft.attempt = await actions.answer(question, paperFor(question.qid), draft.value.trim());
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
      } finally {
        draft.saving = false;
        actions.render();
      }
    };
  }
}
