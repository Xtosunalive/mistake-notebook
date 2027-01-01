import { choiceKey, choiceOptions } from "../domain/grading";
import { getLocale, t } from "../i18n";
import type { Question } from "../types";
import { displayAnswer } from "../adapters/markdown";
import { escapeHtml, typeLabel } from "../utils";
import { collapsibleCard, iconButton } from "./components";
import { renderRichText } from "./rich-text";

interface AnswerCardResult {
  answer: string;
  correct: boolean;
  manual?: boolean;
  previous?: string;
  previousManual?: boolean;
  verdict?: string;
  tagsHtml?: string;
  schedule?: string;
  calendar?: boolean;
}

type AnswerCardHeader =
  | { kind: "review"; source: string; annotationHtml: string }
  | { kind: "library"; id: string; collapsed: boolean; number: string; context: string; sourceAction?: string };

interface AnswerCardOptions {
  question: Question;
  groupName: string;
  value: string;
  locked?: boolean;
  result?: AnswerCardResult;
  reveal?: boolean;
  hideInput?: boolean;
  actionsHtml: string;
  header: AnswerCardHeader;
}

let groupCounter = 0;

export function answerGroup(): string {
  return `mn-answer-${++groupCounter}`;
}

function isManualMarker(answer: string, manual?: boolean): boolean {
  return Boolean(manual) && /^\[独立勾[对错]\]$/.test(answer);
}

export function answerText(question: Question, answer: string, manual?: boolean): string {
  const raw = (answer || "").trim();
  if (isManualMarker(raw, manual)) return displayAnswer(raw);
  if (question.type === "single_choice") {
    const key = choiceKey(question.options, raw);
    const option = choiceOptions(question.options).find(entry => entry.key === key);
    if (option) return `${key}. ${option.text}`;
  }
  return raw || "—";
}

function answerField({ question, groupName, header, result, value, locked }: AnswerCardOptions): string {
  const attr = header.kind === "review" ? "data-session-answer" : "data-lib-answer";
  const qid = escapeHtml(question.qid);
  const disabled = locked || result ? " disabled" : "";
  const answer = result ? (isManualMarker(result.answer, result.manual) ? "" : result.answer) : value;
  if (question.type === "subjective") {
    const placeholder = escapeHtml(t("输入作答思路或步骤（可留空，查看参考答案后自判）"));
    return `<textarea class="mn-text-answer mn-subjective-answer" ${attr}="${qid}" rows="3" placeholder="${placeholder}" aria-label="${placeholder}"${disabled}>${escapeHtml(answer)}</textarea>`;
  }
  if (question.type !== "single_choice") {
    const placeholder = escapeHtml(question.type === "spelling" ? t("输入英文拼写") : t("填入缺少的词"));
    return `<input class="mn-text-answer" ${attr}="${qid}" type="text" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(answer)}" autocomplete="off" autocapitalize="off"${disabled}>`;
  }
  const selected = answer.trim() ? choiceKey(question.options, answer) : "";
  const correct = result ? choiceKey(question.options, question.answer) : "";
  const name = escapeHtml(groupName + "-" + question.qid);
  return `<div class="mn-options${result ? " is-disabled" : ""}">${choiceOptions(question.options).map(({ key, text }) => {
    const checked = selected === key;
    let state = checked ? "is-selected" : "";
    let mark = "";
    if (result) {
      state = key === correct ? "is-correct" : checked ? "is-wrong" : "is-dimmed";
      mark = key === correct ? t("正确答案") : checked ? t("你的作答") : "";
    }
    return `<label class="mn-option${state ? ` ${state}` : ""}"><input type="radio" name="${name}" ${attr}="${qid}" value="${escapeHtml(key)}"${checked ? " checked" : ""}${disabled}>
      <span class="mn-option-letter">${escapeHtml(key)}</span><span class="mn-option-copy">${escapeHtml(text)}</span>${mark ? `<span class="mn-option-mark">${escapeHtml(mark)}</span>` : ""}</label>`;
  }).join("")}</div>`;
}

function feedback({ question, header, result, reveal }: AnswerCardOptions): string {
  if (!result && !reveal) return "";
  const correct = escapeHtml(answerText(question, question.answer));
  const explanation = question.explain
    ? `<div class="mn-feedback-explanation"><span class="mn-feedback-label">${escapeHtml(t("解析"))}</span><p>${renderRichText(question.explain)}</p></div>`
    : "";
  if (!result) {
    return `<div class="mn-session-feedback" role="status"><div>${escapeHtml(question.type === "subjective" ? t("参考答案") : t("正确答案"))} <strong>${correct}</strong></div>${explanation}</div>`;
  }
  const scheduleIcon = result.calendar ? '<span data-icon="calendar" aria-hidden="true"></span>' : "";
  const schedule = result.schedule
    ? `<div class="mn-feedback-schedule">${scheduleIcon}<span>${escapeHtml(result.schedule)}</span></div>` : "";
  const verdictText = result.verdict ?? (result.correct ? t("答对了")
    : header.kind === "review" ? t("答错了，已加入错题本") : t("答错了"));
  const previousNote = result.previous
    ? `<span class="mn-feedback-prev">${escapeHtml(t("上次作答 {answer}", { answer: answerText(question, result.previous, result.previousManual) }))}</span>`
    : "";
  return `<div class="mn-session-feedback ${result.correct ? "is-correct" : "is-wrong"}" role="status">
    <div class="mn-feedback-verdict"><strong>${escapeHtml(verdictText)}</strong>${result.tagsHtml ?? ""}</div>
    <div class="mn-feedback-compare">
      <div class="mn-feedback-block"><span class="mn-feedback-label">${escapeHtml(t("你的作答"))}</span><strong>${escapeHtml(answerText(question, result.answer, result.manual))}</strong>${previousNote}</div>
      <div class="mn-feedback-block"><span class="mn-feedback-label">${escapeHtml(question.type === "subjective" ? t("参考答案") : t("正确答案"))}</span><strong>${correct}</strong></div>
    </div>
    ${explanation}${schedule}
  </div>`;
}

export function renderAnswerCard(options: AnswerCardOptions): string {
  const { question, header, result, actionsHtml } = options;
  const qid = escapeHtml(question.qid);
  const submitted = Boolean(result);
  const history = iconButton({ icon: "history", label: "作答记录",
    attrs: header.kind === "review" ? "data-session-history" : `data-history="${qid}"` });
  const stem = `<p class="mn-stem-text">${renderRichText(question.stem)}</p>`;
  // 旧复习快照缺少流水编号，只按两个精确的历史标记显示。已知自动判分的输入始终照原文显示。
  const fields = header.kind === "review" && result
    ? { ...options, result: { ...result, manual: result.manual ?? true, previousManual: result.previousManual ?? true } }
    : options;
  const content = `${fields.hideInput ? "" : `<div class="mn-answer-field">${answerField(fields)}</div>`}${feedback(fields)}`;
  if (header.kind === "library") {
    return collapsibleCard({ id: header.id, collapsed: header.collapsed, className: "mn-library-answer-card",
      title: escapeHtml(header.number), subtitle: header.context, titleAttr: header.context,
      actions: (header.sourceAction ?? "") + history,
      body: `<div class="mn-stack" data-lib-answer-row="${qid}">${stem}${content}${actionsHtml}</div>`,
    });
  }
  const { source, annotationHtml } = header;
  const qidLabel = getLocale() === "zh"
    ? `题库第 ${question.question_no} 题`
    : t("题库第 {no} 题", { no: question.question_no });
  return `<article class="mn-question-card mn-review-session-card${submitted ? " is-submitted" : ""}">
    <div class="mn-question-head"><div class="mn-question-heading">
      <span class="mn-qid">${escapeHtml(qidLabel)}</span><span class="mn-question-type">${typeLabel(question.type)}</span>
      ${source ? `<span class="mn-session-source">${escapeHtml(source)}</span>` : ""}
    </div>${history}</div>
    <div class="mn-question-body">${stem}
      ${submitted ? "" : `<details class="mn-topic-reveal"><summary>${escapeHtml(t("查看知识点"))}</summary>${annotationHtml}</details>`}
    </div>
    ${content}
    ${submitted ? annotationHtml : ""}
    ${actionsHtml}
  </article>`;
}

export function bindAnswerCard(
  root: HTMLElement, onChange: (qid: string, value: string, input: HTMLInputElement | HTMLTextAreaElement) => void,
  onEnter: (input: HTMLInputElement | HTMLTextAreaElement) => void,
): void {
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input[data-session-answer], input[data-lib-answer], textarea[data-session-answer], textarea[data-lib-answer]").forEach(input => {
    const isTextarea = input.tagName === "TEXTAREA";
    input.oninput = () => {
      const qid = input.dataset.sessionAnswer || input.dataset.libAnswer;
      if (!qid || input.disabled || (!isTextarea && input.type === "radio" && !(input as HTMLInputElement).checked)) return;
      if (!isTextarea && input.type === "radio") selectAnswerChoice(input.closest(".mn-options"), input.value);
      onChange(qid, input.value, input);
    };
    input.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || event.defaultPrevented || input.disabled) return;
      if (isTextarea) return;
      if (input.type === "radio" && input.dataset.sessionAnswer) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      onEnter(input);
    };
  });
}

export function selectAnswerChoice(root: Element, value: string): void {
  root?.querySelectorAll<HTMLInputElement>('input[type="radio"][data-session-answer], input[type="radio"][data-lib-answer]').forEach(radio => {
    if (radio.disabled) return;
    const checked = radio.value === value;
    radio.checked = checked;
    radio.closest(".mn-option")?.classList.toggle("is-selected", checked);
  });
}
