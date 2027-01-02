import type { Card, NotebookState, Paper, PaperLink, Question } from "../types";
import { t } from "../i18n";
import { questionKey } from "./question-identity";
import { assertCardTimestamps, hash16, isCardTimestamp, stripBom } from "../utils";

export const DELETION_REGISTRY_FORMAT_VERSION = 1;

export interface DeletedPaperRecord {
  format_version: number;
  paper: Paper;
  questions: Question[];
  paper_links: PaperLink[];
  cards: Card[];
  deleted_at: string;
  source_version: string;
  /** 有值表示已经恢复过，登记里只保留当时没被采用的版本，卷子信息用于识别。 */
  restored_at?: string;
}

export interface DeletionRegistry {
  format_version: number;
  records: DeletedPaperRecord[];
}

export interface DeletionRegistryParse {
  records: DeletedPaperRecord[];
  errors: string[];
}

export type RestoreEntityPlan = {
  added: number;
  unchanged: number;
  conflicts: string[];
};

export type RestoreDifference =
  | { kind: "paper"; current: Paper; deleted: Paper }
  | { kind: "question"; current: Question; deleted: Question }
  | { kind: "paper_link"; current: PaperLink; deleted: PaperLink }
  | { kind: "card"; current: Card; deleted: Card };

/** 手写原卷与导入时不同时，登记题干还能在文件里找到几道。 */
export interface SourceMatch {
  matched: number;
  total: number;
}

export interface DeletedPaperRestorePlan {
  /** 没有阻断、没有差异、原卷无需确认时可以直接恢复。 */
  valid: boolean;
  ready: boolean;
  error: string;
  /** 阻断原因。非空时任何选择都不能恢复。 */
  messages: string[];
  differences: RestoreDifference[];
  sourceMatch: SourceMatch | null;
  /** 预检时看到的内容版本，写盘前核对。 */
  version: string;
  paper: RestoreEntityPlan;
  questions: RestoreEntityPlan;
  paper_links: RestoreEntityPlan;
  cards: RestoreEntityPlan;
}

/** 有差异时内容一律保留当前版本，复习进度可以单独换回删除前的。 */
export interface RestoreChoice {
  version: string;
  useDeletedProgress: boolean;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function isPaper(value: unknown): value is Paper {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.id) && nonEmptyString(value.title) && nonEmptyString(value.path)
    && nonEmptyString(value.nb_path) && nonEmptyString(value.created_at);
}

function isQuestion(value: unknown): value is Question {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.qid) && Number.isInteger(value.question_no) && Number(value.question_no) > 0
    && typeof value.title === "string" && nonEmptyString(value.type) && nonEmptyString(value.stem)
    && nonEmptyString(value.stem_key) && Array.isArray(value.options) && nonEmptyString(value.answer)
    && typeof value.explain === "string" && Array.isArray(value.tags);
}

function isPaperLink(value: unknown): value is PaperLink {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.paper_id) && nonEmptyString(value.qid) && Number.isInteger(value.order)
    && nonEmptyString(value.local_block_id);
}

function isCard(value: unknown): value is Card {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.qid) && nonEmptyString(value.status) && typeof value.in_notebook === "boolean"
    && typeof value.is_leech === "boolean" && typeof value.last_student_answer === "string"
    && isRecord(value.schedule)
    && isCardTimestamp(value.cleared_at)
    && isCardTimestamp(value.mastered_at)
    && isCardTimestamp(value.archived_at);
}

export function createDeletedPaperRecord(
  state: NotebookState, paperId: string, deletedAt: string, sourceVersion = "",
): DeletedPaperRecord | null {
  const paper = state.papers.find(item => item.id === paperId);
  if (!paper) return null;
  const links = state.paper_links.filter(link => link.paper_id === paperId);
  const linkedQids = new Set(links.map(link => link.qid));
  const removedQuestions = state.questions.filter(question => {
    if (!linkedQids.has(question.qid)) return false;
    return !state.paper_links.some(link => link.qid === question.qid && link.paper_id !== paperId);
  });
  const removedQids = new Set(removedQuestions.map(question => question.qid));
  const cards = state.cards.filter(card => removedQids.has(card.qid));
  // 写入登记前先校验时间戳，避免坏数据锁死后续删除恢复
  assertCardTimestamps(cards);
  return {
    format_version: DELETION_REGISTRY_FORMAT_VERSION,
    paper: structuredClone(paper),
    questions: structuredClone(removedQuestions),
    paper_links: structuredClone(links),
    cards: structuredClone(cards),
    deleted_at: deletedAt,
    source_version: sourceVersion,
  };
}

export function parseDeletionRegistry(raw: string): DeletionRegistryParse {
  const text = stripBom(raw).trim();
  if (!text) return { records: [], errors: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { records: [], errors: [t("deletion_registry.json 解析失败：{error}", { error: error instanceof Error ? error.message : String(error) })] };
  }
  if (!isRecord(value) || value.format_version !== DELETION_REGISTRY_FORMAT_VERSION || !Array.isArray(value.records)) {
    return { records: [], errors: [t("deletion_registry.json 是较新或无效格式，插件不会覆盖它")] };
  }
  const records: DeletedPaperRecord[] = [];
  const errors: string[] = [];
  value.records.forEach((entry, index) => {
    if (!isRecord(entry) || entry.format_version !== DELETION_REGISTRY_FORMAT_VERSION
      || !isPaper(entry.paper) || !Array.isArray(entry.questions) || !entry.questions.every(isQuestion)
      || !Array.isArray(entry.paper_links) || !entry.paper_links.every(isPaperLink)
      || !Array.isArray(entry.cards) || !entry.cards.every(isCard)
      || !nonEmptyString(entry.deleted_at) || typeof entry.source_version !== "string"
      || !(entry.restored_at === undefined || isCardTimestamp(entry.restored_at))) {
      errors.push(t("deletion_registry.json 第 {index} 条记录无效，已跳过", { index: index + 1 }));
      return;
    }
    records.push(entry as unknown as DeletedPaperRecord);
  });
  return { records, errors };
}

function serializeDeletionRegistry(records: DeletedPaperRecord[]): DeletionRegistry {
  return { format_version: DELETION_REGISTRY_FORMAT_VERSION, records };
}

export function serializeDeletionRegistryText(records: DeletedPaperRecord[]): string {
  return JSON.stringify(serializeDeletionRegistry(records), null, 2) + "\n";
}

/** 与备份导入同一口径：整条记录一致才算相同。 */
function compareRows<T>(rows: T[], find: (row: T) => T | undefined, id: (row: T) => string) {
  const plan: RestoreEntityPlan = { added: 0, unchanged: 0, conflicts: [] };
  const pairs: { current: T; deleted: T }[] = [];
  for (const row of rows) {
    const current = find(row);
    if (!current) plan.added += 1;
    else if (sameJson(current, row)) plan.unchanged += 1;
    else {
      plan.conflicts.push(id(row));
      pairs.push({ current, deleted: row });
    }
  }
  return { plan, pairs };
}

export function planDeletedPaperRestore(
  state: NotebookState, record: DeletedPaperRecord, source: string | null, sourceMatch: SourceMatch | null = null,
): DeletedPaperRestorePlan {
  const messages: string[] = [];
  const ready = source !== null;
  if (!ready) messages.push(t("原卷还没有恢复到登记路径"));
  else if (record.paper.import_key && !source.includes(record.paper.import_key)
    && /---\r?\n[\s\S]*?source_hash:/.test(source)) {
    messages.push(t("原卷内容标识与登记不一致，请先核对文件"));
  }

  const pathOwner = state.papers.find(item => item.id !== record.paper.id
    && (item.path === record.paper.path || item.nb_path === record.paper.nb_path));
  if (pathOwner) messages.push(t("恢复路径已被「{title}」占用", { title: pathOwner.title }));

  const stemOwner = record.questions.filter(question => state.questions.some(item =>
    item.qid !== question.qid && item.stem_key === question.stem_key
    && questionKey(item.stem, item.options) === questionKey(question.stem, question.options)));
  if (stemOwner.length) messages.push(t("{count} 道题的题干指纹已被其他题目占用", { count: stemOwner.length }));

  const ids = new Set([...state.questions.map(item => item.qid), ...record.questions.map(item => item.qid)]);
  const missingLinkQids = record.paper_links.filter(link => !ids.has(link.qid));
  if (missingLinkQids.length) messages.push(t("{count} 条关联引用的题目缺失，需先恢复包含该共享题的试卷", { count: missingLinkQids.length }));

  const paper = compareRows([record.paper], row => state.papers.find(item => item.id === row.id), row => row.id);
  const questions = compareRows(record.questions, row => state.questions.find(item => item.qid === row.qid), row => row.qid);
  const paperLinks = compareRows(record.paper_links,
    row => state.paper_links.find(item => item.paper_id === row.paper_id && item.qid === row.qid), row => row.qid);
  const cards = compareRows(record.cards, row => state.cards.find(item => item.qid === row.qid), row => row.qid);
  // 同一卷子编号下已是另一份内容时，不能把缺失的旧题混进去。
  if (paper.pairs.length && (questions.plan.added || paperLinks.plan.added)) {
    messages.push(t("当前卷子「{title}」与删除前不同且缺少部分原题，清理当前卷子后才能恢复", { title: paper.pairs[0].current.title }));
  }

  const differences: RestoreDifference[] = [
    ...paper.pairs.map(pair => ({ kind: "paper" as const, ...pair })),
    ...questions.pairs.map(pair => ({ kind: "question" as const, ...pair })),
    ...paperLinks.pairs.map(pair => ({ kind: "paper_link" as const, ...pair })),
    ...cards.pairs.map(pair => ({ kind: "card" as const, ...pair })),
  ];
  const valid = !messages.length && !differences.length && !sourceMatch;
  let error = messages.join(t("；"));
  if (!error && differences.length) error = t("{count} 处内容与删除前不同，请查看差异后恢复", { count: differences.length });
  if (!error && sourceMatch) error = t("无法自动确认原卷，请核对后恢复");
  return {
    valid,
    ready,
    error,
    messages,
    differences,
    sourceMatch,
    version: hash16(JSON.stringify([differences, sourceMatch, sourceMatch && source])),
    paper: paper.plan,
    questions: questions.plan,
    paper_links: paperLinks.plan,
    cards: cards.plan,
  };
}

function unused<T>(rows: T[], applied: T[]): T[] {
  return rows.filter(row => !applied.some(item => sameJson(item, row)));
}

export function applyDeletedPaperRestore(
  state: NotebookState, record: DeletedPaperRecord, plan: DeletedPaperRestorePlan,
  restoredAt: string, choice?: RestoreChoice,
) {
  if (plan.messages.length || (!plan.valid && !choice)) throw new Error(plan.error || t("恢复预检未通过"));
  if (choice && choice.version !== plan.version) throw new Error(t("恢复内容已变化，请关闭弹窗后重新查看差异"));

  const missingQuestions = record.questions.filter(question => !state.questions.some(item => item.qid === question.qid));
  const missingLinks = record.paper_links.filter(link =>
    !state.paper_links.some(item => item.paper_id === link.paper_id && item.qid === link.qid));
  const questions = [...state.questions, ...structuredClone(missingQuestions)];
  const replacedCards = choice?.useDeletedProgress
    ? state.cards.filter(card => plan.cards.conflicts.includes(card.qid))
    : [];
  const deletedCards = new Map(record.cards.map(card => [card.qid, card]));
  const missingCards = record.cards.filter(card => questions.some(item => item.qid === card.qid)
    && !state.cards.some(item => item.qid === card.qid));
  const next: NotebookState = {
    ...state,
    papers: state.papers.some(item => item.id === record.paper.id)
      ? state.papers
      : [...state.papers, structuredClone(record.paper)],
    questions,
    paper_links: [...state.paper_links, ...structuredClone(missingLinks)],
    cards: [
      ...state.cards.map(card => replacedCards.includes(card) ? structuredClone(deletedCards.get(card.qid)!) : card),
      ...structuredClone(missingCards),
    ],
  };

  const leftover: DeletedPaperRecord = {
    ...record,
    questions: unused(record.questions, next.questions),
    paper_links: unused(record.paper_links, next.paper_links),
    cards: unused([...record.cards, ...replacedCards], next.cards),
    restored_at: restoredAt,
  };
  const everythingApplied = !unused([record.paper], next.papers).length
    && !leftover.questions.length && !leftover.paper_links.length && !leftover.cards.length;
  return {
    next,
    leftover: everythingApplied ? null : leftover,
    replacedCards: replacedCards.length,
    paper: plan.paper,
    questions: plan.questions,
    paper_links: plan.paper_links,
    cards: plan.cards,
  };
}
