import type { Card, NotebookState, Paper, PaperLink, Question } from "../types";
import { t } from "../i18n";
import { stripBom } from "../utils";

export const DELETION_REGISTRY_FORMAT_VERSION = 1;

export interface DeletedPaperRecord {
  format_version: number;
  paper: Paper;
  questions: Question[];
  paper_links: PaperLink[];
  cards: Card[];
  deleted_at: string;
  source_version: string;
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

export interface DeletedPaperRestorePlan {
  valid: boolean;
  ready: boolean;
  error: string;
  messages: string[];
  paper: RestoreEntityPlan;
  questions: RestoreEntityPlan;
  paper_links: RestoreEntityPlan;
  cards: RestoreEntityPlan;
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

function optionalTimestamp(value: unknown): boolean {
  return value === null || value === undefined || typeof value === "string";
}

function isCard(value: unknown): value is Card {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.qid) && nonEmptyString(value.status) && typeof value.in_notebook === "boolean"
    && typeof value.is_leech === "boolean" && typeof value.last_student_answer === "string"
    && isRecord(value.schedule)
    && optionalTimestamp(value.cleared_at)
    && optionalTimestamp(value.mastered_at)
    && optionalTimestamp(value.archived_at);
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
  return {
    format_version: DELETION_REGISTRY_FORMAT_VERSION,
    paper: structuredClone(paper),
    questions: structuredClone(removedQuestions),
    paper_links: structuredClone(links),
    cards: structuredClone(state.cards.filter(card => removedQids.has(card.qid))),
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
      || !nonEmptyString(entry.deleted_at) || typeof entry.source_version !== "string") {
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

function entityPlan<T>(rows: T[], find: (row: T) => { current?: T } ): RestoreEntityPlan {
  const plan: RestoreEntityPlan = { added: 0, unchanged: 0, conflicts: [] };
  for (const row of rows) {
    const current = find(row).current;
    if (!current) plan.added += 1;
    else if (sameJson(current, row)) plan.unchanged += 1;
  }
  return plan;
}

/** 题号和知识点可以不同。判分内容或解析变了，沿用当前题目会丢掉删除前的版本。 */
function sameQuestionContent(current: Question, snapshot: Question): boolean {
  const content = (question: Question) =>
    [question.stem_key, question.type, question.options, question.answer, question.explain];
  return sameJson(content(current), content(snapshot));
}

export function planDeletedPaperRestore(
  state: NotebookState, record: DeletedPaperRecord, source: string | null,
): DeletedPaperRestorePlan {
  const messages: string[] = [];
  let sourceHashOk = true;
  const ready = source !== null;
  if (!ready) messages.push(t("原卷还没有恢复到登记路径"));
  else if (record.paper.import_key && !source.includes(record.paper.import_key)
    && /---\r?\n[\s\S]*?source_hash:/.test(source)) {
    sourceHashOk = false;
    messages.push(t("原卷内容标识与登记不一致，请先核对文件"));
  }

  const existingPaper = state.papers.find(item => item.id === record.paper.id);
  if (existingPaper && !sameJson(existingPaper, record.paper)) {
    messages.push(t("同一卷子 ID 的当前登记不同，不能覆盖"));
  }
  const pathOwner = state.papers.find(item => item.id !== record.paper.id
    && (item.path === record.paper.path || item.nb_path === record.paper.nb_path));
  if (pathOwner) messages.push(t("恢复路径已被「{title}」占用", { title: pathOwner.title }));

  const stemOwner = record.questions.filter(question => state.questions.some(item =>
    item.qid !== question.qid && item.stem_key === question.stem_key));
  if (stemOwner.length) messages.push(t("{count} 道题的题干指纹已被其他题目占用", { count: stemOwner.length }));

  const ids = new Set([...state.questions.map(item => item.qid), ...record.questions.map(item => item.qid)]);
  const missingLinkQids = record.paper_links.filter(link => !ids.has(link.qid));
  if (missingLinkQids.length) messages.push(t("{count} 条关联引用的题目缺失，需先恢复包含该共享题的试卷", { count: missingLinkQids.length }));

  const paper = entityPlan([record.paper], row => ({ current: existingPaper }));
  const questions = entityPlan(record.questions, row => ({
    current: state.questions.find(item => item.qid === row.qid),
  }));
  const changed = state.questions.filter(current => record.questions.some(question =>
    question.qid === current.qid && !sameQuestionContent(current, question)));
  questions.conflicts = changed.map(question => question.qid);
  if (changed.length) {
    messages.push(t("题目 {numbers} 的题干、题型、选项、答案或解析与删除前不同，改回后才能恢复（删除前内容见 deletion_registry.json）", {
      numbers: changed.map(question => `#${question.question_no}`).join(t("、")),
    }));
  }
  const paperLinks = entityPlan(record.paper_links, row => ({
    current: state.paper_links.find(item => item.paper_id === row.paper_id && item.qid === row.qid),
  }));
  const cards = entityPlan(record.cards, row => ({ current: state.cards.find(item => item.qid === row.qid) }));
  const conflicts = [paper, questions, paperLinks, cards].flatMap(item => item.conflicts);
  const valid = ready && sourceHashOk && !pathOwner && !stemOwner.length
    && !existingPaperConflict(existingPaper, record.paper)
    && conflicts.length === 0 && missingLinkQids.length === 0;
  return {
    valid,
    ready,
    error: valid ? "" : messages.join(t("；")) || t("恢复预检未通过"),
    messages,
    paper,
    questions,
    paper_links: paperLinks,
    cards,
  };
}

function existingPaperConflict(current: Paper | undefined, record: Paper): boolean {
  return Boolean(current && !sameJson(current, record));
}

export function applyDeletedPaperRestore(
  state: NotebookState, record: DeletedPaperRecord, plan = planDeletedPaperRestore(state, record, null),
): { next: NotebookState; paper: RestoreEntityPlan; questions: RestoreEntityPlan; paper_links: RestoreEntityPlan; cards: RestoreEntityPlan } {
  if (!plan.valid) throw new Error(plan.error || t("恢复预检未通过"));
  const paperExists = state.papers.some(item => item.id === record.paper.id);
  const next: NotebookState = {
    ...state,
    papers: paperExists ? state.papers : [...state.papers, structuredClone(record.paper)],
    questions: [...state.questions, ...record.questions
      .filter(question => !state.questions.some(item => item.qid === question.qid))
      .map(question => structuredClone(question))],
    paper_links: [...state.paper_links, ...record.paper_links
      .filter(link => !state.paper_links.some(item => item.paper_id === link.paper_id && item.qid === link.qid))
      .map(link => structuredClone(link))],
    cards: [...state.cards, ...record.cards
      .filter(card => !state.cards.some(item => item.qid === card.qid))
      .map(card => structuredClone(card))],
  };
  return { next, paper: plan.paper, questions: plan.questions, paper_links: plan.paper_links, cards: plan.cards };
}
