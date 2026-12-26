import type { GradeResult, ParsedQuestion, Question } from "../types";
import { normalizeChoice, normalizeText } from "../utils";

export function choiceOptions(options: string[]): Array<{ key: string; text: string }> {
  const parsed = options.map((option, index) => {
    const match = option.trim().match(/^([A-ZＡ-Ｚａ-ｚ])[.、．:：)）]\s*(.*)$/i);
    if (match) return { key: normalizeChoice(match[1]), text: match[2] };
    return { key: String.fromCharCode(65 + index), text: option.trim() };
  });
  if (new Set(parsed.map(option => option.key)).size === parsed.length) return parsed;
  return parsed.map(({ text }, index) => ({ key: String.fromCharCode(65 + index), text }));
}

export function choiceKey(options: string[], answer: string): string {
  const value = normalizeText(answer);
  const option = choiceOptions(options).find(entry => normalizeText(entry.text) === value);
  if (option && !/^[a-z]$/.test(value)) return option.key;
  return normalizeChoice(answer);
}

export function gradeAnswer(question: Question | ParsedQuestion, rawAnswer: string): GradeResult {
  const value = String(rawAnswer || "").trim();
  if (!value) return { ok: false, skipped: true };

  if (question.type === "single_choice") {
    return { ok: choiceKey(question.options, value) === choiceKey(question.options, question.answer), skipped: false };
  }

  if (question.type === "fill_blank") {
    const accepted = String(question.answer || "")
      .split(/[|，]/)
      .map(normalizeText)
      .filter(Boolean);
    return { ok: accepted.includes(normalizeText(value)), skipped: false };
  }

  return { ok: normalizeText(value) === normalizeText(question.answer), skipped: false };
}
