import type { Attempt, Card, NotebookState, Paper, PaperLink, Question } from "../types";
import { t } from "../i18n";
import { assertCardTimestamps, hash16, isCardTimestamp, stripBom, withoutOneSidedBasis } from "../utils";
import type { DeletedPaperRecord } from "./deletion-recovery";

export const IMPORT_REGISTRY_FORMAT_VERSION = 1;

export interface ImportUndoRecord {
  format_version: number;
  import_id: string;
  created_at: string;
  source_version: string;
  paper: Paper;
  paper_links: PaperLink[];
  new_question_ids: string[];
  affected_question_ids: string[];
  attempt_ids: string[];
  /** 本次导入暂存的待评作答 id；旧登记可能没有该字段 */
  pending_ids?: string[];
  /** 导入后新题的快照；旧登记可能没有该字段 */
  question_snapshot?: Question[];
  before_cards: Card[];
  before_causes: Record<string, string[]>;
  after_cards: Card[];
  after_causes: Record<string, string[]>;
  after_attempts: Attempt[];
  source_path: string;
  source_before: string | null;
  source_after: string;
  notebook_path: string;
  notebook_after: string;
}

/** 撤销后保留的作答依据，只用于解释历史，无权恢复或删除任何内容。 */
export interface UndoneImport {
  import_id: string;
  paper_id: string;
  attempt_ids: string[];
  undone_at: string;
}

export interface ImportRegistry {
  format_version: number;
  records: ImportUndoRecord[];
  undone?: UndoneImport[];
}

export interface ImportRegistryParse {
  records: ImportUndoRecord[];
  undone: UndoneImport[];
  errors: string[];
}

export type ImportFileAction = "keep" | "restore" | "remove";

export interface ImportUndoFilePlan {
  action: ImportFileAction;
  valid: boolean;
  message: string;
}

export interface ImportUndoPlan {
  valid: boolean;
  ready: boolean;
  error: string;
  messages: string[];
  papers: number;
  links: number;
  questions: number;
  cards: number;
  causes: number;
  attempts_kept: number;
  source: ImportUndoFilePlan;
  notebook: ImportUndoFilePlan;
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPaper(value: unknown): value is Paper {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.id) && nonEmptyString(value.title) && nonEmptyString(value.path)
    && nonEmptyString(value.nb_path) && nonEmptyString(value.created_at);
}

function isPaperLink(value: unknown): value is PaperLink {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.paper_id) && nonEmptyString(value.qid) && Number.isInteger(value.order)
    && nonEmptyString(value.local_block_id);
}

export const matchesIgnoringUpdatedAt = (a: string | null, b: string | null): boolean => {
  if (a === null || b === null) return a === b;
  const strip = (text: string) => text.replace(/^updated_at:.*$/m, "");
  return strip(a) === strip(b);
};

function isCard(value: unknown): value is Card {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.qid) && nonEmptyString(value.status) && typeof value.in_notebook === "boolean"
    && typeof value.is_leech === "boolean" && typeof value.last_student_answer === "string"
    && isRecord(value.schedule) && isCardTimestamp(value.cleared_at)
    && isCardTimestamp(value.mastered_at) && isCardTimestamp(value.archived_at);
}

function isAttempt(value: unknown): value is Attempt {
  if (!isRecord(value)) return false;
  return nonEmptyString(value.attempt_id) && nonEmptyString(value.qid) && nonEmptyString(value.timestamp)
    && nonEmptyString(value.scene) && nonEmptyString(value.judge_mode) && nonEmptyString(value.paper_id)
    && nonEmptyString(value.source_ref) && typeof value.student_answer === "string"
    && typeof value.is_correct === "boolean" && typeof value.action_taken === "string"
    && (value.due_after === null || nonEmptyString(value.due_after)) && Array.isArray(value.tags);
}

function isCauses(value: unknown): value is Record<string, string[]> {
  if (!isRecord(value)) return false;
  return Object.values(value).every(rows => Array.isArray(rows) && rows.every(row => typeof row === "string"));
}

export function createImportUndoRecord(
  before: NotebookState,
  after: NotebookState,
  options: {
    paper: Paper;
    newQuestionIds: string[];
    affectedQuestionIds: string[];
    attempts: Attempt[];
    pendingIds?: string[];
    sourcePath: string;
    sourceBefore: string | null;
    sourceAfter: string;
    notebookAfter: string;
    createdAt: string;
    sourceVersion: string;
    importId: string;
  },
): ImportUndoRecord {
  const qids = new Set(options.affectedQuestionIds);
  const attemptIds = new Set(options.attempts.map(item => item.attempt_id));
  // 写入登记前先校验时间戳，避免坏数据锁死后续撤销操作
  assertCardTimestamps(before.cards.filter(card => qids.has(card.qid)));
  assertCardTimestamps(after.cards.filter(card => qids.has(card.qid)));
  return {
    format_version: IMPORT_REGISTRY_FORMAT_VERSION,
    import_id: options.importId,
    created_at: options.createdAt,
    source_version: options.sourceVersion,
    paper: structuredClone(options.paper),
    paper_links: structuredClone(after.paper_links.filter(link => link.paper_id === options.paper.id)),
    new_question_ids: [...options.newQuestionIds],
    affected_question_ids: [...qids],
    attempt_ids: [...attemptIds],
    pending_ids: [...(options.pendingIds ?? [])],
    question_snapshot: structuredClone(after.questions.filter(question => options.newQuestionIds.includes(question.qid))),
    before_cards: structuredClone(before.cards.filter(card => qids.has(card.qid))),
    before_causes: Object.fromEntries(Object.entries(before.knowledge.causes)
      .filter(([attemptId]) => attemptIds.has(attemptId))),
    after_cards: structuredClone(after.cards.filter(card => qids.has(card.qid))),
    after_causes: Object.fromEntries(Object.entries(after.knowledge.causes)
      .filter(([attemptId]) => attemptIds.has(attemptId))),
    after_attempts: structuredClone(options.attempts),
    source_path: options.sourcePath,
    source_before: options.sourceBefore === null ? null : options.sourceBefore,
    source_after: options.sourceAfter,
    notebook_path: options.paper.nb_path,
    notebook_after: options.notebookAfter,
  };
}

export function isUndoneImport(value: unknown): value is UndoneImport {
  return isRecord(value) && nonEmptyString(value.import_id) && nonEmptyString(value.paper_id)
    && nonEmptyString(value.undone_at) && Array.isArray(value.attempt_ids)
    && value.attempt_ids.every(nonEmptyString);
}

export function parseImportRegistry(raw: string): ImportRegistryParse {
  const text = stripBom(raw).trim();
  if (!text) return { records: [], undone: [], errors: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { records: [], undone: [], errors: [t("import_registry.json 解析失败：{error}", { error: error instanceof Error ? error.message : String(error) })] };
  }
  if (!isRecord(value) || value.format_version !== IMPORT_REGISTRY_FORMAT_VERSION || !Array.isArray(value.records)) {
    return { records: [], undone: [], errors: [t("import_registry.json 是较新或无效格式，插件不会覆盖它")] };
  }
  const records: ImportUndoRecord[] = [];
  const errors: string[] = [];
  const undone: UndoneImport[] = [];
  const undoneValue = value.undone ?? [];
  if (Array.isArray(undoneValue)) {
    undoneValue.forEach((entry, index) => {
      if (!isUndoneImport(entry)) {
        errors.push(t("import_registry.json 第 {index} 条记录无效，已跳过", { index: index + 1 }));
        return;
      }
      undone.push(entry);
    });
  } else {
    errors.push(t("import_registry.json 第 {index} 条记录无效，已跳过", { index: 1 }));
  }
  value.records.forEach((entry, index) => {
    if (!isRecord(entry) || entry.format_version !== IMPORT_REGISTRY_FORMAT_VERSION
      || !nonEmptyString(entry.import_id) || !nonEmptyString(entry.created_at) || typeof entry.source_version !== "string"
      || !isPaper(entry.paper) || !Array.isArray(entry.paper_links) || !entry.paper_links.every(isPaperLink)
      || !Array.isArray(entry.new_question_ids) || !entry.new_question_ids.every(nonEmptyString)
      || !Array.isArray(entry.affected_question_ids) || !entry.affected_question_ids.every(nonEmptyString)
      || !Array.isArray(entry.attempt_ids) || !entry.attempt_ids.every(nonEmptyString)
      || (entry.pending_ids !== undefined && (!Array.isArray(entry.pending_ids) || !entry.pending_ids.every(nonEmptyString)))
      || !Array.isArray(entry.before_cards) || !entry.before_cards.every(isCard)
      || !isCauses(entry.before_causes)
      || !Array.isArray(entry.after_cards) || !entry.after_cards.every(isCard)
      || !isCauses(entry.after_causes)
      || !Array.isArray(entry.after_attempts) || !entry.after_attempts.every(isAttempt)
      || !nonEmptyString(entry.source_path) || (entry.source_before !== null && typeof entry.source_before !== "string")
      || typeof entry.source_after !== "string" || !nonEmptyString(entry.notebook_path)
      || typeof entry.notebook_after !== "string") {
      errors.push(t("import_registry.json 第 {index} 条记录无效，已跳过", { index: index + 1 }));
      return;
    }
    if (entry.question_snapshot !== undefined
      && (!Array.isArray(entry.question_snapshot)
        || !entry.question_snapshot.every(item => isRecord(item) && typeof item.qid === "string"))) {
      errors.push(t("import_registry.json 第 {index} 条记录无效，已跳过", { index: index + 1 }));
      return;
    }
    records.push(entry as unknown as ImportUndoRecord);
  });
  return { records, undone, errors };
}

export function serializeImportRegistryText(records: ImportUndoRecord[], undone: UndoneImport[]): string {
  const registry: ImportRegistry = {
    format_version: IMPORT_REGISTRY_FORMAT_VERSION,
    records,
    ...(undone.length ? { undone } : {}),
  };
  return JSON.stringify(registry, null, 2) + "\n";
}

/** 保存日志中的文件操作必须能被对应登记记录解释，否则拒绝自动恢复。 */
export function authorizesFileActions(
  records: ImportUndoRecord[], importId: string | undefined,
  actions: { path: string; before: string; content: string | null }[],
): boolean {
  const record = records.find(item => item.import_id === importId);
  if (!record) return false;
  return actions.every((action) => {
    if (action.path === record.source_path) {
      return action.before === hash16(record.source_after)
        && (action.content === null ? record.source_before === null : action.content === record.source_before);
    }
    if (action.path === record.notebook_path) {
      return action.content === null && action.before === hash16(record.notebook_after);
    }
    return false;
  });
}

function filePlan(
  action: ImportFileAction,
  valid: boolean,
  message: string,
): ImportUndoFilePlan {
  return { action, valid, message };
}

export function planImportUndo(
  state: NotebookState,
  record: ImportUndoRecord,
  files: { source: string | null; notebook: string | null },
  deletions: DeletedPaperRecord[] = [],
  undoneImports: UndoneImport[] = [],
  records: ImportUndoRecord[] = [],
): ImportUndoPlan {
  const messages: string[] = [];
  const paper = state.papers.find(item => item.id === record.paper.id);
  const latest = records.filter(item => item.paper.id === record.paper.id).at(-1);
  if (!paper) messages.push(t("要撤销的卷子不在题库中"));
  else {
    const [a, b] = withoutOneSidedBasis(paper, record.paper);
    if (!sameJson(a, b) || (latest && latest.import_id !== record.import_id)) messages.push(t("卷子登记已变化，不能按旧快照撤销"));
  }

  const currentLinks = state.paper_links.filter(link => link.paper_id === record.paper.id);
  if (!sameJson(currentLinks, record.paper_links)) messages.push(t("卷题关联已变化，请刷新后重新操作"));

  const cardConflicts: string[] = [];
  const causeConflicts: string[] = [];
  const attemptConflicts: string[] = [];
  let cards = 0;
  let causes = 0;

  for (const afterCard of record.after_cards) {
    const current = state.cards.find(item => item.qid === afterCard.qid);
    if (!current || !sameJson(current, afterCard)) {
      cardConflicts.push(afterCard.qid);
      continue;
    }
    cards += 1;
  }
  // 使用受影响题目集合判断，避免漏掉导入后才新建的卡片
  if (state.cards.some(card => record.affected_question_ids.includes(card.qid)
    && !record.after_cards.some(item => item.qid === card.qid))) {
    cardConflicts.push(t("新增卡片"));
  }

  // 用导入后的题目快照检测用户改动，比按渲染结果比对更可靠
  const otherPaperQids = new Set(
    state.paper_links.filter(link => link.paper_id !== record.paper.id).map(link => link.qid),
  );
  for (const snapshot of record.question_snapshot ?? []) {
    const removable = record.new_question_ids.includes(snapshot.qid) && !otherPaperQids.has(snapshot.qid);
    if (!removable) continue;
    const current = state.questions.find(item => item.qid === snapshot.qid);
    // 仅标签变更（知识重命名/自动分类）不视为题目被修改
    if (current) {
      const { tags: _snapshotTags, ...snapshotRest } = snapshot;
      const { tags: _currentTags, ...currentRest } = current;
      if (!sameJson(currentRest, snapshotRest)) messages.push(t("题目在导入后已被修改，已阻止撤销"));
    }
  }

  // 撤销后 paper_id 会被复用且 attempts 只增不删，按同卷历史导入排除旧作答
  const batchIds = new Set(record.attempt_ids);
  const priorIds = new Set(
    undoneImports
      .filter(undone => undone.paper_id === record.paper.id && undone.import_id !== record.import_id)
      .flatMap(undone => undone.attempt_ids),
  );
  for (const previous of records) {
    if (previous.import_id === record.import_id) break;
    if (previous.paper.id !== record.paper.id) continue;
    for (const id of previous.attempt_ids) priorIds.add(id);
  }
  const firstBatchIndex = state.attempts.findIndex(attempt => batchIds.has(attempt.attempt_id));
  const hasNewerAttempt = state.attempts.some((attempt, index) => {
    if (attempt.paper_id !== record.paper.id) return false;
    if (batchIds.has(attempt.attempt_id)) return false;
    if ((record.pending_ids ?? []).includes(attempt.attempt_id)) return false;
    // 本批已出现在 attempts 中时，仅该位置之后的同卷作答才算新增
    if (firstBatchIndex >= 0) return index > firstBatchIndex;
    if (priorIds.has(attempt.attempt_id)) return false;
    if (record.paper_links.some(link => link.qid === attempt.qid)) return true;
    return !deletions.some(deletion => deletion.paper.id === record.paper.id
      && deletion.paper_links.some(link => link.paper_id === attempt.paper_id && link.qid === attempt.qid));
  });
  if (hasNewerAttempt) messages.push(t("导入后已有新的作答记录，已阻止撤销"));

  for (const [attemptId, afterCauses] of Object.entries(record.after_causes)) {
    const current = state.knowledge.causes[attemptId];
    if (!current || !sameJson(current, afterCauses)) causeConflicts.push(attemptId);
    else causes += 1;
  }
  for (const [attemptId, beforeCauses] of Object.entries(record.before_causes)) {
    if (!(attemptId in record.after_causes)) {
      const current = state.knowledge.causes[attemptId];
      if (!current || !sameJson(current, beforeCauses)) causeConflicts.push(attemptId);
      else causes += 1;
    }
  }

  const attemptsById = new Map(state.attempts.map(item => [item.attempt_id, item]));
  for (const attempt of record.after_attempts) {
    const current = attemptsById.get(attempt.attempt_id);
    if (!current || !sameJson(current, attempt)) attemptConflicts.push(attempt.attempt_id);
  }

  const pendingIds = record.pending_ids ?? [];
  const gradedPending = pendingIds.filter(id => attemptsById.has(id));
  if (gradedPending.length) messages.push(t("{count} 条待评作答已评定", { count: gradedPending.length }));
  // 撤销保留的题目仍被未恢复的删除卷依赖时，先要求恢复该卷。
  const unrestored = deletions.filter(item => !item.restored_at);
  const dependentQids = (record.new_question_ids ?? []).filter(qid =>
    !state.paper_links.some(link =>
      link.paper_id !== record.paper.id && link.qid === qid)
    && !unrestored.some(item => item.questions.some(question => question.qid === qid)));
  for (const deletion of unrestored) {
    const orders = deletion.paper_links.filter(link => dependentQids.includes(link.qid)).map(link => link.order);
    if (orders.length) {
      messages.push(t("「{title}」第 {orders} 题依赖本批题目，请先在删除恢复中恢复该卷", {
        title: deletion.paper.title, orders: orders.join(t("、")),
      }));
    }
  }

  const sourceMatchesBefore = files.source === record.source_before;
  const sourceMatchesAfter = files.source === record.source_after;
  const sourceAction: ImportFileAction = files.source === null
    ? "keep"
    : sourceMatchesBefore
      ? "keep"
      : sourceMatchesAfter
        ? record.source_before === null ? "remove" : "restore"
        : record.source_before === null
          ? "restore"
          : "keep";
  const source = filePlan(
    sourceAction,
    sourceAction === "keep" || sourceMatchesAfter,
    sourceAction === "keep" || sourceMatchesAfter ? "" : t("原卷已被修改，已阻止撤销"),
  );
  const notebookMatchesAfter = files.notebook === record.notebook_after;
  const notebookAction: ImportFileAction = files.notebook === null || !notebookMatchesAfter
    ? "keep"
    : "remove";
  const notebook = filePlan(
    notebookAction,
    files.notebook === null || notebookMatchesAfter,
    !files.notebook || notebookMatchesAfter ? "" : t("随卷错题本已被修改，已阻止撤销"),
  );
  if (!source.valid) messages.push(source.message);
  if (!notebook.valid) messages.push(notebook.message);
  if (cardConflicts.length) messages.push(t("{count} 条复习计划在导入后已变化", { count: cardConflicts.length }));
  if (causeConflicts.length) messages.push(t("{count} 条错因在导入后已变化", { count: causeConflicts.length }));
  if (attemptConflicts.length) messages.push(t("{count} 条导入作答已变化", { count: attemptConflicts.length }));

  const valid = !messages.length;
  return {
    valid,
    ready: Boolean(paper),
    error: valid ? "" : messages.filter(Boolean).join(t("；")) || t("撤销预检未通过"),
    messages,
    papers: paper ? 1 : 0,
    links: currentLinks.length,
    questions: record.new_question_ids.length,
    cards,
    causes,
    attempts_kept: record.after_attempts.length,
    source,
    notebook,
  };
}

export function applyImportUndo(
  state: NotebookState,
  record: ImportUndoRecord,
  plan = planImportUndo(state, record, { source: null, notebook: null }),
): NotebookState {
  if (!plan.valid) throw new Error(plan.error || t("撤销预检未通过"));
  const affected = new Set(record.affected_question_ids);
  const next: NotebookState = structuredClone(state);
  next.papers = next.papers.filter(item => item.id !== record.paper.id);
  next.paper_links = next.paper_links.filter(link => link.paper_id !== record.paper.id);
  next.cards = next.cards.filter(card => !affected.has(card.qid));
  const pendingIds = new Set(record.pending_ids ?? []);
  next.pending_reviews = next.pending_reviews.filter(item => !pendingIds.has(item.attempt_id));
  for (const card of record.before_cards) next.cards.push(structuredClone(card));
  next.cards = next.cards.filter((card, index, rows) =>
    rows.findIndex(item => item.qid === card.qid) === index);

  for (const qid of record.new_question_ids) {
    const hasOtherLink = next.paper_links.some(link => link.qid === qid);
    if (!hasOtherLink) next.questions = next.questions.filter(item => item.qid !== qid);
  }

  next.knowledge = { ...next.knowledge, causes: { ...next.knowledge.causes } };
  for (const attemptId of Object.keys(record.after_causes)) delete next.knowledge.causes[attemptId];
  for (const [attemptId, values] of Object.entries(record.before_causes)) {
    next.knowledge.causes[attemptId] = structuredClone(values);
  }
  return next;
}
