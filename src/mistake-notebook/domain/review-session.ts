import type { NotebookState } from "../types";
import type { ReviewSessionItem } from "./review-queue";

export type SessionOutcome = "correct" | "wrong" | "skipped" | "mastered";

export interface ReviewSessionState {
  items: ReviewSessionItem[];
  index: number;
  submitted: boolean;
  result: boolean | null;
  submittedAnswer: string;
  attemptId?: string;
  /** 提交前这道题上一次的学生作答，只在反馈区显示，不在作答前提示。 */
  previousAnswer: string;
  /** 本轮已处理题目的结果，用于完成汇总与错题重练。 */
  outcomes: Record<string, SessionOutcome>;
  /** 各题未提交草稿，暂停或关闭视图后一并恢复。 */
  drafts: Record<string, string>;
}

export interface ReviewSessionSnapshot extends ReviewSessionState {
  version: 1;
}

export interface SessionSummary {
  total: number;
  processed: number;
  remaining: number;
  correct: number;
  wrong: number;
  skipped: number;
  mastered: number;
}

export const REVIEW_SESSION_STORAGE_KEY = "mistake-notebook:review-session:v1";
export const REVIEW_SESSION_STORAGE_VERSION = 1;

const OUTCOMES: SessionOutcome[] = ["correct", "wrong", "skipped", "mastered"];

function isOutcome(value: unknown): value is SessionOutcome {
  return typeof value === "string" && OUTCOMES.includes(value as SessionOutcome);
}

function validItem(state: NotebookState, value: unknown, questionIds: Set<string>, paperIds: Set<string>, linkKeys: Set<string>): ReviewSessionItem | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const qid = typeof record.qid === "string" ? record.qid : "";
  const paperId = typeof record.paperId === "string" ? record.paperId : "";
  if (!qid || !paperId) return null;
  if (!questionIds.has(qid) || !paperIds.has(paperId) || !linkKeys.has(`${qid}|${paperId}`)) return null;
  return { qid, paperId };
}

/** 新建一轮会话；所有结果与草稿都归会话自己持有，不写业务数据。 */
export function createReviewSession(items: ReviewSessionItem[]): ReviewSessionState {
  return {
    items: items.map((item) => ({ qid: item.qid, paperId: item.paperId })),
    index: 0,
    submitted: false,
    result: null,
    submittedAnswer: "",
    previousAnswer: "",
    outcomes: {},
    drafts: {},
  };
}

export function toReviewSessionSnapshot(session: ReviewSessionState): ReviewSessionSnapshot {
  return {
    version: REVIEW_SESSION_STORAGE_VERSION,
    items: session.items.map((item) => ({ qid: item.qid, paperId: item.paperId })),
    index: session.index,
    submitted: session.submitted,
    result: session.result,
    submittedAnswer: session.submittedAnswer,
    ...(session.attemptId ? { attemptId: session.attemptId } : {}),
    previousAnswer: session.previousAnswer,
    outcomes: { ...session.outcomes },
    drafts: { ...session.drafts },
  };
}

/**
 * 恢复本地会话快照：题目、卷子或关联卷子已失效时裁剪；版本不符、空会话、下标越界直接失效。
 * 返回的会话永远指向当前状态里仍然合法的一题。
 */
export function restoreReviewSession(state: NotebookState, raw: unknown): ReviewSessionState | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== REVIEW_SESSION_STORAGE_VERSION) return null;
  if (!Array.isArray(record.items) || !record.items.length) return null;
  const rawIndex = typeof record.index === "number" && Number.isInteger(record.index) ? record.index : -1;
  if (rawIndex < 0 || rawIndex >= record.items.length) return null;

  const questionIds = new Set(state.questions.map((question) => question.qid));
  const paperIds = new Set(state.papers.map((paper) => paper.id));
  const linkKeys = new Set(state.paper_links.map((link) => `${link.qid}|${link.paper_id}`));
  const rawCurrent = record.items[rawIndex] as Record<string, unknown> | null;
  const currentQid = rawCurrent && typeof rawCurrent.qid === "string" ? rawCurrent.qid : "";

  const items: ReviewSessionItem[] = [];
  const seen = new Set<string>();
  let nextIndex = 0;
  for (const [position, candidate] of record.items.entries()) {
    const item = validItem(state, candidate, questionIds, paperIds, linkKeys);
    if (!item || seen.has(item.qid)) continue;
    if (position < rawIndex) nextIndex += 1;
    seen.add(item.qid);
    items.push(item);
  }
  if (!items.length) return null;

  let index = currentQid ? items.findIndex((item) => item.qid === currentQid) : -1;
  if (index < 0) index = Math.min(nextIndex, items.length - 1);

  const rawOutcomes = record.outcomes && typeof record.outcomes === "object"
    ? record.outcomes as Record<string, unknown>
    : {};
  const outcomes: Record<string, SessionOutcome> = {};
  for (const item of items) {
    const outcome = rawOutcomes[item.qid];
    if (isOutcome(outcome)) outcomes[item.qid] = outcome;
  }

  const submitted = currentQid === items[index].qid && record.submitted === true;
  let result = submitted && typeof record.result === "boolean" ? record.result : null;
  const currentQidAfter = items[index].qid;
  if (submitted && !outcomes[currentQidAfter] && result !== null) {
    outcomes[currentQidAfter] = result ? "correct" : "wrong";
  }
  if (submitted && result === null && outcomes[currentQidAfter]) {
    result = outcomes[currentQidAfter] === "correct";
  }
  if (!submitted && outcomes[currentQidAfter]) {
    const next = items.findIndex((item, position) => position >= index && !outcomes[item.qid]);
    if (next < 0) return null;
    index = next;
  }

  const rawDrafts = record.drafts && typeof record.drafts === "object"
    ? record.drafts as Record<string, unknown>
    : {};
  const drafts: Record<string, string> = {};
  for (const item of items) {
    const draft = rawDrafts[item.qid];
    if (typeof draft === "string" && draft) drafts[item.qid] = draft;
  }
  const currentQidFinal = items[index].qid;
  if (submitted) delete drafts[currentQidFinal];

  return {
    items,
    index,
    submitted,
    result,
    ...(submitted && typeof record.attemptId === "string" && state.attempts.some(a =>
      a.attempt_id === record.attemptId && a.qid === currentQidFinal && a.paper_id === items[index].paperId)
      ? { attemptId: record.attemptId } : {}),
    submittedAnswer: submitted && typeof record.submittedAnswer === "string" ? record.submittedAnswer : "",
    previousAnswer: submitted && typeof record.previousAnswer === "string" ? record.previousAnswer : "",
    outcomes,
    drafts,
  };
}

/** 完成汇总只统计本轮真正处理过的题；未处理题继续留在今日复习。 */
export function sessionSummary(session: ReviewSessionState): SessionSummary {
  const summary: SessionSummary = {
    total: session.items.length,
    processed: 0,
    remaining: 0,
    correct: 0,
    wrong: 0,
    skipped: 0,
    mastered: 0,
  };
  for (const item of session.items) {
    const outcome = session.outcomes[item.qid];
    if (!outcome) continue;
    summary[outcome] += 1;
    summary.processed += 1;
  }
  summary.remaining = Math.max(0, summary.total - summary.processed);
  return summary;
}

/** 「错题再练一遍」子集：只取本轮答错的题，并重新校验原卷关联仍存在。 */
export function wrongRetryItems(state: NotebookState, session: ReviewSessionState): ReviewSessionItem[] {
  const questionIds = new Set(state.questions.map((question) => question.qid));
  const paperIds = new Set(state.papers.map((paper) => paper.id));
  const linkKeys = new Set(state.paper_links.map((link) => `${link.qid}|${link.paper_id}`));
  return session.items
    .filter((item) => session.outcomes[item.qid] === "wrong")
    .filter((item) => questionIds.has(item.qid) && paperIds.has(item.paperId) && linkKeys.has(`${item.qid}|${item.paperId}`))
    .map((item) => ({ qid: item.qid, paperId: item.paperId }));
}

export function pendingReviewQuestions(session: ReviewSessionState): Set<string> {
  return new Set(session.items
    .filter((entry, index) => index !== session.index && (!session.outcomes[entry.qid] || session.outcomes[entry.qid] === "skipped"))
    .map(entry => entry.qid));
}
