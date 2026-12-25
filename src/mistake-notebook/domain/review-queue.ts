import type { Card, NotebookState, Question } from "../types";

export type QueueFilter = "review" | "scheduled" | "leech" | "mastered";
export type PriorityBucket = "leech" | "returned";

export interface ReviewSessionItem {
  qid: string;
  paperId: string;
}

export interface QueueRow {
  card: Card;
  question: Question;
}

export interface QueueCounts {
  review: number;
  scheduled: number;
  leech: number;
  mastered: number;
}

function linksForQuestion(state: NotebookState, qid: string) {
  return state.paper_links.filter((link) => link.qid === qid);
}

function isOpenCard(card: Card): boolean {
  return card.status !== "mastered" && card.status !== "archived";
}

function compareQueueRows(left: QueueRow, right: QueueRow): number {
  return left.card.schedule.due_date.localeCompare(right.card.schedule.due_date)
    || right.card.schedule.lapses - left.card.schedule.lapses
    || left.question.question_no - right.question.question_no;
}

/** 单题练习入口：只要题目有关联卷子即可，不受当前卡片状态限制。 */
export function reviewItemForQuestion(state: NotebookState, qid: string): ReviewSessionItem | null {
  if (!state.questions.some((question) => question.qid === qid)) return null;
  const link = linksForQuestion(state, qid)[0];
  return link ? { qid, paperId: link.paper_id } : null;
}

/** 全量待复习队列：所有错过且尚未掌握（用完巩固期）的题，含错题本待做与巩固中。 */
export function buildReviewQueue(state: NotebookState): ReviewSessionItem[] {
  const questionNo = new Map(state.questions.map((question) => [question.qid, question.question_no]));
  return state.cards
    .filter((card) => questionNo.has(card.qid) && isOpenCard(card))
    .sort((left, right) => left.schedule.due_date.localeCompare(right.schedule.due_date)
      || right.schedule.lapses - left.schedule.lapses
      || (questionNo.get(left.qid) || 0) - (questionNo.get(right.qid) || 0))
    .flatMap((card) => {
      const link = linksForQuestion(state, card.qid)[0];
      return link ? [{ qid: card.qid, paperId: link.paper_id }] : [];
    });
}

/** 首页四张状态筛选卡的数字：与列表使用同一套队列口径，避免数字和列表对不上。 */
export function queueCounts(state: NotebookState): QueueCounts {
  const questionQids = new Set(state.questions.map((question) => question.qid));
  const queueQids = new Set(buildReviewQueue(state).map((item) => item.qid));
  const cards = state.cards.filter((card) => questionQids.has(card.qid));
  return {
    review: queueQids.size,
    scheduled: cards.filter((card) => queueQids.has(card.qid) && card.status === "scheduled" && !card.in_notebook).length,
    leech: cards.filter((card) => queueQids.has(card.qid) && card.is_leech).length,
    mastered: cards.filter((card) => card.status === "mastered").length,
  };
}

/** 首页列表：状态筛选、标签筛选与题干搜索取交集，排序与待复习队列一致。 */
export function filterQueueRows(
  state: NotebookState,
  filter: QueueFilter,
  tag: string,
  query: string,
): QueueRow[] {
  const questionMap = new Map(state.questions.map((question) => [question.qid, question]));
  const queueQids = new Set(buildReviewQueue(state).map((item) => item.qid));
  let rows: QueueRow[] = state.cards.flatMap((card) => {
    const question = questionMap.get(card.qid);
    return question ? [{ card, question }] : [];
  });
  if (filter === "review") rows = rows.filter((row) => queueQids.has(row.card.qid));
  if (filter === "scheduled") rows = rows.filter((row) => queueQids.has(row.card.qid) && row.card.status === "scheduled" && !row.card.in_notebook);
  if (filter === "leech") rows = rows.filter((row) => queueQids.has(row.card.qid) && row.card.is_leech);
  if (filter === "mastered") rows = rows.filter((row) => row.card.status === "mastered");
  if (tag !== "all") rows = rows.filter((row) => row.question.tags.includes(tag));
  const needle = query.trim().toLowerCase();
  if (needle) rows = rows.filter((row) => row.question.stem.toLowerCase().includes(needle));
  return rows.sort(compareQueueRows);
}

/** 把当前可见行按原顺序转换成会话项；缺少关联卷子的行不会进入会话。 */
export function itemsForRows(state: NotebookState, rows: QueueRow[]): ReviewSessionItem[] {
  return rows.flatMap((row) => {
    const link = linksForQuestion(state, row.card.qid)[0];
    return link ? [{ qid: row.card.qid, paperId: link.paper_id }] : [];
  });
}

/** 某个知识点标签下的待复习子集。 */
export function tagQueueItems(state: NotebookState, tag: string): ReviewSessionItem[] {
  const questionMap = new Map(state.questions.map((question) => [question.qid, question]));
  return buildReviewQueue(state).filter((item) => {
    const question = questionMap.get(item.qid);
    return Boolean(question && question.tags.includes(tag));
  });
}

/** 学习分析「优先处理」两个分组的待复习子集。 */
export function priorityQueueItems(state: NotebookState, bucket: PriorityBucket, today: string): ReviewSessionItem[] {
  const qids = new Set(
    state.cards
      .filter((card) => {
        if (!isOpenCard(card)) return false;
        if (bucket === "leech") return card.is_leech;
        return card.schedule.phase === "right_consolidate"
          && (card.in_notebook || (card.status === "scheduled" && card.schedule.due_date <= today));
      })
      .map((card) => card.qid),
  );
  return buildReviewQueue(state).filter((item) => qids.has(item.qid));
}