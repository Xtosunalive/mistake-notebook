import type { ParsedQuestion, Question } from "../types";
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
      warnings.push("第 " + item.order + " 题与本批前面的题目重复，已跳过");
    } else if (existing && (existing.answer !== item.answer || existing.type !== item.type ||
      JSON.stringify(existing.options) !== JSON.stringify(item.options))) {
      warnings.push("第 " + item.order + " 题与题库的标答或选项不同，沿用题库选项和标答「" + existing.answer + "」，本次标答为「" + item.answer + "」");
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
