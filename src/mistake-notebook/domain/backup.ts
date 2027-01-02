import { withoutOneSidedBasis } from "../utils";
import type {
  Attempt,
  Card,
  DailyRecord,
  Knowledge,
  KnowledgeNote,
  KnowledgeTopic,
  NotebookState,
  Paper,
  PaperLink,
  PendingReview,
  PracticePackage,
  Question,
  ReviewConfig,
  RoundLog,
} from "../types";
import { t } from "../i18n";
import { cleanFolder, dayKey, stripBom } from "../utils";
import { applyCorrect, applyWrong, createWrongCard } from "./scheduler";
import { questionKey } from "./question-identity";
import { type DeletedPaperRecord, parseDeletionRegistry, serializeDeletionRegistryText } from "./deletion-recovery";
import { isUndoneImport, type UndoneImport } from "./import-undo";
import { buildRestorationSourceIndex } from "./reconciliation";

export const BACKUP_KIND = "mistake-notebook-backup";
export const BACKUP_FORMAT_VERSION = 2;
const BACKUP_STALE_DAYS = 90;

export type BackupAssetRole = "paper" | "notebook" | "topic_note" | "practice_student" | "practice_answer";

export interface BackupAsset {
  role: BackupAssetRole;
  owner_id: string;
  path: string;
  content: string | null;
}

function validateBackupAssets(assets: BackupAsset[]): void {
  const seen = new Map<string, BackupAsset>();
  for (const asset of assets) {
    if (asset.content === null) continue;
    const key = asset.path.toLowerCase();
    const previous = seen.get(key);
    if (previous === undefined) {
      seen.set(key, asset);
      continue;
    }
    if (previous.content !== asset.content) throw new Error(t("备份中同一文件有两份不同内容：{path}", { path: asset.path }));
    if (previous.role !== asset.role || previous.owner_id !== asset.owner_id) throw new Error(t("备份中同一文件角色冲突：{path}", { path: asset.path }));
  }
}

export interface BackupData {
  papers: Paper[];
  questions: Question[];
  paper_links: PaperLink[];
  cards: Card[];
  knowledge: Knowledge;
  attempts: Attempt[];
  rounds: RoundLog[];
  daily_log: Record<string, DailyRecord>;
  config: ReviewConfig;
  practice_packages: PracticePackage[];
  pending_reviews: PendingReview[];
  deletion_records: DeletedPaperRecord[];
  undone_imports: UndoneImport[];
}

export interface BackupEnvelope {
  kind: typeof BACKUP_KIND;
  format_version: number;
  exported_at: string;
  source_version?: string;
  counts: Record<string, number>;
  data: BackupData;
  assets: BackupAsset[];
}

export type BackupEntityKey =
  | "papers" | "questions" | "paper_links" | "cards" | "attempts" | "rounds"
  | "topics" | "notes" | "causes" | "config" | "practice_packages" | "pending_reviews"
  | "deletion_records" | "undone_imports";

export interface BackupImportStatus {
  added: number;
  unchanged: number;
  conflicts: number;
  invalid: number;
}

export interface BackupImportPlan {
  valid: boolean;
  error?: string;
  exportedAt: string;
  formatVersion: number;
  sourceVersion: string;
  ageDays: number;
  stale: boolean;
  counts: Record<BackupEntityKey | "assets", BackupImportStatus>;
  selection: BackupImportSelection;
  messages: string[];
  deletionRecords: DeletedPaperRecord[];
  undoneImports: UndoneImport[];
  /** 来源被拒后仍有合法错答时，用留下的作答重算的复习卡。只替换本次新增的卡。 */
  cardAdjustments?: Card[];
}

export interface BackupImportSelection {
  papers: string[];
  questions: string[];
  paper_links: string[];
  cards: string[];
  attempts: string[];
  rounds: string[];
  topics: string[];
  notes: string[];
  causes: string[];
  practice_packages: string[];
  pending_reviews: string[];
  deletion_records: string[];
  undone_imports: string[];
  assets: string[];
}

export interface BackupImportInput {
  state: NotebookState;
  packages: PracticePackage[];
  backup: BackupEnvelope;
  files: Record<string, string | null>;
  deletionRecords: DeletedPaperRecord[];
  undoneImports: UndoneImport[];
}

export interface BackupImportResult {
  added: number;
  unchanged: number;
  conflicts: number;
  invalid: number;
  assetsCreated: number;
}

type Status = "added" | "unchanged" | "conflicts" | "invalid";

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function array<T>(value: unknown, message: string): T[] {
  if (!Array.isArray(value)) throw new Error(message);
  return value as T[];
}

function id(value: unknown, message: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(message);
  return value;
}

function validatePendingReview(raw: PendingReview, index: number): void {
  const fail = (field: string) => { throw new Error(t("待评作答第 {index} 条的 {field} 无效", { index: index + 1, field })); };
  if (typeof raw.attempt_id !== "string" || !raw.attempt_id.trim()) fail("attempt_id");
  if (typeof raw.qid !== "string" || !raw.qid.trim()) fail("qid");
  if (typeof raw.paper_id !== "string" || !raw.paper_id.trim()) fail("paper_id");
  if (typeof raw.timestamp !== "string" || Number.isNaN(new Date(raw.timestamp).getTime())) fail("timestamp");
  if (typeof raw.student_answer !== "string" || !raw.student_answer) fail("student_answer");
  if (!Array.isArray(raw.causes) || !raw.causes.every(item => typeof item === "string")) fail("causes");
  const basis = (raw as unknown as { basis?: unknown }).basis;
  if (basis !== undefined && basis !== null) {
    const item = basis;
    if (!isObject(item) || item.version !== 1 || typeof item.stem !== "string" || !Array.isArray(item.options)
      || typeof item.answer !== "string" || typeof item.explain !== "string" || !Array.isArray(item.tags)
      || !Number.isInteger(item.order)
      || !["single_choice", "fill_blank", "spelling", "subjective"].includes(String(item.type))) fail("basis");
  }
}

function backupPath(value: unknown): string {
  const path = id(value, t("备份资产路径无效"));
  if (cleanFolder(path) !== path || /[\u0000-\u001f\u007f:]/.test(path) || !/\.md$/i.test(path)) {
    throw new Error(t("备份资产路径无效"));
  }
  return path;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** 只用已经接纳的作答重放复习卡。正确作答在首错之前不建卡。 */
function cardFromAcceptedAttempts(attempts: Attempt[], config: ReviewConfig): Card | null {
  const ordered = [...attempts].sort((left, right) =>
    left.timestamp.localeCompare(right.timestamp) || left.attempt_id.localeCompare(right.attempt_id));
  let card: Card | null = null;
  for (const attempt of ordered) {
    const date = dayKey(attempt.timestamp);
    if (!card) {
      if (attempt.is_correct) continue;
      card = createWrongCard(attempt.qid, attempt.student_answer, config, date, attempt.timestamp).card;
      continue;
    }
    if (attempt.is_correct) applyCorrect(card, attempt.student_answer, config, date, attempt.timestamp);
    else applyWrong(card, attempt.student_answer, config, date, attempt.timestamp);
  }
  return card;
}

function status(): BackupImportStatus {
  return { added: 0, unchanged: 0, conflicts: 0, invalid: 0 };
}

function bump(counts: Record<BackupEntityKey | "assets", BackupImportStatus>, key: BackupEntityKey | "assets", value: Status): void {
  counts[key][value] += 1;
}

function emptySelection(): BackupImportSelection {
  return {
    papers: [], questions: [], paper_links: [], cards: [], attempts: [], rounds: [],
    topics: [], notes: [], causes: [], practice_packages: [], pending_reviews: [],
    deletion_records: [], undone_imports: [], assets: [],
  };
}

function assetStatus(current: string | null | undefined, backup: BackupAsset): Status {
  if (backup.content === null) return "invalid";
  if (current === null || current === undefined) return "added";
  return current === backup.content ? "unchanged" : "conflicts";
}

function addDays(timestamp: string, days: number): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) throw new Error(t("备份导出时间无效"));
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

export function backupCounts(data: BackupData): Record<string, number> {
  return {
    papers: data.papers.length,
    questions: data.questions.length,
    paper_links: data.paper_links.length,
    cards: data.cards.length,
    knowledge_topics: (data.knowledge.topics ?? []).length,
    knowledge_notes: (data.knowledge.notes ?? []).length,
    knowledge_causes: Object.keys(data.knowledge.causes).length,
    attempts: data.attempts.length,
    rounds: data.rounds.length,
    practice_packages: data.practice_packages.length,
    pending_reviews: data.pending_reviews.length,
    deletion_records: data.deletion_records.length,
    undone_imports: data.undone_imports.length,
    assets: 0,
  };
}

export function createBackupEnvelope(input: {
  state: NotebookState;
  packages: PracticePackage[];
  assets: BackupAsset[];
  deletionRecords?: DeletedPaperRecord[];
  undoneImports?: UndoneImport[];
  exportedAt: string;
  sourceVersion?: string;
}): BackupEnvelope {
  const data: BackupData = {
    papers: structuredClone(input.state.papers),
    questions: structuredClone(input.state.questions),
    paper_links: structuredClone(input.state.paper_links),
    cards: structuredClone(input.state.cards),
    knowledge: structuredClone(input.state.knowledge),
    attempts: structuredClone(input.state.attempts),
    rounds: structuredClone(input.state.rounds),
    daily_log: structuredClone(input.state.daily_log),
    config: structuredClone(input.state.config),
    practice_packages: structuredClone(input.packages),
    // 备份包含所有尚未评定的待评（含删卷后隐藏的），恢复卷子后仍可见。
    pending_reviews: structuredClone(input.state.pending_reviews),
    deletion_records: structuredClone(input.deletionRecords ?? []),
    undone_imports: structuredClone(input.undoneImports ?? []),
  };
  const counts = backupCounts(data);
  counts.assets = input.assets.length;
  validateBackupAssets(input.assets);
  return {
    kind: BACKUP_KIND,
    format_version: data.pending_reviews.length > 0 || data.deletion_records.length > 0 || data.undone_imports.length > 0 ? 2 : 1,
    exported_at: input.exportedAt,
    ...(input.sourceVersion ? { source_version: input.sourceVersion } : {}),
    counts,
    data,
    assets: structuredClone(input.assets),
  };
}

export function parseBackup(raw: string): BackupEnvelope {
  let value: unknown;
  try {
    value = JSON.parse(stripBom(String(raw || "")));
  } catch (error) {
    throw new Error(t("备份不是有效 JSON：{error}", { error: error instanceof Error ? error.message : String(error) }));
  }
  if (!isObject(value) || value.kind !== BACKUP_KIND) throw new Error(t("这不是错题本完整备份文件"));
  const version = Number(value.format_version);
  if (!Number.isInteger(version) || version < 1) throw new Error(t("备份格式版本无效"));
  if (version > BACKUP_FORMAT_VERSION) {
    throw new Error(t("备份格式 v{version} 较新，请先升级插件后再导入", { version }));
  }
  if (!isObject(value.data)) throw new Error(t("备份数据区块缺失"));
  const dataValue = value.data;
  const data: BackupData = {
    papers: array<Paper>(dataValue.papers, t("备份缺少卷子数组")),
    questions: array<Question>(dataValue.questions, t("备份缺少题目数组")),
    paper_links: array<PaperLink>(dataValue.paper_links, t("备份缺少卷题关联数组")),
    cards: array<Card>(dataValue.cards, t("备份缺少复习卡数组")),
    knowledge: isObject(dataValue.knowledge) ? dataValue.knowledge as unknown as Knowledge : { paths: [], causes: {} },
    attempts: array<Attempt>(dataValue.attempts, t("备份缺少作答数组")),
    rounds: array<RoundLog>(dataValue.rounds, t("备份缺少轮次数组")),
    daily_log: isObject(dataValue.daily_log) ? dataValue.daily_log as Record<string, DailyRecord> : {},
    config: isObject(dataValue.config) ? dataValue.config as unknown as ReviewConfig : {
      wrong_delay_days: 2, wrong_repeat_count: 2, right_delay_days: 5, right_repeat_count: 1, leech_threshold: 3,
    },
    practice_packages: array<PracticePackage>(dataValue.practice_packages ?? [], t("备份重练卷数组无效")),
    pending_reviews: array<PendingReview>(dataValue.pending_reviews ?? [], t("备份待评作答数组无效")),
    deletion_records: [],
    undone_imports: [],
  };
  const exportedAt = id(value.exported_at, t("备份缺少导出时间"));
  const date = new Date(exportedAt);
  if (Number.isNaN(date.getTime())) throw new Error(t("备份导出时间无效"));
  const assetValue = array<Record<string, unknown>>(value.assets ?? [], t("备份资产数组无效"));
  const assets: BackupAsset[] = assetValue.map(item => ({
    role: id(item?.role, t("备份资产缺少类型")) as BackupAssetRole,
    owner_id: id(item?.owner_id, t("备份资产缺少所属 ID")),
    path: backupPath(item?.path),
    content: item?.content === null ? null : String(item?.content ?? ""),
  }));
  validateBackupAssets(assets);
  const uniqueIds = (rows: unknown[], key: string, message: string) => {
    const seen = new Set<string>();
    for (const row of rows) {
      const rowId = id(isObject(row) ? row[key] : undefined, message);
      if (seen.has(rowId)) throw new Error(t("{message}（重复 ID：{id}）", { message, id: rowId }));
      seen.add(rowId);
    }
  };
  uniqueIds(data.papers, "id", t("卷子 ID 无效"));
  uniqueIds(data.questions, "qid", t("题目 ID 无效"));
  uniqueIds(data.cards, "qid", t("复习卡 ID 无效"));
  uniqueIds(data.attempts, "attempt_id", t("作答 ID 无效"));
  uniqueIds(data.rounds, "round_id", t("轮次 ID 无效"));
  uniqueIds(data.practice_packages, "id", t("重练卷 ID 无效"));
  uniqueIds(data.pending_reviews, "attempt_id", t("待评作答 ID 无效"));
  const topics = array<KnowledgeTopic>(data.knowledge.topics ?? [], t("知识点实体数组无效"));
  const notes = array<KnowledgeNote>(data.knowledge.notes ?? [], t("知识点登记数组无效"));
  uniqueIds(topics, "id", t("知识点 ID 无效"));
  uniqueIds(notes, "id", t("知识点登记 ID 无效"));
  data.pending_reviews.forEach((review, index) => validatePendingReview(review, index));
  const deletionRecords = array<DeletedPaperRecord>(dataValue.deletion_records ?? [], t("备份删除登记数组无效"));
  const registry = parseDeletionRegistry(serializeDeletionRegistryText(deletionRecords));
  if (registry.errors.length) throw new Error(registry.errors.join(t("；")));
  data.deletion_records = deletionRecords;
  const knownPaperIds = new Set([
    ...data.papers.map(paper => paper.id),
    ...deletionRecords.map(record => record.paper.id),
  ]);
  data.pending_reviews.forEach((review, index) => {
    if (!knownPaperIds.has(review.paper_id)) return;
    const linked = data.paper_links.some(link => link.paper_id === review.paper_id && link.qid === review.qid)
      || deletionRecords.some(record => record.paper.id === review.paper_id
        && record.paper_links.some(link => link.qid === review.qid));
    if (!linked) throw new Error(t("待评作答第 {index} 条的 {field} 无效", { index: index + 1, field: "qid" }));
  });
  const undoneImports = array<unknown>(dataValue.undone_imports ?? [], t("备份撤销保留记录数组无效"));
  if (!undoneImports.every(item => isUndoneImport(item))) throw new Error(t("备份撤销保留记录无效"));
  data.undone_imports = undoneImports as UndoneImport[];
  if (!isObject(value.counts)) throw new Error(t("备份计数区块缺失"));
  return {
    kind: BACKUP_KIND,
    format_version: version,
    exported_at: exportedAt,
    ...(typeof value.source_version === "string" ? { source_version: value.source_version } : {}),
    counts: value.counts as Record<string, number>,
    data,
    assets,
  };
}

export function planBackupImport(input: BackupImportInput): BackupImportPlan {
  const counts = {
    papers: status(), questions: status(), paper_links: status(), cards: status(), attempts: status(),
    rounds: status(), topics: status(), notes: status(), causes: status(), config: status(),
    practice_packages: status(), pending_reviews: status(),
    deletion_records: status(), undone_imports: status(), assets: status(),
  };
  const messages: string[] = [];
  const selection = emptySelection();
  const exportedAt = input.backup.exported_at;
  const ageMs = Math.max(0, Date.now() - new Date(exportedAt).getTime());
  const ageDays = Math.floor(ageMs / 86400000);
  const stale = ageDays >= BACKUP_STALE_DAYS;
  if (stale) messages.push(t("备份已导出 {days} 天；请先核对是否仍是想要的版本。", { days: ageDays }));

  const backupAssets = new Map<string, BackupAsset>();
  const assetPlan = new Map<string, Status>();
  const practiceAssets = new Map<string, BackupAsset[]>();
  for (const asset of input.backup.assets) {
    if (asset.role === "practice_student" || asset.role === "practice_answer") {
      const pair = practiceAssets.get(asset.owner_id) ?? [];
      pair.push(asset);
      practiceAssets.set(asset.owner_id, pair);
      continue;
    }
    const previous = backupAssets.get(asset.path);
    if (previous && previous.content !== asset.content) {
      assetPlan.set(asset.path, "conflicts");
      continue;
    }
    backupAssets.set(asset.path, asset);
    const value = assetStatus(input.files[asset.path], asset);
    assetPlan.set(asset.path, value);
  }

  // 同一卷可能有多条删除记录，只保留最新的 deleted_at。
  const currentDeletion = new Map<string, DeletedPaperRecord>();
  for (const item of input.deletionRecords) {
    const current = currentDeletion.get(item.paper.id);
    if (!current || item.deleted_at > current.deleted_at) currentDeletion.set(item.paper.id, item);
  }
  const addedDeletionRecords: DeletedPaperRecord[] = [];
  for (const record of input.backup.data.deletion_records) {
    const target = currentDeletion.get(record.paper.id);
    const skip = input.state.papers.some(item => item.id === record.paper.id)
      || (target !== undefined && target.deleted_at >= record.deleted_at);
    bump(counts, "deletion_records", skip ? "unchanged" : "added");
    if (!skip) {
      addedDeletionRecords.push(record);
      selection.deletion_records.push(record.paper.id);
    }
  }

  const currentAttempt = new Map(input.state.attempts.map(item => [item.attempt_id, item]));
  const incomingAttempts = new Map(input.backup.data.attempts.map(item => [item.attempt_id, item]));
  const targetUndoneIds = new Set(input.undoneImports.map(item => item.import_id));
  const addedUndoneImports: UndoneImport[] = [];
  for (const entry of input.backup.data.undone_imports) {
    if (targetUndoneIds.has(entry.import_id)) {
      bump(counts, "undone_imports", "unchanged");
      continue;
    }
    const valid = entry.attempt_ids.every(id => {
      const local = currentAttempt.get(id);
      const incoming = incomingAttempts.get(id);
      return (local || incoming) && (!local || local.paper_id === entry.paper_id)
        && (!incoming || incoming.paper_id === entry.paper_id);
    });
    if (!valid) {
      bump(counts, "undone_imports", "invalid");
      continue;
    }
    bump(counts, "undone_imports", "added");
    targetUndoneIds.add(entry.import_id);
    addedUndoneImports.push(entry);
    selection.undone_imports.push(entry.import_id);
  }

  const currentPaper = new Map(input.state.papers.map(item => [item.id, item]));
  const paperOk = new Map<string, boolean>();
  for (const paper of input.backup.data.papers) {
    const current = currentPaper.get(paper.id);
    if (current) {
      const [a, b] = withoutOneSidedBasis(current, paper);
      const value = same(a, b) ? "unchanged" : "conflicts";
      bump(counts, "papers", value);
      paperOk.set(paper.id, value !== "conflicts");
      continue;
      continue;
    }
    const paperAsset = assetStatusFor(backupAssets, assetPlan, "paper", paper.id, paper.path);
    const notebookAsset = assetStatusFor(backupAssets, assetPlan, "notebook", paper.id, paper.nb_path);
    const ready = paperAsset !== "conflicts" && paperAsset !== "invalid"
      && notebookAsset !== "conflicts" && notebookAsset !== "invalid";
    const value = ready ? "added" : paperAsset === "conflicts" || notebookAsset === "conflicts" ? "conflicts" : "invalid";
    bump(counts, "papers", value);
    paperOk.set(paper.id, value === "added");
    if (value === "added") selection.papers.push(paper.id);
  }

  const currentQuestion = new Map(input.state.questions.map(item => [item.qid, item]));
  const questionOk = new Map<string, boolean>();
  for (const question of input.backup.data.questions) {
    const current = currentQuestion.get(question.qid);
    if (current) {
      const value = same(current, question) ? "unchanged" : "conflicts";
      bump(counts, "questions", value);
      questionOk.set(question.qid, value !== "conflicts");
      continue;
    }
    const duplicateStem = input.state.questions.some(item => item.qid !== question.qid
      && item.stem_key === question.stem_key
      && questionKey(item.stem, item.options) === questionKey(question.stem, question.options));
    const requiredPapers = input.backup.data.paper_links
      .filter(link => link.qid === question.qid).map(link => link.paper_id);
    const papersReady = requiredPapers.every(paperId => paperOk.get(paperId) === true);
    const value = duplicateStem || !papersReady ? duplicateStem ? "conflicts" : "invalid" : "added";
    bump(counts, "questions", value);
    questionOk.set(question.qid, value === "added");
    if (value === "added") selection.questions.push(question.qid);
  }

  const currentLink = new Map(input.state.paper_links.map(item => [JSON.stringify([item.paper_id, item.qid]), item]));
  // 已接受的关联（存在且未变更，或新增就绪），活跃作答必须引用其中之一。
  const validLinks = new Set<string>();
  for (const link of input.backup.data.paper_links) {
    const key = JSON.stringify([link.paper_id, link.qid]);
    const current = currentLink.get(key);
    if (current) {
      const value = same(current, link) ? "unchanged" : "conflicts";
      bump(counts, "paper_links", value);
      if (value === "unchanged") validLinks.add(key);
      continue;
    }
    const ready = paperOk.get(link.paper_id) === true && questionOk.get(link.qid) === true;
    bump(counts, "paper_links", ready ? "added" : "invalid");
    if (ready) {
      validLinks.add(key);
      selection.paper_links.push(linkKey(link));
    }
  }
  // 冲突的作答及其题目先收集，供卡片与错因阶段使用。
  const conflictedAttemptIds = new Set<string>();
  const conflictedQids = new Set<string>();
  const rejectedQids = new Set<string>();

  const sourceIndex = buildRestorationSourceIndex({
    // 已接纳的活跃卷题对：本库未变更的关联 + 备份中新增就绪的关联，统一 JSON 键。
    activePairs: input.backup.data.paper_links.filter(link => validLinks.has(JSON.stringify([link.paper_id, link.qid]))),
    deletionRecords: [...input.deletionRecords, ...addedDeletionRecords],
    undoneImports: [...input.undoneImports, ...addedUndoneImports],
    practicePackages: [...input.packages, ...input.backup.data.practice_packages],
  });
  const removedSource = (paperId: string, qid: string) =>
    (!paperOk.has(paperId) && !currentPaper.has(paperId)
      && ((!questionOk.has(qid) && !currentQuestion.has(qid)) || questionOk.get(qid) === true))
    // 卷号被复用但没有当前关联时，必须有精确删除凭据才可视为旧来源。
    || (sourceIndex.hasDeletedPair(paperId, qid) && !sourceIndex.hasActivePair(paperId, qid));
  const attemptOk = new Map<string, boolean>();
  const deletedLink = (paperId: string, qid: string) => sourceIndex.hasDeletedPair(paperId, qid);
  // 只信任已通过校验的导回登记，被跳过的重复登记不作为依据。
  const undoneListsAttempt = (paperId: string, attemptId: string) => sourceIndex.hasUndoneAttempt(paperId, attemptId);
  for (const attempt of input.backup.data.attempts) {
    const current = currentAttempt.get(attempt.attempt_id);
    if (current) {
      const left = { ...current } as Record<string, unknown>;
      const right = { ...attempt } as Record<string, unknown>;
      // 新备份行没有 tags 时，忽略当前行的 tags 再比较。
      if (!Array.isArray(attempt.tags)) { delete left.tags; delete right.tags; }
      const sameAttempt = same(left, right);
      bump(counts, "attempts", sameAttempt ? "unchanged" : "conflicts");
      if (!sameAttempt) {
        conflictedAttemptIds.add(attempt.attempt_id);
        conflictedQids.add(attempt.qid);
      }
      continue;
    }
    const restoredOnly = removedSource(attempt.paper_id, attempt.qid)
      && sourceIndex.hasPracticeSource(attempt.practice_id ?? null, attempt.paper_id, attempt.qid);
    // 撤销/删除/重练登记的历史凭据与 active 独立；重练登记也能解释已删卷的普通作答。
    const recoveredOnly = deletedLink(attempt.paper_id, attempt.qid)
      || undoneListsAttempt(attempt.paper_id, attempt.attempt_id);
    // 指定了包卷的作答必须有对应精确包卷题登记。
    const ready = ((questionOk.get(attempt.qid) === true && paperOk.get(attempt.paper_id) === true
      && validLinks.has(JSON.stringify([attempt.paper_id, attempt.qid]))) || restoredOnly || recoveredOnly)
      && (!attempt.practice_id
        || sourceIndex.hasPracticeSource(attempt.practice_id, attempt.paper_id, attempt.qid));
    bump(counts, "attempts", ready ? "added" : "invalid");
    if (ready) {
      attemptOk.set(attempt.attempt_id, true);
      selection.attempts.push(attempt.attempt_id);
    } else {
      rejectedQids.add(attempt.qid);
    }
  }

  // 找不到来源卷（备份和本库都没有）又没有删除记录解释的作答，单独计数提示。
  const backupPaperIds = new Set(input.backup.data.papers.map(item => item.id));
  let unexplainedSource = 0;
  for (const attempt of input.backup.data.attempts) {
    if (currentAttempt.has(attempt.attempt_id) || attemptOk.has(attempt.attempt_id)) continue;
    if (!backupPaperIds.has(attempt.paper_id) && !currentPaper.has(attempt.paper_id)) unexplainedSource += 1;
  }
  if (unexplainedSource) {
    messages.push(t("有 {count} 条作答找不到来源卷或删除记录，未导回，原备份文件仍保留这些记录", { count: unexplainedSource }));
  }

  // 卡片判定移到作答之后：与备份作答共用同一套判据。
  const currentCard = new Map(input.state.cards.map(item => [item.qid, item]));
  const cardWrongCounts = new Map<string, number>();
  const acceptedAttempts = [
    ...input.state.attempts,
    ...input.backup.data.attempts.filter(item => attemptOk.get(item.attempt_id) === true),
  ];
  for (const attempt of acceptedAttempts) {
    if (!attempt.is_correct) cardWrongCounts.set(attempt.qid, (cardWrongCounts.get(attempt.qid) || 0) + 1);
  }
  const cardAdjustments: Card[] = [];
  // 卡片被拒绝时，仅当错答数恰等于 lapses 才有效；删除快照卡过滤共用同一判断。
  const cardUnsupported = (card: Card) => {
    const wrong = cardWrongCounts.get(card.qid) || 0;
    return wrong === 0 || wrong !== card.schedule.lapses;
  };
  for (const card of input.backup.data.cards) {
    const current = currentCard.get(card.qid);
    if (current) {
      bump(counts, "cards", same(current, card) ? "unchanged" : "conflicts");
      continue;
    }
    let value: Status = questionOk.get(card.qid) === true ? "added" : "invalid";
    if (value === "added" && conflictedQids.has(card.qid)) value = "conflicts";
    if (value === "added" && rejectedQids.has(card.qid)) {
      const wrong = cardWrongCounts.get(card.qid) || 0;
      const aligned = wrong === 0 ? null : cardFromAcceptedAttempts(
        acceptedAttempts.filter(item => item.qid === card.qid),
        input.state.config,
      );
      if (!aligned) value = "invalid";
      else if (!same(aligned, card)) cardAdjustments.push(aligned);
    }
    bump(counts, "cards", value);
    if (value === "added") selection.cards.push(card.qid);
  }

  const currentAttemptSet = new Set(currentAttempt.keys());
  const currentPaperIds = new Set(input.state.papers.map(item => item.id));

  // 已确认新增的删除记录去掉冲突题目的卡片。
  const recordsForPlan = addedDeletionRecords.map(record => ({
    ...record,
    cards: record.cards.filter(card => !conflictedQids.has(card.qid) && (!rejectedQids.has(card.qid) || !cardUnsupported(card))),
  }));

  const currentPending = new Map(input.state.pending_reviews.map(item => [item.attempt_id, item]));
  const evaluatedAttemptIds = new Set(input.state.attempts.map(item => item.attempt_id));
  let missingBasis = 0;
  let missingSource = 0;
  for (const review of input.backup.data.pending_reviews) {
    if (evaluatedAttemptIds.has(review.attempt_id)) {
      bump(counts, "pending_reviews", "unchanged");
      continue;
    }
    const current = currentPending.get(review.attempt_id);
    if (current) {
      bump(counts, "pending_reviews", same(current, review) ? "unchanged" : "conflicts");
      continue;
    }
    if (!review.basis) {
      missingBasis += 1;
      bump(counts, "pending_reviews", "invalid");
      continue;
    }
    if (!paperOk.has(review.paper_id) && !currentPaperIds.has(review.paper_id)) {
      // 来源卷子在备份和本库都不存在：仅当删除记录能解释该题来源时才导入。
      const explained = deletedLink(review.paper_id, review.qid);
      if (!explained) {
        missingSource += 1;
        bump(counts, "pending_reviews", "invalid");
        continue;
      }
      bump(counts, "pending_reviews", "added");
      selection.pending_reviews.push(review.attempt_id);
      continue;
    }
    const ready = questionOk.get(review.qid) === true && paperOk.get(review.paper_id) === true;
    bump(counts, "pending_reviews", ready ? "added" : "invalid");
    if (ready) selection.pending_reviews.push(review.attempt_id);
  }
  if (missingBasis) messages.push(t("有 {count} 条待评缺少原题依据，已跳过", { count: missingBasis }));
  if (missingSource) messages.push(t("有 {count} 条待评找不到来源卷子或删除记录，已跳过", { count: missingSource }));

  const currentRound = new Map(input.state.rounds.map(item => [item.round_id, item]));
  for (const round of input.backup.data.rounds) {
    const current = currentRound.get(round.round_id);
    bump(counts, "rounds", current ? (same(current, round) ? "unchanged" : "conflicts") : "added");
    if (!current) selection.rounds.push(round.round_id);
  }

  const currentTopic = new Map((input.state.knowledge.topics ?? []).map(item => [item.id, item]));
  const topicOk = new Map<string, boolean>();
  for (const topic of input.backup.data.knowledge.topics ?? []) {
    const current = currentTopic.get(topic.id);
    if (current) {
      const value = same(current, topic) ? "unchanged" : "conflicts";
      bump(counts, "topics", value);
      topicOk.set(topic.id, value !== "conflicts");
      continue;
    }
    bump(counts, "topics", "added");
    topicOk.set(topic.id, true);
    selection.topics.push(topic.id);
  }

  const currentNote = new Map((input.state.knowledge.notes ?? []).map(item => [item.id, item]));
  for (const note of input.backup.data.knowledge.notes ?? []) {
    const current = currentNote.get(note.id);
    if (current) {
      bump(counts, "notes", same(current, note) ? "unchanged" : "conflicts");
      continue;
    }
    const asset = assetStatusFor(backupAssets, assetPlan, "topic_note", note.id);
    const ready = topicOk.get(note.topic_id) === true && (asset === "added" || asset === "unchanged");
    bump(counts, "notes", ready ? "added" : asset === "conflicts" ? "conflicts" : "invalid");
    if (ready) selection.notes.push(note.id);
  }

  const backupPaperById = new Map(input.backup.data.papers.map(p => [p.id, p]));
  const backupNoteById = new Map((input.backup.data.knowledge.notes ?? []).map(n => [n.id, n]));
  for (const asset of backupAssets.values()) {
    let value = assetPlan.get(asset.path) ?? "invalid";
    if (value === "added") {
      if (asset.role === "paper" || asset.role === "notebook") {
        const paper = backupPaperById.get(asset.owner_id);
        const registered = asset.role === "paper" ? paper?.path : paper?.nb_path;
        const pairOk = (["paper", "notebook"] as const).every(role => {
          const status = assetStatusFor(backupAssets, assetPlan, role, asset.owner_id,
            role === "paper" ? paper?.path : paper?.nb_path);
          return status === "added" || status === "unchanged";
        });
        value = paperOk.get(asset.owner_id) === true && registered === asset.path && pairOk ? "added" : "invalid";
      } else if (asset.role === "topic_note") {
        const note = backupNoteById.get(asset.owner_id);
        const known = !!note && (selection.notes.includes(note.id)
          || (currentNote.get(note.id) !== undefined && same(currentNote.get(note.id), note)));
        const noteStatus = assetStatusFor(backupAssets, assetPlan, "topic_note", asset.owner_id);
        value = known && (noteStatus === "added" || noteStatus === "unchanged") ? "added" : "invalid";
      } else {
        value = "invalid";
      }
    }
    bump(counts, "assets", value);
    if (value === "added") selection.assets.push(asset.path);
  }

  const currentCause = input.state.knowledge.causes;
  for (const [attemptId, causes] of Object.entries(input.backup.data.knowledge.causes)) {
    if (!Array.isArray(causes)) {
      bump(counts, "causes", "invalid");
      continue;
    }
    if (conflictedAttemptIds.has(attemptId)) {
      bump(counts, "causes", "conflicts");
      continue;
    }
    if (attemptId in currentCause) {
      bump(counts, "causes", same(currentCause[attemptId], causes) ? "unchanged" : "conflicts");
      continue;
    }
    const adopted = currentAttempt.get(attemptId)
      ?? (attemptOk.get(attemptId) === true ? input.backup.data.attempts.find(item => item.attempt_id === attemptId) : undefined);
    const attemptReady = adopted?.is_correct === false;
    bump(counts, "causes", attemptReady ? "added" : "invalid");
    if (attemptReady) selection.causes.push(attemptId);
  }

  bump(counts, "config", same(input.state.config, input.backup.data.config) ? "unchanged" : "conflicts");

  const currentPackage = new Map(input.packages.map(item => [item.id, item]));
  for (const pack of input.backup.data.practice_packages) {
    const current = currentPackage.get(pack.id);
    const pair = practiceAssets.get(pack.id) ?? [];
    const complete = pair.length === 2
      && pair.some(asset => asset.role === "practice_student" && asset.path === pack.studentPath)
      && pair.some(asset => asset.role === "practice_answer" && asset.path === pack.answerPath);
    const historyOnly = complete && pair.every(asset => asset.content === null);
    const statuses = pair.map(asset => assetStatus(input.files[asset.path], asset));
    const referencesReady = pack.items.every(item =>
      removedSource(item.paperId, item.qid)
      || (questionOk.get(item.qid) === true && paperOk.get(item.paperId) === true
        && sourceIndex.hasActivePair(item.paperId, item.qid)));
    let value: Status = current ? "unchanged" : "added";
    if ((current && !same(current, pack)) || statuses.includes("conflicts")) value = "conflicts";
    else if (!complete || (!historyOnly && (statuses.includes("invalid") || !referencesReady))) value = "invalid";
    if (historyOnly) messages.push(t("{path} 缺少重练卷文件，仅恢复登记和历史。", { path: pack.studentPath }));
    if (pack.items.some(item => removedSource(item.paperId, item.qid))) messages.push(t("{path} 原卷已清理，失效题仅恢复历史。", { path: pack.studentPath }));
    bump(counts, "practice_packages", value);
    if (value === "added") selection.practice_packages.push(pack.id);
    pair.forEach((asset, index) => {
      const status = value === "conflicts" || value === "invalid" ? value : statuses[index];
      bump(counts, "assets", status);
      if (status === "added") selection.assets.push(asset.path);
    });
  }

  return {
    valid: true,
    exportedAt,
    formatVersion: input.backup.format_version,
    sourceVersion: input.backup.source_version || "",
    ageDays,
    stale,
    counts,
    selection,
    messages,
    deletionRecords: recordsForPlan,
    undoneImports: addedUndoneImports,
    cardAdjustments,
  };
}

export function invalidBackupPlan(error: string): BackupImportPlan {
  const counts = {
    papers: status(), questions: status(), paper_links: status(), cards: status(), attempts: status(),
    rounds: status(), topics: status(), notes: status(), causes: status(), config: status(),
    practice_packages: status(), pending_reviews: status(),
    deletion_records: status(), undone_imports: status(), assets: status(),
  };
  return { valid: false, error, exportedAt: "", formatVersion: 0, sourceVersion: "", ageDays: 0, stale: false, counts, selection: emptySelection(), messages: [], deletionRecords: [], undoneImports: [] };
}

function assetStatusFor(
  backupAssets: Map<string, BackupAsset>,
  assetPlan: Map<string, Status>,
  role: BackupAssetRole,
  ownerId: string,
  path?: string,
): Status {
  const matches = [...backupAssets.values()].filter(asset => asset.role === role && asset.owner_id === ownerId);
  if (matches.length !== 1) return "invalid";
  const asset = matches[0];
  if (path !== undefined && asset.path !== path) return "invalid";
  return assetPlan.get(asset.path) ?? "invalid";
}

function linkKey(link: PaperLink): string {
  return `${link.paper_id}\n${link.qid}`;
}

export function isActionableBackupPlan(plan: BackupImportPlan): boolean {
  const addable: BackupEntityKey[] = ["papers", "questions", "paper_links", "cards", "attempts", "rounds", "topics", "notes", "causes", "practice_packages", "pending_reviews", "deletion_records", "undone_imports"];
  return plan.valid && (plan.counts.assets.added > 0 || addable.some(key => plan.counts[key].added > 0));
}

export function describeBackupPlan(plan: BackupImportPlan): string {
  if (plan.error) return plan.error;
  const parts = Object.entries(plan.counts).map(([key, value]) =>
    t("{label}：新增 {added}，相同 {unchanged}，冲突 {conflicts}，无效 {invalid}", {
      label: labelForBackupKey(key as BackupEntityKey | "assets"),
      added: value.added,
      unchanged: value.unchanged,
      conflicts: value.conflicts,
      invalid: value.invalid,
    }));
  return parts.join(t("；"));
}

export function labelForBackupKey(key: BackupEntityKey | "assets"): string {
  const labels: Record<BackupEntityKey | "assets", string> = {
    papers: t("卷子"), questions: t("题目"), paper_links: t("卷题关联"), cards: t("复习卡"), attempts: t("作答"),
    rounds: t("轮次"), topics: t("知识点实体"), notes: t("知识点笔记"), causes: t("逐次错因"), config: t("复习设置"),
    practice_packages: t("重练卷"), pending_reviews: t("待评作答"),
    deletion_records: t("删除恢复登记"), undone_imports: t("撤销保留记录"), assets: t("Markdown 资产"),
  };
  return labels[key];
}

export function staleCutoff(now = new Date()): string {
  return addDays(now.toISOString(), -BACKUP_STALE_DAYS);
}
