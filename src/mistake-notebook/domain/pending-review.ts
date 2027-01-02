import type { Attempt, NotebookState, PendingReview, Question, QuestionSnapshot } from "../types";
import { t } from "../i18n";
import { rebuildDailyLog } from "../utils";
import { schedulePractice } from "./scheduler";

/** 可评定的待评作答：卷子、卷题关联、题目都存在，且尚未生成同名 attempt。删卷后记录保留但不显示。 */
export function openPendingReviews(state: NotebookState): PendingReview[] {
  const attemptIds = new Set(state.attempts.map(item => item.attempt_id));
  return state.pending_reviews
    .filter(item => !attemptIds.has(item.attempt_id)
      && state.papers.some(paper => paper.id === item.paper_id)
      && state.paper_links.some(link => link.paper_id === item.paper_id && link.qid === item.qid)
      && state.questions.some(question => question.qid === item.qid))
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

/** 评定的判定依据只看这四个字段；tags 和 explain 的修改不影响评定。 */
export function gradingVersion(question: Pick<Question, "type" | "stem" | "options" | "answer">): string {
  return JSON.stringify([question.type, question.stem, question.options, question.answer]);
}

/** 主观题导入时的原题快照，评定和历史展示都以它为准。 */
export function questionSnapshot(question: Question, order: number): QuestionSnapshot {
  return {
    version: 1,
    type: question.type,
    stem: question.stem,
    options: [...question.options],
    answer: question.answer,
    explain: question.explain,
    tags: [...question.tags],
    order,
  };
}

/** 人工评定一条待评作答：删除待评、补写 attempt，并按规则决定是否排复习。不改入参。 */
export function gradePendingReview(state: NotebookState, attemptId: string, isCorrect: boolean,
  sourceRef: string, today: string, seenVersion?: string): NotebookState {
  const pending = openPendingReviews(state).find(item => item.attempt_id === attemptId);
  if (!pending) throw new Error(t("这条作答已评过或已失效，请刷新"));
  if (!pending.basis) throw new Error(t("原题依据缺失，这条作答无法评定。撤销该批导入后可重新导入"));
  const question = state.questions.find(item => item.qid === pending.qid)!;
  const version = gradingVersion(question);
  if (seenVersion !== undefined && seenVersion !== version) {
    throw new Error(t("题目在评定前已修改，请重新核对后评定"));
  }
  const changed = gradingVersion(pending.basis) !== version;
  if (changed && seenVersion === undefined) {
    throw new Error(t("题目已修改，请对照原题核对后再评定"));
  }
  // schedulePractice 会原地改 cards，先整体克隆
  const next: NotebookState = structuredClone(state);
  const timestamp = pending.timestamp;
  const hasLater = next.attempts.some(item => item.qid === pending.qid && item.timestamp > timestamp);
  let dueAfter: string | null = null;
  let actionTaken = isCorrect
    ? t("人工判对，复习状态不变")
    : changed
      ? t("题目已修改，按原题判错，复习状态不变")
      : t("人工判错，但已有更新的作答，复习状态不变");
  // 题目已修改或已有更新作答时只补历史记录，不调整复习计划
  if (!isCorrect && !changed && !hasLater) {
    const transition = schedulePractice(next.cards, pending.qid, false, pending.student_answer,
      next.config, today, timestamp);
    dueAfter = transition.dueAfter;
    actionTaken = transition.actionTaken;
  }
  const basis = pending.basis;
  const attempt: Attempt = {
    attempt_id: attemptId,
    qid: pending.qid,
    timestamp,
    scene: "first_attempt",
    judge_mode: "manual_mark",
    paper_id: pending.paper_id,
    source_ref: sourceRef,
    student_answer: pending.student_answer,
    is_correct: isCorrect,
    action_taken: actionTaken,
    due_after: dueAfter,
    tags: [...basis.tags],
    basis: { ...basis, options: [...basis.options], tags: [...basis.tags] },
  };
  next.attempts.push(attempt);
  if (!isCorrect && pending.causes.length) {
    next.knowledge = { ...next.knowledge, causes: { ...next.knowledge.causes, [attemptId]: [...pending.causes] } };
  }
  next.pending_reviews = next.pending_reviews.filter(item => item.attempt_id !== attemptId);
  next.daily_log = rebuildDailyLog(next.attempts);
  return next;
}
