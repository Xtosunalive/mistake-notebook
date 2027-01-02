import type { Attempt, NotebookState, PendingReview } from "../types";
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

/** 人工评定一条待评作答：删除待评、补写 attempt，并按规则决定是否排复习。不改入参。 */
export function gradePendingReview(state: NotebookState, attemptId: string, isCorrect: boolean,
  sourceRef: string, today: string): NotebookState {
  const pending = openPendingReviews(state).find(item => item.attempt_id === attemptId);
  if (!pending) throw new Error(t("这条作答已评过或已失效，请刷新"));
  const question = state.questions.find(item => item.qid === pending.qid)!;
  // schedulePractice 会原地改 cards，先整体克隆
  const next: NotebookState = structuredClone(state);
  const timestamp = pending.timestamp;
  const hasLater = next.attempts.some(item => item.qid === pending.qid && item.timestamp > timestamp);
  let dueAfter: string | null = null;
  let actionTaken = isCorrect
    ? t("人工判对，复习状态不变")
    : t("人工判错，但已有更新的作答，复习状态不变");
  if (!isCorrect && !hasLater) {
    const transition = schedulePractice(next.cards, pending.qid, false, pending.student_answer,
      next.config, today, timestamp);
    dueAfter = transition.dueAfter;
    actionTaken = transition.actionTaken;
  }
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
    tags: [...question.tags],
  };
  next.attempts.push(attempt);
  if (!isCorrect && pending.causes.length) {
    next.knowledge = { ...next.knowledge, causes: { ...next.knowledge.causes, [attemptId]: [...pending.causes] } };
  }
  next.pending_reviews = next.pending_reviews.filter(item => item.attempt_id !== attemptId);
  next.daily_log = rebuildDailyLog(next.attempts);
  return next;
}
