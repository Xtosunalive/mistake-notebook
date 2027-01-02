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
import { cleanFolder, stripBom } from "../utils";
import { questionKey } from "./question-identity";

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
  | "topics" | "notes" | "causes" | "config" | "practice_packages" | "pending_reviews";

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
  assets: string[];
}

export interface BackupImportInput {
  state: NotebookState;
  packages: PracticePackage[];
  backup: BackupEnvelope;
  files: Record<string, string | null>;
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

function status(): BackupImportStatus {
  return { added: 0, unchanged: 0, conflicts: 0, invalid: 0 };
}

function bump(counts: Record<BackupEntityKey | "assets", BackupImportStatus>, key: BackupEntityKey | "assets", value: Status): void {
  counts[key][value] += 1;
}

function emptySelection(): BackupImportSelection {
  return {
    papers: [], questions: [], paper_links: [], cards: [], attempts: [], rounds: [],
    topics: [], notes: [], causes: [], practice_packages: [], pending_reviews: [], assets: [],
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
    assets: 0,
  };
}

export function createBackupEnvelope(input: {
  state: NotebookState;
  packages: PracticePackage[];
  assets: BackupAsset[];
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
  };
  const counts = backupCounts(data);
  counts.assets = input.assets.length;
  validateBackupAssets(input.assets);
  return {
    kind: BACKUP_KIND,
    format_version: data.pending_reviews.length > 0 ? 2 : 1,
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
    practice_packages: status(), pending_reviews: status(), assets: status(),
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
    if (value === "added") selection.assets.push(asset.path);
    bump(counts, "assets", assetPlan.get(asset.path)!);
  }

  const currentPaper = new Map(input.state.papers.map(item => [item.id, item]));
  const paperOk = new Map<string, boolean>();
  for (const paper of input.backup.data.papers) {
    const current = currentPaper.get(paper.id);
    if (current) {
      const value = same(current, paper) ? "unchanged" : "conflicts";
      bump(counts, "papers", value);
      paperOk.set(paper.id, value !== "conflicts");
      continue;
      continue;
    }
    const paperAsset = assetStatusFor(backupAssets, assetPlan, "paper", paper.id);
    const notebookAsset = assetStatusFor(backupAssets, assetPlan, "notebook", paper.id);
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
  for (const link of input.backup.data.paper_links) {
    const key = JSON.stringify([link.paper_id, link.qid]);
    const current = currentLink.get(key);
    if (current) {
      bump(counts, "paper_links", same(current, link) ? "unchanged" : "conflicts");
      continue;
    }
    const ready = paperOk.get(link.paper_id) === true && questionOk.get(link.qid) === true;
    bump(counts, "paper_links", ready ? "added" : "invalid");
    if (ready) selection.paper_links.push(linkKey(link));
  }

  const currentCard = new Map(input.state.cards.map(item => [item.qid, item]));
  for (const card of input.backup.data.cards) {
    const current = currentCard.get(card.qid);
    if (current) {
      bump(counts, "cards", same(current, card) ? "unchanged" : "conflicts");
      continue;
    }
    const value = questionOk.get(card.qid) === true ? "added" : "invalid";
    bump(counts, "cards", value);
    if (value === "added") selection.cards.push(card.qid);
  }

  const registeredSources = new Set<string>();
  for (const pack of input.backup.data.practice_packages) {
    for (const item of pack.items) {
      registeredSources.add(JSON.stringify([pack.id, item.paperId, item.qid]));
      registeredSources.add(JSON.stringify([null, item.paperId, item.qid]));
    }
  }
  const removedSource = (paperId: string, qid: string) =>
    !paperOk.has(paperId) && !currentPaper.has(paperId)
    && ((!questionOk.has(qid) && !currentQuestion.has(qid)) || questionOk.get(qid) === true);
  const currentAttempt = new Map(input.state.attempts.map(item => [item.attempt_id, item]));
  const attemptOk = new Map<string, boolean>();
  for (const attempt of input.backup.data.attempts) {
    const current = currentAttempt.get(attempt.attempt_id);
    if (current) {
      bump(counts, "attempts", same(current, attempt) ? "unchanged" : "conflicts");
      continue;
    }
    const restoredOnly = removedSource(attempt.paper_id, attempt.qid)
      && registeredSources.has(JSON.stringify([attempt.practice_id ?? null, attempt.paper_id, attempt.qid]));
    const ready = (questionOk.get(attempt.qid) === true && paperOk.get(attempt.paper_id) === true) || restoredOnly;
    bump(counts, "attempts", ready ? "added" : "invalid");
    if (ready) {
      attemptOk.set(attempt.attempt_id, true);
      selection.attempts.push(attempt.attempt_id);
    }
  }

  const currentAttemptSet = new Set(currentAttempt.keys());
  const currentPaperIds = new Set(input.state.papers.map(item => item.id));

  const currentPending = new Map(input.state.pending_reviews.map(item => [item.attempt_id, item]));
  const evaluatedAttemptIds = new Set(input.state.attempts.map(item => item.attempt_id));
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
    if (!paperOk.has(review.paper_id) && !currentPaperIds.has(review.paper_id)) {
      // 来源卷子在备份和本库都不存在：按设计导入并保持隐藏，日后恢复卷子可见。
      bump(counts, "pending_reviews", "added");
      selection.pending_reviews.push(review.attempt_id);
      continue;
    }
    const ready = questionOk.get(review.qid) === true && paperOk.get(review.paper_id) === true;
    bump(counts, "pending_reviews", ready ? "added" : "invalid");
    if (ready) selection.pending_reviews.push(review.attempt_id);
  }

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

  const currentCause = input.state.knowledge.causes;
  for (const [attemptId, causes] of Object.entries(input.backup.data.knowledge.causes)) {
    if (!Array.isArray(causes)) {
      bump(counts, "causes", "invalid");
      continue;
    }
    if (attemptId in currentCause) {
      bump(counts, "causes", same(currentCause[attemptId], causes) ? "unchanged" : "conflicts");
      continue;
    }
    const attemptReady = currentAttemptSet.has(attemptId) || attemptOk.get(attemptId) === true;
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
      || (questionOk.get(item.qid) === true && paperOk.get(item.paperId) === true));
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
  };
}

export function invalidBackupPlan(error: string): BackupImportPlan {
  const counts = {
    papers: status(), questions: status(), paper_links: status(), cards: status(), attempts: status(),
    rounds: status(), topics: status(), notes: status(), causes: status(), config: status(),
    practice_packages: status(), pending_reviews: status(), assets: status(),
  };
  return { valid: false, error, exportedAt: "", formatVersion: 0, sourceVersion: "", ageDays: 0, stale: false, counts, selection: emptySelection(), messages: [] };
}

function assetStatusFor(
  backupAssets: Map<string, BackupAsset>,
  assetPlan: Map<string, Status>,
  role: BackupAssetRole,
  ownerId: string,
): Status {
  const paths = [...backupAssets.values()].filter(asset => asset.role === role && asset.owner_id === ownerId);
  if (!paths.length) return "invalid";
  const statuses = paths.map(asset => assetPlan.get(asset.path) ?? "invalid");
  if (statuses.includes("conflicts")) return "conflicts";
  if (statuses.includes("invalid")) return "invalid";
  return statuses.includes("added") ? "added" : "unchanged";
}

function linkKey(link: PaperLink): string {
  return `${link.paper_id}\n${link.qid}`;
}

export function isActionableBackupPlan(plan: BackupImportPlan): boolean {
  const addable: BackupEntityKey[] = ["papers", "questions", "paper_links", "cards", "attempts", "rounds", "topics", "notes", "causes", "practice_packages", "pending_reviews"];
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
    practice_packages: t("重练卷"), pending_reviews: t("待评作答"), assets: t("Markdown 资产"),
  };
  return labels[key];
}

export function staleCutoff(now = new Date()): string {
  return addDays(now.toISOString(), -BACKUP_STALE_DAYS);
}
