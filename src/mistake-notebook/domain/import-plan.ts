import type { ParsedQuestion, Question } from "../types";
import type { DeletedPaperRecord } from "./deletion-recovery";
import { t } from "../i18n";
import { stemKey } from "../utils";
import { importLabels } from "./knowledge";
import { gradeAnswer } from "./grading";
import { questionKey } from "./question-identity";

/** 预览和写盘都以题库既有标答优先，同一批次只处理首次出现的题干。 */
export function planImport(questions: Question[], items: ParsedQuestion[], deletions: DeletedPaperRecord[] = []) {
  const byStem = new Map<string, Question[]>();
  for (const question of questions) {
    const key = questionKey(question.stem, question.options);
    const list = byStem.get(key) || [];
    list.push(question);
    byStem.set(key, list);
  }
  const seen = new Set<string>();
  const warnings: string[] = [];
  const blocked: string[] = [];
  const deletedOrders = new Map<string, number[]>();
  const rows = items.map(item => {
    const key = stemKey(item.stem);
    const qkey = questionKey(item.stem, item.options);
    const candidates = byStem.get(qkey) || [];
    const existing = candidates.find(question => question.stem_key === key) || candidates[0];
    const skipped = seen.has(qkey);
    seen.add(qkey);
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
    const deleted = !skipped && !existing
      ? deletions.find(record => record.questions.some(question => questionKey(question.stem, question.options) === qkey))
      : undefined;
    if (deleted) {
      deletedOrders.set(deleted.paper.title, [...deletedOrders.get(deleted.paper.title) ?? [], item.order]);
    }
    const originalAnswer = item.student_answer?.trim() || "";
    const typeConflict = existing && existing.type !== item.type && (existing.type === "subjective" || item.type === "subjective");
    const needReview = typeConflict || ((item.type === "subjective" || existing?.type === "subjective") && originalAnswer.length > 0);
    if (needReview) {
      blocked.push(t("第 {order} 题含主观原答或主客题型冲突，本次不判分。请删去该题的作答，或改成与题库一致的题型后重新核对", { order: item.order }));
    }
    const result = !skipped && !needReview && item.student_answer ? gradeAnswer(existing ?? item, item.student_answer) : null;
    const { labels, causes } = importLabels(item.tags, result?.ok === false);
    return { item, key, qkey, qid: "", existing, skipped, result, labels, causes };
  });
  for (const [title, orders] of deletedOrders) {
    warnings.push(t("第 {orders} 题在已删除的卷子「{title}」里。先到数据文件页的删除恢复找回这份卷子，可沿用原题号、知识点和复习进度", {
      orders: orders.join(t("、")), title,
    }));
  }
  const accepted = rows.filter(row => !row.skipped);
  const reused = accepted.filter(row => row.existing).length;
  const wrong = accepted.filter(row => row.result && !row.result.ok).length;
  return { rows, accepted, warnings, blocked, reused, wrong, added: accepted.length - reused, skipped: rows.length - accepted.length };
}
