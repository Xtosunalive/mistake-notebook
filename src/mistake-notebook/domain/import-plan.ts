import type { ParsedQuestion, Question } from "../types";
import { t } from "../i18n";
import { stemKey } from "../utils";
import { importLabels } from "./knowledge";
import { gradeAnswer } from "./grading";

/** 预览和写盘都以题库既有标答优先，同一批次只处理首次出现的题干。 */
export function planImport(questions: Question[], items: ParsedQuestion[]) {
  const byStem = new Map(questions.map(question => [question.stem_key, question]));
  const seen = new Set<string>();
  const warnings: string[] = [];
  const rows = items.map(item => {
    const key = stemKey(item.stem);
    const existing = byStem.get(key);
    const skipped = seen.has(key);
    seen.add(key);
    if (skipped) {
      warnings.push(t("第 {order} 题重复，已跳过", { order: item.order }));
    } else if (existing && (existing.answer !== item.answer || existing.type !== item.type ||
      JSON.stringify(existing.options) !== JSON.stringify(item.options))) {
      warnings.push(t("第 {order} 题的答案或选项与题库不同。将沿用题库选项和答案「{existingAnswer}」，本次提供的答案是「{providedAnswer}」", {
        order: item.order,
        existingAnswer: existing.answer,
        providedAnswer: item.answer,
      }));
    }
    const result = !skipped && item.student_answer ? gradeAnswer(existing ?? item, item.student_answer) : null;
    const { labels, causes } = importLabels(item.tags, result?.ok === false);
    return { item, key, existing, skipped, result, labels, causes };
  });
  const accepted = rows.filter(row => !row.skipped);
  const reused = accepted.filter(row => row.existing).length;
  const wrong = accepted.filter(row => row.result && !row.result.ok).length;
  return { rows, accepted, warnings, reused, wrong, added: accepted.length - reused, skipped: rows.length - accepted.length };
}
