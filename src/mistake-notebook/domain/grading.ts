import type { GradeResult, ParsedQuestion, Question } from "../types";
import { normalizeChoice, normalizeText } from "../utils";

export function gradeAnswer(question: Question | ParsedQuestion, rawAnswer: string): GradeResult {
  const value = String(rawAnswer || "").trim();
  if (!value) return { ok: false, skipped: true };

  if (question.type === "single_choice") {
    return { ok: normalizeChoice(value) === normalizeChoice(question.answer), skipped: false };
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
