import type { Card, NotebookState, PaperLink, Question } from "../types";
import { t } from "../i18n";
import { matchesQuestionSearch } from "./question-search";
import { belongsTo, topics } from "./knowledge";

export type QueueFilter = "review" | "scheduled" | "leech" | "mastered" | "archived";
export type PriorityBucket = "leech" | "returned" | "active";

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
  archived: number;
}

/** 每次渲染按同一份快照构建，保留跨卷题的原始挂载顺序。 */
export function queueIndex(state: NotebookState) {
  const links = new Map<string, PaperLink[]>();
  for (const link of state.paper_links) {
    const group = links.get(link.qid);
    if (group) group.push(link);
    else links.set(link.qid, [link]);
  }
  const questions = new Map(state.questions.map(question => [question.qid, question]));
  const papers = new Map(state.papers.map(paper => [paper.id, paper]));
  const rows: QueueRow[] = [];
  for (const card of state.cards) {
    const question = questions.get(card.qid);
    if (question && (card.status === "mastered" || card.status === "archived" || (isOpenCard(card) && links.has(card.qid)))) {
      rows.push({ question, card });
    }
  }
  return { links, papers, rows: rows.sort(compareQueueRows) };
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
export function reviewItemForQuestion(state: NotebookState, qid: string, paperId?: string): ReviewSessionItem | null {
  if (!state.questions.some((question) => question.qid === qid)) return null;
  const link = state.paper_links.find(entry => entry.qid === qid && (!paperId || entry.paper_id === paperId));
  return link ? { qid, paperId: link.paper_id } : null;
}

/** 全量待复习队列：所有错过且尚未掌握（用完巩固期）的题，含错题本待做与巩固中。 */
export function buildReviewQueue(state: NotebookState): ReviewSessionItem[] {
  const index = queueIndex(state);
  return itemsForRows(state, filterQueueRows(state, "review", "all", "", index), index);
}

export function queueCounts(state: NotebookState, index = queueIndex(state)): QueueCounts {
  const counts = { review: 0, scheduled: 0, leech: 0, mastered: 0, archived: 0 };
  for (const { card } of index.rows) {
    if (card.status === "mastered" || card.status === "archived") {
      if (card.status === "archived") counts.archived += 1;
      else counts.mastered += 1;
      continue;
    }
    counts.review += 1;
    if (card.status === "scheduled" && !card.in_notebook) counts.scheduled += 1;
    if (card.is_leech) counts.leech += 1;
  }
  return counts;
}

export function filterQueueRows(
  state: NotebookState, filter: QueueFilter, tag: string, query: string, index = queueIndex(state),
): QueueRow[] {
  const needle = query.trim().toLowerCase();
  return index.rows.filter(({ card, question }) => {
    if ((filter === "archived") !== (card.status === "archived")) return false;
    if ((filter === "mastered") !== (card.status === "mastered")) return false;
    if (filter === "scheduled" && (card.status !== "scheduled" || card.in_notebook)) return false;
    if (filter === "leech" && !card.is_leech) return false;
    if (tag !== "all" && !question.tags.includes(tag)) return false;
    if (!needle) return true;
    const questionLinks = index.links.get(question.qid) || [];
    return matchesQuestionSearch(state, question, needle, {
      paperTitles: questionLinks
        .map(link => index.papers.get(link.paper_id)?.title)
        .filter((title): title is string => Boolean(title)),
      numbers: questionLinks.map(link => t("第 {order} 题", { order: link.order })),
    });
  });
}

export function itemsForRows(state: NotebookState, rows: QueueRow[], index = queueIndex(state)): ReviewSessionItem[] {
  return rows.flatMap(({ card }) => {
    const link = index.links.get(card.qid)?.[0];
    return link ? [{ qid: card.qid, paperId: link.paper_id }] : [];
  });
}

/** 某个知识点节点（含下级）下的待复习子集。 */
export function tagQueueItems(state: NotebookState, tag: string): ReviewSessionItem[] {
  const questionMap = new Map(state.questions.map((question) => [question.qid, question]));
  return buildReviewQueue(state).filter((item) => {
    const question = questionMap.get(item.qid);
    return Boolean(question && topics(question.tags).some((name) => belongsTo(name, tag)));
  });
}

/** 每个分组只收录能开练的题，沿用复习队列的到期顺序，反复错优先展示错误次数多的题。 */
export function priorityRows(rows: QueueRow[], bucket: PriorityBucket, today: string, wrongQids: ReadonlySet<string> = new Set()): QueueRow[] {
  if (bucket === "leech") {
    return rows.filter(({ card }) => card.is_leech)
      .sort((left, right) => right.card.schedule.lapses - left.card.schedule.lapses);
  }
  if (bucket === "returned") {
    return rows.filter(({ card }) => card.schedule.phase === "right_consolidate"
      && (card.in_notebook || (card.status === "scheduled" && card.schedule.due_date <= today)));
  }
  const seen = new Set<string>();
  const result: QueueRow[] = [];
  for (const row of rows) {
    const { card } = row;
    if (card.status === "mastered" || card.status === "archived") continue;
    if (!wrongQids.has(card.qid)) continue;
    if (seen.has(card.qid)) continue;
    seen.add(card.qid);
    result.push(row);
  }
  return result;
}

export function priorityQueueItems(state: NotebookState, bucket: PriorityBucket, today: string): ReviewSessionItem[] {
  const index = queueIndex(state);
  const rows = filterQueueRows(state, "review", "all", "", index);
  const wrongQids = new Set(state.attempts.filter(attempt => !attempt.is_correct).map(attempt => attempt.qid));
  return itemsForRows(state, priorityRows(rows, bucket, today, wrongQids), index);
}
