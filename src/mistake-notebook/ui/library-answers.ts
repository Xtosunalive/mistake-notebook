import { type App, Notice } from "obsidian";
import { t } from "../i18n";
import { ConfirmActionModal } from "./modals";
import { answerGroup, bindAnswerCard, renderAnswerCard } from "./answer-card";
import { topics } from "../domain/knowledge";
import type { Attempt, Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton, linkButton } from "./components";
import type { PageMetrics, PageState } from "./paging";

export interface AnswerActions {
  collapsed: Set<string>;
  answer: (question: Question, paperId: string, answer: string) => Promise<Attempt>;
  judge?: (question: Question, paperId: string, correct: boolean, answer: string) => Promise<Attempt>;
  history: (qid: string) => void;
  learn: (question: Question, attempt: Attempt, tag: string) => void;
  render: () => void;
}

interface Draft {
  value: string;
  saving?: boolean;
  attempt?: Attempt;
}

function tagsHtml(question: Question): string {
  return topics(question.tags).map(tag => linkButton({
    label: escapeHtml(tag), attrs: `data-lib-learn="${escapeHtml(tag)}"`,
  })).join("");
}

export class LibraryAnswers {
  private readonly group = answerGroup();
  private drafts = new Map<string, Draft>();
  private revealed = new Set<string>();

  submitted(qid: string): boolean {
    return Boolean(this.drafts.get(qid)?.attempt);
  }

  beforeLeave(app: App, proceed: () => void): void {
    const pending = [...this.drafts.values()].filter(draft => !draft.attempt && draft.value.trim());
    if (pending.some(draft => draft.saving)) {
      new Notice(t("正在提交答案，请稍后再试。"));
      return;
    }
    if (!pending.length) return proceed();
    new ConfirmActionModal(app, "离开错题作答？",
      t("有 {count} 题尚未提交。离开会清除这些输入。", { count: pending.length }), "放弃输入并离开", proceed, true).open();
  }

  reset(): void {
    this.revealed.clear();
    for (const [qid, draft] of this.drafts) {
      if (!draft.saving) this.drafts.delete(qid);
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
    const attempt = draft.attempt;
    const subjective = question.type === "subjective";
    const submit = subjective
      ? (!attempt
          ? `${actionButton({ label: "答对了", variant: "subtle", className: "mn-correct-button", attrs: `data-lib-judge="true" data-lib-qid="${qid}"${draft.saving ? " disabled" : ""}` })}${actionButton({ label: "答错了", variant: "subtle", className: "mn-wrong-button", attrs: `data-lib-judge="false" data-lib-qid="${qid}"${draft.saving ? " disabled" : ""}` })}`
          : "")
      : actionButton({ label: draft.saving ? "提交中…" : "提交答案", variant: "primary",
          attrs: `data-lib-submit="${qid}"${draft.value.trim() && !draft.saving && !attempt ? "" : " disabled"}` });
    const reveal = !draft.attempt
      ? subjective
        ? actionButton({ label: "查看参考答案", variant: "subtle", attrs: `data-lib-reveal="${qid}"` })
        : question.explain
          ? actionButton({ label: "解析", variant: "subtle", attrs: `data-lib-reveal="${qid}"` })
          : ""
      : "";
    const result = attempt ? {
      answer: attempt.student_answer,
      correct: attempt.is_correct,
      tagsHtml: tagsHtml(question),
      schedule: attempt.due_after ? t("下次复习：{date}", { date: attempt.due_after }) : t("已记录作答"),
    } : undefined;
    return renderAnswerCard({
      question,
      groupName: this.group,
      value: draft.value,
      locked: draft.saving,
      result,
      reveal: this.revealed.has(question.qid),
      actionsHtml: `<div class="mn-session-actions">${reveal}${submit}</div>`,
      header: { kind: "library", id, collapsed: collapsed.has(id), number, context },
    });
  }

  bind(root: HTMLElement, questions: Question[], paperFor: (qid: string) => string, actions: AnswerActions): void {
    bindAnswerCard(root, (qid, value, input) => {
      this.drafts.set(qid, { value });
      const card = input.closest<HTMLElement>("[data-lib-answer-row]");
      const submit = card?.querySelector<HTMLButtonElement>("[data-lib-submit]");
      if (submit) submit.disabled = !value.trim();
    }, input => {
      input.closest("[data-lib-answer-row]")?.querySelector<HTMLButtonElement>("[data-lib-submit]")?.click();
    });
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
        if (this.revealed.has(question.qid)) this.revealed.delete(question.qid);
        else this.revealed.add(question.qid);
        return actions.render();
      }
      if (button.dataset.libJudge && actions.judge && !draft?.saving && !draft?.attempt) {
        const current = draft ?? { value: "" };
        this.drafts.set(question.qid, current);
        current.saving = true;
        button.disabled = true;
        card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach(input => input.disabled = true);
        try {
          current.attempt = await actions.judge(question, paperFor(question.qid), button.dataset.libJudge === "true", current.value.trim());
        } catch (error) {
          new Notice(error instanceof Error ? error.message : String(error));
        } finally {
          current.saving = false;
          actions.render();
        }
        return;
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
