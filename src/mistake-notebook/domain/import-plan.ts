import type { ParsedQuestion, Question, QuestionType } from "../types";
import type { DeletedPaperRecord } from "./deletion-recovery";
import { t } from "../i18n";
import { stemKey } from "../utils";
import { importLabels } from "./knowledge";
import { canAutoGrade, gradeAnswer } from "./grading";
import { questionKey } from "./question-identity";

/** 把核对页选择的题型套回到待确认的题目上。 */
export function applyTypeChoices(items: ParsedQuestion[], choices: ReadonlyMap<string, QuestionType>): ParsedQuestion[] {
  return items.map(item => {
    if (!item.type_unresolved) return item;
    const choice = choices.get(questionKey(item.stem, item.options));
    return choice ? { ...item, type: choice, type_unresolved: false } : item;
  });
}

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
    if (existing && (existing.type === "subjective") !== (item.type === "subjective")) {
      warnings.push(t("第 {order} 题的题型与题库不同，沿用题库题型", { order: item.order }));
    }
    const unresolved = !skipped && !existing && Boolean(item.type_unresolved);
    if (unresolved) {
      const { labels, causes } = importLabels(item.tags, false);
      return { item, key, qkey, qid: "", existing, skipped, result: null, labels, causes, pending: false, unresolved };
    }
    const pending = !skipped && !canAutoGrade(existing ?? item) && originalAnswer.length > 0;
    if (pending) {
      const pendingLabels = importLabels(item.tags, true);
      return { item, key, qkey, qid: "", existing, skipped, result: null, labels: pendingLabels.labels, causes: pendingLabels.causes, pending, unresolved: false };
    }
    const result = !skipped && originalAnswer ? gradeAnswer(existing ?? item, item.student_answer) : null;
    const { labels, causes } = importLabels(item.tags, result?.ok === false);
    return { item, key, qkey, qid: "", existing, skipped, result, labels, causes, pending: false, unresolved: false };
  });
  for (const [title, orders] of deletedOrders) {
    warnings.push(t("第 {orders} 题在已删除的卷子「{title}」里。先到数据文件页的删除恢复找回这份卷子，可沿用原题号、知识点和复习进度", {
      orders: orders.join(t("、")), title,
    }));
  }
  const accepted = rows.filter(row => !row.skipped);
  const reused = accepted.filter(row => row.existing).length;
  const wrong = accepted.filter(row => row.result && !row.result.ok).length;
  const pending = accepted.filter(row => row.pending).length;
  const unresolved = accepted.filter(row => row.unresolved).length;
  return { rows, accepted, warnings, reused, wrong, pending, unresolved, added: accepted.length - reused, skipped: rows.length - accepted.length };
}
