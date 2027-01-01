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

export function choiceKey(options: string[], answer: string, mode: "normal" | "exact" = "normal"): string {
  const value = normalizeText(answer);
  const choices = choiceOptions(options);
  const key = choices.find(option => option.key === value.toUpperCase());
  if (key) return key.key;
  const matches = choices.filter(option => normalizeText(option.text) === value);
  if (value && matches.length === 1) return matches[0].key;
  if (mode === "exact") return "";
  if (matches.length && !/^[a-z]$/.test(value)) return matches[0].key;
  return normalizeChoice(answer);
}

export function canAutoGrade(question: Question | ParsedQuestion): boolean {
  return question.type !== "subjective";
}

export function gradeAnswer(question: Question | ParsedQuestion, rawAnswer: string): GradeResult {
  const value = String(rawAnswer || "").trim();
  if (!value || !canAutoGrade(question)) return { ok: false, skipped: true };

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
