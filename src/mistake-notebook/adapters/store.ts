import { App, TAbstractFile, TFile, normalizePath, type DataAdapter } from "obsidian";
import {
  VaultTransaction,
  describeSaveReceipt,
  saveReceipt,
  writeAtomic,
  STREAMS,
  tables,
  type Extra,
  type FileAction,
  type PendingSave,
  type SaveReceipt,
} from "./transaction";
import { rollbackCreatedFiles, writePracticeFiles, type CreatedMarkdown } from "./practice-files";
import { inspectPracticeFiles, watchPracticeFiles } from "./practice-source";
import { alignPracticeBackup, checkPracticeBackup, restoreBackupAssets } from "./practice-backup";
import {
  checkedAnswers,
  practiceRows,
  practiceRevision,
  checkPracticePackages,
  practiceEntries,
  planPracticeRemoval,
  type PracticeAnswer,
  type PracticeInspection,
} from "../domain/practice-package";
import {
  createBackupEnvelope,
  invalidBackupPlan,
  parseBackup,
  planBackupImport,
  type BackupAsset,
  type BackupAssetRole,
  type BackupEnvelope,
  type BackupImportPlan,
  type BackupImportResult,
} from "../domain/backup";
import {
  reconcileNotebookState,
  type FileStatus,
  type ReconciliationInput,
  type ReconciliationReport,
} from "../domain/reconciliation";
import type { ReviewSessionItem } from "../domain/review-queue";
import { parseBatchInput } from "../domain/parser";
import { draftId, IndexPendingError, isPaperDraft, indexedMarkdown, isVaultMarkdown, editedOriginalMatch, legacySourceBasis, linkedQuestions, matchesNotebook, movedPath, reconnectPapers, looksLikePracticeFile, resolveOriginal, sourceKey, sourceRows } from "./paper-source";
import { DEFAULT_REVIEW_CONFIG } from "../settings";
import type {
  Attempt,
  Card,
  DailyRecord,
  ImportResult,
  JudgeMode,
  MistakeNotebookSettings,
  NotebookState,
  Paper,
  PendingReview,
  PracticePackage,
  ParsedQuestion,
  Question,
  ReviewConfig,
  RoundLog,
} from "../types";
import {
  addDays,
  clampInt,
  cleanFolder,
  dayKey,
  emptyDailyRecord,
  emptyState,
  joinPath,
  makeId,
  normalizeDailyRecord,
  nowIso,
  rebuildDailyLog,
  reconcileMissingPapers,
  questionTitle,
  safeFileName,
  stemKey,
  stripBom,
  hash16,
  todayString,
} from "../utils";
import {
  belongsTo,
  changeKnowledge,
  ensureKnowledgeTopic,
  readKnowledge,
  TOPIC_NOTE_FOLDER,
  topicNotePath,
  topicNoteTemplate,
  type KnowledgeChange,
} from "../domain/knowledge";
import {
  parseKnowledgeNoteMeta,
  reconcileKnowledgeNotes,
  withKnowledgeNoteMeta,
  type KnowledgeNoteReconciliation,
  type ScannedKnowledgeNote,
} from "../domain/knowledge-notes";
import { planKnowledgeChangeNotes, type NoteConflict } from "../domain/knowledge-learning";
import { appendGuideToNote } from "../domain/topic-guide";
import { editQuestion, prepareQuestion, type QuestionInput } from "../domain/question-edit";
import { planImport } from "../domain/import-plan";
import { gradePendingReview, openPendingReviews, questionSnapshot } from "../domain/pending-review";
import { questionKey } from "../domain/question-identity";
import {
  applyImportUndo,
  createImportUndoRecord,
  authorizesFileActions,
  parseImportRegistry,
  matchesIgnoringUpdatedAt,
  planImportUndo,
  serializeImportRegistryText,
  type ImportRegistryParse,
  type ImportUndoPlan,
  type ImportUndoRecord,
} from "../domain/import-undo";
import {
  schedulePractice,
  applyManualMastered,
  applyArchived,
  restoreArchived,
  currentRoundStats,
  scanDueCards,
} from "../domain/scheduler";
import {
  applyDeletedPaperRestore,
  createDeletedPaperRecord,
  parseDeletionRegistry,
  planDeletedPaperRestore,
  serializeDeletionRegistryText,
  type DeletedPaperRecord,
  type DeletedPaperRestorePlan,
  type RestoreChoice,
  type SourceMatch,
  type DeletionRegistryParse,
} from "../domain/deletion-recovery";
import {
  NOTEBOOK_TEMPLATE_FILE,
  PAPER_TEMPLATE_FILE,
  type PracticePackageEntry,
  defaultNotebookTemplate,
  defaultPaperTemplate,
  fillTemplate,
  generateNotebookMarkdown,
  generatePaperMarkdown,
  readPracticeAnswers,
  questionHeading,
  usesStructuredTemplate,
} from "./markdown";
import { t } from "../i18n";
import { canRenderWithTemplater, hasTemplaterTag, renderWithTemplater } from "../../utils/templater";

const ARRAY_FILES = ["questions", "paper_links", "cards", "papers", "pending_reviews"] as const;

export type TopicNoteState = "ready" | "external" | "missing" | "missing_registered" | "unclaimed" | "conflict" | "error";

export interface TopicNoteSnapshot {
  state: TopicNoteState;
  topic_path: string;
  preferred_path: string;
  path: string | null;
  content: string | null;
  dataFolder: string;
  topic_id: string | null;
  note_id: string | null;
  message: string;
  conflicts: string[];
  unclaimed: ScannedKnowledgeNote[];
}

function describeNoteConflicts(conflicts: NoteConflict[]): string {
  const detail = conflicts.map(conflict => t("{path}：{detail}", { path: conflict.path, detail: conflict.detail })).join(t("；"));
  return t("知识点笔记保护已阻止本次变更：{detail}", { detail });
}

interface KnowledgeNoteScan {
  scanned: ScannedKnowledgeNote[];
  reconciliation: KnowledgeNoteReconciliation;
  occupiedPaths: Set<string>;
}

class NotebookIdentityError extends Error {}

export class MistakeNotebookStore {
  private app: App;
  private getSettings: () => MistakeNotebookSettings;
  private state: NotebookState = emptyState();
  private workflowRevision = 0;
  private static readonly queues = new WeakMap<DataAdapter, Promise<void>>();
  private loadedFolder = "";
  private currentSaveReceipt: SaveReceipt | null = null;
  private undoImportPaths = new Set<string>();
  private versions = new Map<string, string>();
  private readonly backupImportEvidence = new WeakMap<BackupImportPlan, string>();

  constructor(app: App, getSettings: () => MistakeNotebookSettings, private notify: (message: string) => void = console.warn) {
    this.app = app;
    this.getSettings = getSettings;
  }

  get snapshot(): NotebookState {
    return this.state;
  }

  /** 业务数据版本；知识点登记表的自动修复不算，避免误杀已打开的学习卡。 */
  get stateRevision(): number {
    return this.workflowRevision;
  }

  get lastSaveMessage(): string | null {
    if (!this.currentSaveReceipt) return null;
    const scope = describeSaveReceipt(this.currentSaveReceipt);
    return this.currentSaveReceipt.status === "saved" ? scope : t("保存未完成：{scope}；刷新后将继续", { scope });
  }

  get lastSaveReceipt(): SaveReceipt | null {
    return this.currentSaveReceipt;
  }

  get themePreset(): string {
    return this.getSettings().themePreset;
  }

  get dataFolder(): string {
    return cleanFolder(this.getSettings().dataFolder) || ".mistake-notebook/english-srs";
  }

  get paperFolder(): string {
    return cleanFolder(this.getSettings().paperFolder) || "04-项目/英语/试卷";
  }

  get templateFolder(): string {
    return cleanFolder(this.getSettings().templateFolder);
  }

  paperPaths(title: string, sourcePath = ""): { path: string; nb_path: string } {
    const base = safeFileName(title.trim() || `${t("新建卷")}-${todayString()}`);
    if (sourcePath.trim() && /\.md$/i.test(sourcePath.trim())) {
      const source = normalizePath(sourcePath.trim());
      const parent = source.split("/").slice(0, -1).join("/");
      return {
        path: source,
        nb_path: normalizePath(joinPath(parent, `${base}-${t("错题本")}.md`)),
      };
    }
    return {
      path: normalizePath(joinPath(this.paperFolder, `${base}.md`)),
      nb_path: normalizePath(joinPath(this.paperFolder, `${base}-${t("错题本")}.md`)),
    };
  }

  /**
   * 按「原卷模板.md」创建一份可编辑的原卷草稿。
   * 草稿只是 Markdown 资产，不会写入错题本状态，用户填写题目后再通过导入流程登记。
   */
  async createPaperDraft(title: string): Promise<TFile> {
    return this.serialize(() => this.createDraft(title));
  }

  private creatingPractice = false;

  private async readPracticePackages(): Promise<PracticePackage[]> {
    return checkPracticePackages(await this.readJson<PracticePackage[]>(this.path("practice_packages.json"), []));
  }

  inspectPracticePackages(): Promise<PracticeInspection[]> {
    return this.serialize(() => this.readPracticeInspections(true));
  }

  async listPracticePackages(): Promise<PracticePackage[]> {
    const inspections = await this.inspectPracticePackages();
    return inspections.filter(item => item.status === "available").map(item => item.pack);
  }

  private async readPracticeInspections(repair = false): Promise<PracticeInspection[]> {
    const folder = this.dataFolder;
    const directory = this.paperFolder;
    const packages = await this.readPracticePackages();
    const inspections = await inspectPracticeFiles(this.app, directory, this.state, packages);
    if (JSON.stringify(await this.readPracticePackages()) !== JSON.stringify(packages)
      || folder !== this.dataFolder || directory !== this.paperFolder) {
      throw new Error(t("重练卷清单已变化，请刷新后重试"));
    }
    if (!repair) return inspections;
    const repaired = inspections.map(item => item.pack);
    if (JSON.stringify(repaired) === JSON.stringify(packages)) return inspections;
    await writeAtomic(this.app.vault.adapter, this.path("practice_packages.json"), JSON.stringify(repaired, null, 2) + "\n");
    return inspections;
  }

  async createPracticePackage(scope: string, items: ReviewSessionItem[], folder: string): Promise<PracticePackage> {
    if (this.creatingPractice) throw new Error(t("正在生成重练卷，请勿重复提交"));
    this.creatingPractice = true;
    try {
      return await this.serialize(async () => {
        if (folder !== this.dataFolder) throw new Error(t("题库已切换，请重新选题"));
        const entries = practiceEntries(this.state, items);
        const packages = await this.readPracticePackages();
        const path = this.path("practice_packages.json");
        return writePracticeFiles(this.app.vault, this.paperFolder, scope, entries,
          (target, text) => this.writeMarkdown(target, text),
          async pack => {
            if (packages.some(item => item.id === pack.id) || folder !== this.dataFolder
              || JSON.stringify(await this.readPracticePackages()) !== JSON.stringify(packages)) {
              throw new Error(t("重练卷清单已变化，请刷新后重试"));
            }
            await writeAtomic(this.app.vault.adapter, path, JSON.stringify([pack, ...packages], null, 2) + "\n");
          });
      });
    } finally {
      this.creatingPractice = false;
    }
  }

  async removePracticePackage(practiceId: string): Promise<void> {
    return this.serialize(async () => {
      const inspections = await this.readPracticeInspections(true);
      const packages = await this.readPracticePackages();
      const current = inspections.find(item => item.pack.id === practiceId);
      const plan = planPracticeRemoval(inspections, packages, practiceId, this.practiceProtectedPaths());
      const latest = await this.readPracticeInspections(false);
      const latestPlan = planPracticeRemoval(latest, await this.readPracticePackages(), practiceId, this.practiceProtectedPaths());
      if (latest.find(item => item.pack.id === practiceId)?.status !== current?.status
        || latestPlan.removeFiles.join("\n") !== plan.removeFiles.join("\n")) {
        throw new Error(t("重练卷清单已变化，请刷新后重试"));
      }
      if (current?.status === "available") {
        const [studentPath, answerPath] = plan.removeFiles;
        const studentFile = this.app.vault.getAbstractFileByPath(studentPath);
        const answerFile = this.app.vault.getAbstractFileByPath(answerPath);
        if (!(studentFile instanceof TFile) || !(answerFile instanceof TFile)) {
          throw new Error(t("重练卷文件已变化，请重新读取并确认"));
        }
        const student = await this.app.vault.read(studentFile);
        const answer = await this.app.vault.read(answerFile);
        if (student !== current.student || answer !== current.answer) throw new Error(t("重练卷文件已变化，请重新读取并确认"));
        await this.app.vault.delete(studentFile);
        await this.app.vault.delete(answerFile);
      }
      const rest = (await this.readPracticePackages()).filter(item => item.id !== practiceId);
      await writeAtomic(this.app.vault.adapter, this.path("practice_packages.json"), JSON.stringify(rest, null, 2) + "\n");
    });
  }

  private practiceProtectedPaths(): string[] {
    return this.state.papers.flatMap(paper => [paper.path, paper.nb_path]);
  }

  async submitPracticeAnswers(pack: PracticePackage, answers: PracticeAnswer[], folder: string, sourceRevision: string): Promise<void> {
    return this.serialize(async () => {
      if (folder !== this.dataFolder) throw new Error(t("题库已切换，请重新打开重练卷"));
      await this.readState();
      const inspections = await this.readPracticeInspections(true);
      const inspection = inspections.find(item => item.pack.id === pack.id);
      if (!inspection || JSON.stringify(inspection.pack) !== JSON.stringify(pack)) throw new Error(t("重练卷清单已变化，请重新打开"));
      if (inspection.status !== "available") throw new Error(t("重练卷文件不可用：{reason}", { reason: inspection.reason }));
      const current = inspection.pack;
      if (practiceRevision(inspection) !== sourceRevision) throw new Error(t("重练卷文件已变化，请重新读取并确认"));
      const rows = checkedAnswers(this.state, current, answers);
      readPracticeAnswers(inspection.student, practiceRows(this.state, current));
      const next = this.practiceDraft();
      const timestamp = nowIso();
      for (const { question, paper, link, correct, answer } of rows) {
        this.recordPractice(next, { question, paper, link }, correct, answer, "auto", timestamp, current.id);
      }
      let changed = false;
      const stopWatching = watchPracticeFiles(this.app, this.paperFolder,
        this.path("practice_packages.json"), () => { changed = true; }, () => [current]);
      const verify = async () => {
        const latestInspections = await this.readPracticeInspections();
        const verified = latestInspections.find(item => item.pack.id === pack.id);
        const protectedPaths = new Set(latestInspections
          .flatMap(item => [item.pack.studentPath.toLowerCase(), item.pack.answerPath.toLowerCase()]));
        const qids = new Set(rows.map(row => row.question.qid));
        const affected = new Set(this.state.paper_links
          .filter(link => qids.has(link.qid))
          .map(link => link.paper_id));
        for (const paper of this.state.papers) {
          if (!affected.has(paper.id)) continue;
          const path = paper.nb_path;
          if (protectedPaths.has(path.toLowerCase()) || looksLikePracticeFile(await this.sourceText(path) ?? "")) {
            throw new Error(t("随卷错题本路径与重练卷冲突，请移开重练卷后重试"));
          }
        }
        const [student, answer] = await Promise.all([this.sourceText(current.studentPath), this.sourceText(current.answerPath)]);
        const latest = (await this.readTables()).state;
        if (JSON.stringify(latest) !== JSON.stringify(this.state)) throw new Error(t("题库或作答记录已变化，请重新核对"));
        if (changed || student !== inspection.student || answer !== inspection.answer
          || verified?.status !== "available" || JSON.stringify(verified.pack) !== JSON.stringify(current)
          || verified.student !== inspection.student || verified.answer !== inspection.answer || folder !== this.dataFolder) {
          throw new Error(t("重练卷文件或登记已变化，请重新核对"));
        }
      };
      try {
        await this.persist(next, rows.map(row => row.question.qid), undefined, [], true, undefined, verify);
      } finally {
        stopWatching();
      }
    });
  }

  private async createDraft(title: string): Promise<TFile> {
    const paperTitle = safeFileName(title.trim() || `${t("新建卷")}-${todayString()}`);
    const paths = this.paperPaths(paperTitle);
    if (await this.app.vault.adapter.exists(paths.path)) {
      throw new Error(t("原卷文件已存在：{path}", { path: paths.path }));
    }
    if (await this.app.vault.adapter.exists(paths.nb_path)) {
      throw new Error(t("随卷错题本文件已存在：{path}", { path: paths.nb_path }));
    }
    const template = await this.readTemplate(PAPER_TEMPLATE_FILE, defaultPaperTemplate());
    const content = fillTemplate(template, {
      paper_id: draftId(paths.path),
      title: paperTitle,
      paper_title: paperTitle,
      date: todayString(),
      paper_link: `[[${paths.path.replace(/\.md$/i, "")}|${t("原卷")}]]`,
      notebook_link: `[[${paths.nb_path.replace(/\.md$/i, "")}|${t("随卷错题本")}]]`,
      notebook: `[[${paths.nb_path.replace(/\.md$/i, "")}|${t("随卷错题本")}]]`,
      notebook_title: `${paperTitle}-${t("错题本")}`,
      total_count: "0",
      question_count: "0",
      wrong_count: "0",
      source_hash: "",
      updated_at: nowIso(),
      mistake_notebook_source: "true",
      questions: [
        "<!--",
        t("填写题目时保留以下结构。导入时插件会识别 Q 标题、题干、选项、答案、解析和标签。"),
        `## Q1 ${t("题目标题")}`,
        "",
        t("题干内容"),
        "",
        `- A. ${t("选项一")}`,
        `- B. ${t("选项二")}`,
        "",
        `> **${t("答案：")}** A`,
        `> **${t("解析：")}** ${t("解析内容")}`,
        "",
        `#${t("知识点")}`,
        "-->",
      ].join("\n"),
    });
    return this.writeMarkdownWithTemplater(paths.path, `${content.trimEnd()}\n`);
  }

  path(fileName: string): string {
    return normalizePath(joinPath(this.dataFolder, fileName));
  }

  private serialize<T>(operation: () => Promise<T>, requireLoaded = true, reuseLoaded = false): Promise<T> {
    const folder = this.dataFolder;
    const adapter = this.app.vault.adapter;
    const queue = MistakeNotebookStore.queues.get(adapter) ?? Promise.resolve();
    const run = queue.then(async () => {
      if (folder !== this.dataFolder) throw new Error(t("数据目录已切换，请刷新后重试"));
      if (requireLoaded) {
        // 复用已加载状态仅限只读报告：目录未切换且无残留待保存记录时跳过重读。
        if (!reuseLoaded || this.loadedFolder !== this.dataFolder || await adapter.exists(this.path("pending-save.json"))) {
          await this.readState();
        }
      }
      return operation();
    });
    MistakeNotebookStore.queues.set(adapter, run.then(
      () => undefined,
      () => undefined,
    ));
    return run;
  }

  async changeSettings(save: () => Promise<void>): Promise<void> {
    return this.serialize(save, false);
  }

  private async ensureFolder(folder: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    let current = "";
    for (const part of cleanFolder(folder).split("/").filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }
  }

  private async readJson<T>(path: string, fallback: T): Promise<T> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(path))) return fallback;
    const raw = stripBom(await adapter.read(path));
    if (!raw.trim()) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      throw new Error(t("{path} 解析失败：{error}", { path, error: error instanceof Error ? error.message : String(error) }));
    }
  }

  private async readDeletionRegistry(): Promise<DeletionRegistryParse> {
    const path = this.path("deletion_registry.json");
    if (!(await this.app.vault.adapter.exists(path))) return { records: [], errors: [] };
    return parseDeletionRegistry(await this.app.vault.adapter.read(path));
  }

  private async deletionRegistryRaw(): Promise<string> {
    const path = this.path("deletion_registry.json");
    return await this.app.vault.adapter.exists(path) ? await this.app.vault.adapter.read(path) : "";
  }

  private async readImportRegistry(): Promise<ImportRegistryParse> {
    const path = this.path("import_registry.json");
    if (!(await this.app.vault.adapter.exists(path))) return { records: [], undone: [], errors: [] };
    return parseImportRegistry(await this.app.vault.adapter.read(path));
  }

  private async importRegistryRaw(): Promise<string> {
    const path = this.path("import_registry.json");
    return await this.app.vault.adapter.exists(path) ? await this.app.vault.adapter.read(path) : "";
  }

  // 撤销登记认可导入后文本，或题目未变的按当前状态重新渲染文本（忽略 updated_at）。
  private async undoNotebookText(record: ImportUndoRecord, actual: string | null): Promise<string | null> {
    if (actual === null) return null;
    // 标签与导入后不一致（如新的作答记录带来的分类）时维持严格比对，不返回宽容结果
    const tagsDiffer =
      record.question_snapshot !== undefined &&
      record.question_snapshot.some(snapshot => {
        const current = this.state.questions.find(item => item.qid === snapshot.qid);
        return !current || JSON.stringify(current.tags) !== JSON.stringify(snapshot.tags);
      });
    if (record.question_snapshot === undefined || tagsDiffer) {
      // 旧登记没有题目快照，维持严格比对，不返回宽容结果，避免误删已编辑的题目
      return actual;
    }
    const paper = this.state.papers.find(p => p.id === record.paper.id) ?? record.paper;
    const template = await this.readTemplate(NOTEBOOK_TEMPLATE_FILE, defaultNotebookTemplate());
    const rendered = generateNotebookMarkdown(this.state, paper, template);
    // 题目快照已保证题目未被改动，文本与导入后或当前渲染一致即可回溯
    if (matchesIgnoringUpdatedAt(actual, record.notebook_after)) return record.notebook_after;
    if (matchesIgnoringUpdatedAt(actual, rendered)) return record.notebook_after;
    return actual;
  }

  async listImportUndos(): Promise<Array<ImportUndoRecord & { plan: ImportUndoPlan }>> {
    return this.serialize(async () => {
      const registry = await this.readImportRegistry();
      if (registry.errors.length) throw new Error(registry.errors.join(t("；")));
      const deletions = await this.readDeletionRegistry();
      return Promise.all(registry.records.map(async record => ({
        ...record,
        plan: planImportUndo(this.state, record, {
          source: await this.sourceText(record.source_path),
          notebook: await this.undoNotebookText(record, await this.sourceText(record.notebook_path)),
        }, deletions.records, registry.undone, registry.records),
      })));
    });
  }

  async undoImport(record: ImportUndoRecord): Promise<{
    papers: number; questions: number; paper_links: number; cards: number; causes: number; attempts_kept: number;
  }> {
    return this.serialize(async () => {
      // 登记解析必须和指纹基于同一份原始文本，避免读到中间状态。
      const raw = await this.importRegistryRaw();
      const registry = parseImportRegistry(raw);
      if (registry.errors.length) throw new Error(t("导入撤销登记无法读取：{error}", { error: registry.errors.join(t("；")) }));
      const current = registry.records.find(item => item.import_id === record.import_id
        && item.paper.id === record.paper.id && item.created_at === record.created_at);
      if (!current) throw new Error(t("导入登记已变化，请刷新后重新操作"));
      const actualNotebook = await this.sourceText(record.notebook_path);
      const files = {
        source: await this.sourceText(record.source_path),
        notebook: await this.undoNotebookText(record, actualNotebook),
      };
      const deletions = await this.readDeletionRegistry();
      const plan = planImportUndo(this.state, current, files, deletions.records, registry.undone, registry.records);
      if (!plan.valid) throw new Error(plan.error);
      const next = applyImportUndo(this.state, current, plan);
      const records = registry.records.filter(item => item.import_id !== current.import_id);
      const undoAt = nowIso();
      const actions: FileAction[] = [];
      if (plan.source.action === "restore") {
        this.undoImportPaths.add(current.source_path);
        actions.push({ path: current.source_path, before: hash16(files.source ?? ""), content: current.source_before ?? "" });
      } else if (plan.source.action === "remove" && files.source !== null) {
        this.undoImportPaths.add(current.source_path);
        actions.push({ path: current.source_path, before: hash16(files.source), content: null });
      }
      if (plan.notebook.action === "remove" && actualNotebook !== null) {
        this.undoImportPaths.add(current.notebook_path);
        actions.push({ path: current.notebook_path, before: hash16(current.notebook_after), content: null });
      }
      let notebookRewritten = false;
      try {
        // 笔记本归一化放在日志发布前，失败时可整体回滚。
        if (plan.notebook.action === "remove" && actualNotebook !== null) {
          const file = this.app.vault.getAbstractFileByPath(current.notebook_path);
          if (file instanceof TFile && actualNotebook !== current.notebook_after) {
            // 登记授权基于实际文本，时间戳等无关差异需先还原再删除。
            await this.replaceUnchanged(file, actualNotebook, current.notebook_after);
            notebookRewritten = true;
          }
        }
        await this.persist(next, current.affected_question_ids, undefined, [], true, [{
          name: "import_registry",
          before: hash16(raw),
          text: serializeImportRegistryText(records, [...registry.undone, {
            import_id: current.import_id,
            paper_id: current.paper.id,
            attempt_ids: this.state.attempts.filter(a => a.paper_id === current.paper.id).map(a => a.attempt_id),
            undone_at: undoAt,
          }]),
          generated_at: undoAt,
        }], undefined, { importId: current.import_id, actions });
        return {
          papers: 1,
          questions: record.new_question_ids.filter(qid => !next.paper_links.some(link => link.qid === qid)).length,
          paper_links: current.paper_links.length,
          cards: current.affected_question_ids.length - record.before_cards.length,
          causes: Object.keys(current.after_causes).length,
          attempts_kept: current.after_attempts.length,
        };
      } catch (err) {
        // 日志未发布且已重写笔记本时，恢复原文本，避免半途状态。
        if (notebookRewritten && actualNotebook !== null && !(await this.app.vault.adapter.exists(this.path("pending-save.json")))) {
          const file = this.app.vault.getAbstractFileByPath(current.notebook_path);
          if (file instanceof TFile) {
            await this.replaceUnchanged(file, current.notebook_after, actualNotebook);
          }
        }
        throw err;
      } finally {
        this.undoImportPaths.clear();
      }
    });
  }

  isUndoingImportPath(path: string): boolean {
    return this.undoImportPaths.has(path);
  }

  private sourceText(path: string): Promise<string | null> {
    return (async () => {
      if (!(await this.app.vault.adapter.exists(path))) return null;
      try {
        return await this.app.vault.adapter.read(path);
      } catch {
        return null;
      }
    })();
  }

  private async planRestore(record: DeletedPaperRecord): Promise<DeletedPaperRestorePlan> {
    const { paper } = record;
    let source: string | null = null;
    let match: SourceMatch | null = null;
    try {
      const { file, content } = await resolveOriginal(this.app, paper, linkedQuestions(paper.id, record.paper_links, [...record.questions, ...this.state.questions]));
      if (file.path === paper.path && !looksLikePracticeFile(content)) source = content;
    } catch {
      if (await this.app.vault.adapter.exists(paper.path)) {
        const content = await this.app.vault.adapter.read(paper.path);
        match = editedOriginalMatch(paper, content, record.paper_links, [...record.questions, ...this.state.questions]);
        if (match) source = content;
      }
    }
    return planDeletedPaperRestore(this.state, record, source, match);
  }

  /** 尚未恢复的删除登记，导入预览用它提示先恢复。登记损坏时为空，不影响导入。 */
  async pendingDeletions(): Promise<DeletedPaperRecord[]> {
    return (await this.readDeletionRegistry()).records.filter(record => !record.restored_at);
  }

  async listDeletedPapers(): Promise<Array<DeletedPaperRecord & { plan: DeletedPaperRestorePlan }>> {
    return this.serialize(async () => {
      const registry = await this.readDeletionRegistry();
      if (registry.errors.length) throw new Error(registry.errors.join(t("；")));
      return Promise.all(registry.records.map(async record => ({
        ...record,
        plan: await this.planRestore(record),
      })));
    });
  }

  private async ensureStorage(): Promise<void> {
    await this.ensureFolder(this.dataFolder);
    const adapter = this.app.vault.adapter;
    for (const name of ARRAY_FILES) {
      const path = this.path(`${name}.json`);
      if (!(await adapter.exists(path))) await writeAtomic(adapter, path, "[]\n");
    }
    const configPath = this.path("config.json");
    if (!(await adapter.exists(configPath))) {
      await writeAtomic(adapter, configPath, `${JSON.stringify(DEFAULT_REVIEW_CONFIG, null, 2)}\n`);
    }
    const dailyPath = this.path("daily_log.json");
    if (!(await adapter.exists(dailyPath))) await writeAtomic(adapter, dailyPath, "{}\n");
    for (const name of ["attempts.jsonl", "rounds.jsonl"]) {
      const path = this.path(name);
      if (!(await adapter.exists(path))) await adapter.write(path, "");
    }
  }

  private async readJsonLines<T>(path: string): Promise<T[]> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(path))) return [];
    const raw = stripBom(await adapter.read(path));
    const rows: T[] = [];
    const lines = raw.split(/\r\n?|\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) continue;
      try {
        rows.push(JSON.parse(line) as T);
      } catch (error) {
        throw new Error(t("{path} 第 {line} 行解析失败：{error}", {
          path,
          line: index + 1,
          error: error instanceof Error ? error.message : String(error),
        }));
      }
    }
    return rows;
  }

  async load(): Promise<NotebookState> {
    return this.serialize(() => this.readState(), false);
  }

  /** 记录各表与流水原始文本的指纹，保存时用于并发冲突检测。 */
  private async recordVersions(): Promise<void> {
    const adapter = this.app.vault.adapter;
    const names = [...tables, ...STREAMS];
    await Promise.all(names.map(async (name) => {
      const path = this.path(`${name}.${(STREAMS as readonly string[]).includes(name) ? "jsonl" : "json"}`);
      this.versions.set(name, hash16(await adapter.exists(path) ? await adapter.read(path) : ""));
    }));
  }

  private async readTables() {
    await this.recordVersions();
    const [questions, paperLinks, cards, papers, config, dailyLog, attempts, rounds, rawKnowledge, pendingReviews] = await Promise.all([
      this.readJson<Question[]>(this.path("questions.json"), []),
      this.readJson<NotebookState["paper_links"]>(this.path("paper_links.json"), []),
      this.readJson<Card[]>(this.path("cards.json"), []),
      this.readJson<NotebookState["papers"]>(this.path("papers.json"), []),
      this.readJson<Partial<ReviewConfig>>(this.path("config.json"), {}),
      this.readJson<Record<string, unknown>>(this.path("daily_log.json"), {}),
      this.readJsonLines<Attempt>(this.path("attempts.jsonl")),
      this.readJsonLines<RoundLog>(this.path("rounds.jsonl")),
      this.readJson<NotebookState["knowledge"]>(this.path("knowledge.json"), { paths: [], causes: {} }),
      this.readJson<PendingReview[]>(this.path("pending_reviews.json"), []),
    ]);
    const dailyFromLog = Object.fromEntries(
      Object.entries(dailyLog).map(([date, record]) => [date, normalizeDailyRecord(record)]),
    );
    let nextNo = questions.reduce((max, question) => {
      const value = Number(question.question_no);
      return Number.isInteger(value) && value > max ? value : max;
    }, 0);
    let questionsMigrated = false;
    const normalizedQuestions = questions.map((question) => {
      const value = Number(question.question_no);
      if (Number.isInteger(value) && value > 0) return { ...question, question_no: value };
      questionsMigrated = true;
      nextNo += 1;
      return { ...question, question_no: nextNo };
    });
    const linked = new Set<string>();
    const snapshotTags = new Map<string, Question["tags"]>();
    const byQid = new Map<string, Question["tags"] | null>();
    const questionTags = new Map(normalizedQuestions.map((question) => [question.qid, question.tags]));
    if (attempts.some((attempt) => !Array.isArray(attempt.tags) && !questionTags.has(attempt.qid))) {
      try {
        const registry = await this.readDeletionRegistry();
        for (const record of registry.records) {
          for (const link of record.paper_links) {
            linked.add(`${record.paper.id}:${link.qid}`);
          }
          for (const question of record.questions) {
            const key = `${record.paper.id}:${question.qid}`;
            // 同一卷子的多条登记按新到旧排列，只取最新一版。
            if (snapshotTags.has(key)) continue;
            snapshotTags.set(key, question.tags);
            const prev = byQid.get(question.qid);
            byQid.set(
              question.qid,
              prev === undefined ? question.tags : prev !== null && JSON.stringify(prev) === JSON.stringify(question.tags) ? prev : null,
            );
          }
        }
      } catch {
        // 登记损坏或读取失败时降级，不干扰正常库加载。
      }
    }
    const normalizedAttempts = attempts.map((attempt) => {
      if (Array.isArray(attempt.tags)) return attempt;
      const key = `${attempt.paper_id}:${attempt.qid}`;
      const tags = attempt.tags ?? questionTags.get(attempt.qid) ?? snapshotTags.get(key) ?? (linked.has(key) ? byQid.get(attempt.qid) : null) ?? [];
      return { ...attempt, tags: [...tags] };
    });
    const daily = rebuildDailyLog(normalizedAttempts);
    const dailyLogMigrated = JSON.stringify(daily) !== JSON.stringify(dailyFromLog);
    // 旧手写卷缺 source_basis 时，从导入撤销登记表还原原文件逐行指纹（E1）
    if (papers.some(p => p.markdown_contract !== "structured" && !p.source_basis)) {
      let registry: { records?: { paper?: { id?: string }; source_before?: unknown }[] } = {};
      try {
        registry = await this.readImportRegistry();
      } catch {
        registry = {};
      }
      const records = Array.isArray(registry.records) ? registry.records : [];
      for (const paper of papers) {
        if (paper.markdown_contract === "structured" || paper.source_basis) continue;
        const record = records.find(r => r.paper?.id === paper.id);
        if (typeof record?.source_before !== "string") continue;
        const parsed = parseBatchInput(record.source_before);
        if (parsed.error || !parsed.items.length) continue;
        // 仅当当前文件与 source_before 逐行一致时才回填，避免覆盖用户已同步修改的文件
        const currentText = await this.sourceText(paper.path);
        if (currentText === null) continue;
        const current = parseBatchInput(currentText);
        if (current.error) continue;
        if (JSON.stringify(sourceRows(current.items)) !== JSON.stringify(sourceRows(parsed.items))) continue;
        paper.source_basis = { version: 1, rows: sourceRows(parsed.items) };
      }
    }
    const state: NotebookState = {
      papers,
      knowledge: readKnowledge(rawKnowledge),
      questions: normalizedQuestions,
      paper_links: paperLinks,
      cards: cards.map((card) => ({ ...card, archived_at: card.archived_at ?? null })),
      attempts: normalizedAttempts,
      pending_reviews: pendingReviews,
      daily_log: daily,
      config: {
        wrong_delay_days: clampInt(config.wrong_delay_days, 0, 365, DEFAULT_REVIEW_CONFIG.wrong_delay_days),
        wrong_repeat_count: clampInt(config.wrong_repeat_count, 1, 99, DEFAULT_REVIEW_CONFIG.wrong_repeat_count),
        right_delay_days: clampInt(config.right_delay_days, 0, 365, DEFAULT_REVIEW_CONFIG.right_delay_days),
        right_repeat_count: clampInt(config.right_repeat_count, 0, 99, DEFAULT_REVIEW_CONFIG.right_repeat_count),
        leech_threshold: clampInt(config.leech_threshold, 1, 99, DEFAULT_REVIEW_CONFIG.leech_threshold),
      },
      rounds,
    };
    return { state, questionsMigrated, dailyLogMigrated, rawKnowledge };
  }

  private async readState(): Promise<NotebookState> {
    this.loadedFolder = "";
    const previousVersions = new Map(this.versions);
    const transaction = new VaultTransaction(this.app.vault.adapter, this.dataFolder, this.versions);
    let pending: PendingSave | null;
    try {
      pending = await transaction.recover(async (item) => {
        const raw = await this.importRegistryRaw();
        const extra = (item.extras ?? []).find(entry => entry.name === "import_registry");
        if (extra && raw === extra.text) return;
        const parsed = parseImportRegistry(raw);
        if (!authorizesFileActions(parsed.records, item.importId, item.files ?? [])) {
          throw new Error(t("保存日志中的文件操作与撤销登记不符，请核对后恢复"));
        }
        for (const action of item.files ?? []) this.undoImportPaths.add(action.path);
      }, (p) => restoreBackupAssets(this.app, this.dataFolder, p, (path, content) => this.writeMarkdown(path, content)));
    } finally {
      this.undoImportPaths.clear();
    }
    await this.ensureStorage();
    const { state, questionsMigrated, dailyLogMigrated, rawKnowledge } = await this.readTables();
    if (previousVersions.size) {
      for (const [name, hash] of this.versions) {
        if (previousVersions.get(name) !== hash) {
          this.workflowRevision += 1;
          break;
        }
      }
    }
    if (questionsMigrated) {
      const text = JSON.stringify(state.questions, null, 2) + "\n";
      await writeAtomic(this.app.vault.adapter, this.path("questions.json"), text);
      this.versions.set("questions", hash16(text));
    }
    if (dailyLogMigrated) {
      const text = JSON.stringify(state.daily_log, null, 2) + "\n";
      await writeAtomic(this.app.vault.adapter, this.path("daily_log.json"), text);
      this.versions.set("daily_log", hash16(text));
    }
    if (JSON.stringify(rawKnowledge) !== JSON.stringify(state.knowledge)) {
      const text = JSON.stringify(state.knowledge, null, 2) + "\n";
      await writeAtomic(this.app.vault.adapter, this.path("knowledge.json"), text);
      this.versions.set("knowledge", hash16(text));
    }
    this.state = state;
    if (pending) await this.finishSave(transaction, pending);
    const reconnected = await reconnectPapers(this.app, state.papers);
    if (reconnected !== state.papers) await this.savePaperPaths(reconnected);
    this.loadedFolder = this.dataFolder;
    return this.state;
  }

  /** 流水已追加后，后续写入失败只重放保存步骤，不能让调用者再次判分。 */
  private async persist(
    next: NotebookState, qids: string[] = [], source?: PendingSave["source"], syncIds: string[] = [],
    trackWorkflow = true, extras?: PendingSave["extras"], beforeAppend?: () => Promise<void>,
    files?: { importId?: string; actions: FileAction[] },
    afterPublish?: () => Promise<void>,
  ): Promise<void> {
    const transaction = new VaultTransaction(this.app.vault.adapter, this.dataFolder, this.versions);
    const affected = new Set(qids);
    const notebooks = new Set(syncIds);
    if (affected.size) {
      for (const link of next.paper_links) {
        if (affected.has(link.qid)) notebooks.add(link.paper_id);
      }
    }
    // 旧库首次编辑目录或记录错因时才建立新表，之后和题目一起参与中断恢复。
    if (next.knowledge !== this.state.knowledge && !(await this.app.vault.adapter.exists(this.path("knowledge.json")))) {
      const text = JSON.stringify(this.state.knowledge) + "\n";
      await writeAtomic(this.app.vault.adapter, this.path("knowledge.json"), text);
      this.versions.set("knowledge", hash16(text));
    }
    const pending = await transaction.prepare(this.state, next, {
      notebooks: [...notebooks],
      source,
      extras,
      files: files?.actions,
      importId: files?.importId,
      beforePublish: beforeAppend,
      afterPublish,
    });
    const publish = () => {
      this.state = next;
      if (trackWorkflow) this.workflowRevision += 1;
    };
    try {
      await transaction.writeTables(pending);
      publish();
      await this.finishSave(transaction, pending);
      this.currentSaveReceipt = saveReceipt(pending, "saved");
    } catch (error) {
      const committed = (!(pending.appends?.length) && !pending.append) || transaction.appendCommitted;
      this.currentSaveReceipt = saveReceipt(pending, "recovering");
      if (!committed) {
        throw new Error(t("尚未确认入账，请刷新后核对作答记录：{error}", { error: String(error) }));
      }
      if (this.state !== next) publish();
      this.notify(t("保存未完成：{scope}。刷新后将继续同步，请勿重复提交。{error}", {
        scope: describeSaveReceipt(this.currentSaveReceipt),
        error: String(error),
      }));
    }
  }

  async reconcile(): Promise<ReconciliationReport> {
    return this.serialize(async () => {
      let practicePackages: PracticePackage[] = [];
      let practiceInspections: PracticeInspection[] = [];
      let practiceError: string | undefined;
      try {
        practiceInspections = await this.readPracticeInspections();
        practicePackages = practiceInspections.map(item => item.pack);
      } catch (error) {
        practiceError = error instanceof Error ? error.message : String(error);
      }

      const fileStatus = async (key: "path" | "nb_path"): Promise<FileStatus[]> =>
        Promise.all(this.state.papers.map(async paper => ({
          id: paper.id,
          path: paper[key],
          exists: await this.app.vault.adapter.exists(paper[key]),
        })));
      const paperFiles = await fileStatus("path");
      const notebookFiles = await fileStatus("nb_path");

      let scannedNotes: ReconciliationInput["scannedNotes"] = [];
      let noteReconciliation: ReconciliationInput["noteReconciliation"] = {
        knowledge: this.state.knowledge,
        linked: [],
        missing: [],
        unclaimed: [],
        orphans: [],
        conflicts: [],
        drift: [],
      };
      let knowledgeError: string | undefined;
      try {
        const scan = await this.scanKnowledgeNotes();
        scannedNotes = scan.scanned;
        noteReconciliation = scan.reconciliation;
      } catch (error) {
        knowledgeError = error instanceof Error ? error.message : String(error);
      }

      return reconcileNotebookState({
        state: this.state,
        config: this.state.config,
        practicePackages,
        practiceInspections,
        paperFiles,
        notebookFiles,
        scannedNotes,
        noteReconciliation,
        knowledgeError,
        practiceError,
        deletionRecords: (await this.readDeletionRegistry()).records,
        undoneImports: (await this.readImportRegistry()).undone,
        pendingSave: await this.app.vault.adapter.exists(this.path("pending-save.json")),
        generatedAt: nowIso(),
      });
    // 第三个参数：只读报告复用已加载状态。
    }, true, true);
  }

  private async readBackupAsset(
    path: string, role: BackupAssetRole, ownerId: string,
    verify?: (content: string) => Promise<string | null>,
  ): Promise<BackupAsset> {
    const normalized = normalizePath(path);
    try {
      const exists = await this.app.vault.adapter.exists(normalized);
      const content = exists ? await this.app.vault.adapter.read(normalized) : null;
      if (content !== null && looksLikePracticeFile(content)) {
        throw new Error(t("备份资产角色冲突，目标是重练卷：{path}", { path: normalized }));
      }
      return { role, owner_id: ownerId, path: normalized, content: verify ? await verify(content ?? "") : content };
    } catch (error) {
      if (error instanceof IndexPendingError) throw error;
      throw new Error(t("备份资产读取失败：{path}；{error}", {
        path: normalized,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  async createBackup(sourceVersion = ""): Promise<BackupEnvelope> {
    return this.serialize(async () => {
      this.state = (await this.readTables()).state;
      const inspections = await this.readPracticeInspections();
      const deletions = await this.readDeletionRegistry();
      if (deletions.errors.length) throw new Error(deletions.errors.join(t("；")));
      const importReg = await this.readImportRegistry();
      if (importReg.errors.length) throw new Error(importReg.errors.join(t("；")));
      const assets: BackupAsset[] = [];
      const linkedById = new Map<string, { note_id: string; last_seen_path: string }>();
      try {
        const scan = await this.scanKnowledgeNotes();
        for (const item of scan.reconciliation.linked) linkedById.set(item.note_id, item);
      } catch (error) {
        throw new Error(t("知识点笔记扫描失败，已停止备份：{error}", {
          error: error instanceof Error ? error.message : String(error),
        }));
      }
      for (const paper of this.state.papers) {
        assets.push(await this.readBackupAsset(paper.path, "paper", paper.id, async () => {
          try {
            const match = await resolveOriginal(this.app, paper, linkedQuestions(paper.id, this.state.paper_links, this.state.questions));
            return match.content;
          } catch (error) {
            // 索引未就绪时必须让备份失败，避免静默漏掉文件。
            if (error instanceof IndexPendingError) throw error;
            return null;
          }
        }));
        assets.push(await this.readBackupAsset(paper.nb_path, "notebook", paper.id, async (content) =>
          matchesNotebook(paper, content) ? content : null));
      }
      for (const note of this.state.knowledge.notes ?? []) {
        const linked = linkedById.get(note.id);
        if (linked) {
          assets.push(await this.readBackupAsset(linked.last_seen_path || note.preferred_path, "topic_note", note.id));
        } else {
          assets.push({ role: "topic_note", owner_id: note.id, path: normalizePath(note.preferred_path), content: null });
        }
      }
      for (const inspection of inspections) {
        const { studentPath, answerPath } = inspection.pack;
        if (!isVaultMarkdown(studentPath) || !isVaultMarkdown(answerPath) || studentPath === answerPath) {
          throw new Error(t("重练卷登记路径无效，请核对后重新备份"));
        }
        if (inspection.status === "unknown") {
          throw new Error(t("重练卷状态未知，已暂停备份：{id}；{reason}", {
            id: inspection.pack.id,
            reason: inspection.reason,
          }));
        }
        const content = inspection.status === "available";
        assets.push({
          role: "practice_student",
          owner_id: inspection.pack.id,
          path: normalizePath(inspection.pack.studentPath),
          content: content ? inspection.student ?? null : null,
        });
        assets.push({
          role: "practice_answer",
          owner_id: inspection.pack.id,
          path: normalizePath(inspection.pack.answerPath),
          content: content ? inspection.answer ?? null : null,
        });
      }
      // attempts.jsonl 中本就没有 tags 的行导出时保持无 tags，避免把内存补全写进备份。
      const rawAttempts = await this.readJsonLines<Attempt>(this.path("attempts.jsonl"));
      const untagged = new Set(rawAttempts.filter(item => !Array.isArray(item.tags)).map(item => item.attempt_id));
      const exportState: NotebookState = {
        ...this.state,
        attempts: this.state.attempts.map(item => {
          if (!untagged.has(item.attempt_id)) return item;
          const { tags: _tags, ...rest } = item;
          return rest as Attempt;
        }),
      };
      return createBackupEnvelope({
        state: exportState,
        packages: inspections.map(item => item.pack),
        assets,
        deletionRecords: deletions.records,
        undoneImports: importReg.undone,
        exportedAt: nowIso(),
        ...(sourceVersion ? { sourceVersion } : {}),
      });
    });
  }

  private async currentFiles(paths: string[]): Promise<Record<string, string | null>> {
    const files: Record<string, string | null> = {};
    for (const path of new Set(paths)) {
      const normalized = normalizePath(path);
      files[normalized] = await this.app.vault.adapter.exists(normalized)
        ? await this.app.vault.adapter.read(normalized)
        : null;
    }
    return files;
  }

  async previewBackupImport(raw: string): Promise<BackupImportPlan> {
    return this.serialize(async () => {
      try {
        if (await this.app.vault.adapter.exists(this.path("pending-save.json"))) {
          return invalidBackupPlan(t("请先刷新，完成上一次保存后再预检"));
        }
        return (await this.prepareBackupImport(raw)).plan;
      } catch (error) {
        return invalidBackupPlan(error instanceof Error ? error.message : String(error));
      }
    }, false);
  }

  private async prepareBackupImport(raw: string) {
    const backup = parseBackup(raw);
    const { state } = await this.readTables();
    const inspections = await this.readPracticeInspections();
    const packages = inspections.map(item => item.pack);
    alignPracticeBackup(backup, inspections);
    await checkPracticeBackup(this.app, this.paperFolder, state, packages, backup, "preview");
    const files = await this.currentFiles(backup.assets.filter(asset => asset.content !== null).map(asset => asset.path));
    // 先读原文再解析，保证解析与后续写入基于同一份文本，避免两次读取间被改动。
    const deletionRaw = await this.deletionRegistryRaw();
    const importRaw = await this.importRegistryRaw();
    const deletions = parseDeletionRegistry(deletionRaw);
    if (deletions.errors.length) throw new Error(deletions.errors.join(t("；")));
    const importReg = parseImportRegistry(importRaw);
    if (importReg.errors.length) throw new Error(importReg.errors.join(t("；")));
    const plan = planBackupImport({
      state, packages, backup, files,
      deletionRecords: deletions.records,
      undoneImports: importReg.undone,
    });
    if (plan.counts.practice_packages.conflicts || plan.counts.practice_packages.invalid) {
      throw new Error(t("重练卷文件或来源与当前题库冲突，请核对后重新导入"));
    }
    this.backupImportEvidence.set(plan, JSON.stringify([raw, this.dataFolder, this.paperFolder, plan, files, packages, deletionRaw, importRaw, state]));
    return { backup, packages, state, files, plan, deletions, importReg, deletionRaw, importRaw };
  }

  async importBackup(raw: string, confirmed?: BackupImportPlan): Promise<BackupImportResult> {
    // 携带确认计划时跳过 serialize 的自动 readState：由预检证据核对判断是否过期，避免过期确认引发额外写入。
    return this.serialize(async () => {
      const folder = this.dataFolder;
      const paperFolder = this.paperFolder;
      const manifest = this.path("practice_packages.json");
      const adapter = this.app.vault.adapter;
      const readManifest = async () => await adapter.exists(manifest) ? await adapter.read(manifest) : "";
      const before = await readManifest();
      const { backup, packages, state, files, plan, deletions, importReg, deletionRaw, importRaw } = await this.prepareBackupImport(raw);
      if (confirmed && this.backupImportEvidence.get(confirmed) !== this.backupImportEvidence.get(plan)) {
        throw new Error(t("题库或重练卷清单已变化，请重新预检"));
      }
      if (!plan.valid) throw new Error(plan.error || t("备份导回预检失败"));
      this.state = state;
      if (await this.app.vault.adapter.exists(this.path("pending-save.json"))) {
        throw new Error(t("请先刷新，完成上一次保存"));
      }

      const createPaths = backup.assets.filter(asset => {
        const current = files[normalizePath(asset.path)];
        return current === null && asset.content !== null && plan.selection.assets.includes(asset.path);
      });
      for (const asset of createPaths) {
        const normalized = normalizePath(asset.path);
        if (await this.app.vault.adapter.exists(normalized)) throw new Error(t("{path} 在预检后新出现，请刷新后重新预检", { path: normalized }));
      }
      const addedPapers = backup.data.papers.filter(item => plan.selection.papers.includes(item.id));
      const addedQuestions = backup.data.questions.filter(item => plan.selection.questions.includes(item.qid));
      const addedLinks = backup.data.paper_links.filter(item => plan.selection.paper_links.includes(`${item.paper_id}\n${item.qid}`));
      const cardAdjustments = new Map((plan.cardAdjustments ?? []).map(card => [card.qid, card]));
      const addedCards = backup.data.cards
        .filter(item => plan.selection.cards.includes(item.qid))
        .map(item => cardAdjustments.get(item.qid) ?? item);
      const addedAttempts = backup.data.attempts.filter(item => plan.selection.attempts.includes(item.attempt_id));
      const addedRounds = backup.data.rounds.filter(item => plan.selection.rounds.includes(item.round_id));
      const addedTopics = (backup.data.knowledge.topics ?? []).filter(item => plan.selection.topics.includes(item.id));
      const addedNotes = (backup.data.knowledge.notes ?? []).filter(item => plan.selection.notes.includes(item.id));
      const addedCauses = Object.fromEntries(Object.entries(backup.data.knowledge.causes)
        .filter(([key]) => plan.selection.causes.includes(key)));
      const addedPackages = backup.data.practice_packages.filter(item => plan.selection.practice_packages.includes(item.id));
      const addedPendingReviews = backup.data.pending_reviews.filter(item => plan.selection.pending_reviews.includes(item.attempt_id));

      const rounds = [...this.state.rounds, ...structuredClone(addedRounds)];
      const next: NotebookState = {
        ...this.state,
        papers: [...this.state.papers, ...structuredClone(addedPapers)],
        questions: [...this.state.questions, ...structuredClone(addedQuestions)],
        paper_links: [...this.state.paper_links, ...structuredClone(addedLinks)],
        cards: [...this.state.cards, ...structuredClone(addedCards)],
        knowledge: {
          paths: [...new Set([...this.state.knowledge.paths, ...backup.data.knowledge.paths])],
          causes: { ...this.state.knowledge.causes, ...structuredClone(addedCauses) },
          topics: [...(this.state.knowledge.topics ?? []), ...structuredClone(addedTopics)],
          notes: [...(this.state.knowledge.notes ?? []), ...structuredClone(addedNotes)],
        },
        attempts: [...this.state.attempts, ...structuredClone(addedAttempts)],
        rounds,
        daily_log: {},
        config: this.state.config,
        pending_reviews: [...this.state.pending_reviews, ...structuredClone(addedPendingReviews)],
      };
      const importedEvaluatedIds = new Set(next.attempts.map(item => item.attempt_id));
      next.pending_reviews = next.pending_reviews.filter(item => !importedEvaluatedIds.has(item.attempt_id));
      next.daily_log = rebuildDailyLog(next.attempts);
      const packageManifest = [...packages, ...structuredClone(addedPackages)];
      const packageRaw = addedPackages.length
        ? JSON.stringify(packageManifest, null, 2) + "\n"
        : undefined;
      const changed = addedPapers.length + addedQuestions.length + addedLinks.length + addedCards.length
        + addedAttempts.length + addedRounds.length + addedTopics.length + addedNotes.length
        + Object.keys(addedCauses).length + addedPackages.length + addedPendingReviews.length
        + plan.deletionRecords.length + plan.undoneImports.length;
      const conflicts = Object.values(plan.counts).reduce((total, item) => total + item.conflicts, 0);
      const invalid = Object.values(plan.counts).reduce((total, item) => total + item.invalid, 0);
      const created: CreatedMarkdown[] = [];
      const assertCurrent = async (expected = state, manifestText = before) => {
        const latest = (await this.readTables()).state;
        if (manifestText !== await readManifest() || folder !== this.dataFolder || paperFolder !== this.paperFolder
          || JSON.stringify(latest) !== JSON.stringify(expected)) {
          throw new Error(t("题库或重练卷清单已变化，请重新预检"));
        }
      };
      const prePublish = async () => {
        if (JSON.stringify(await this.currentFiles(Object.keys(files))) !== JSON.stringify(files)) {
          throw new Error(t("题库或重练卷清单已变化，请重新预检"));
        }
        if (await this.deletionRegistryRaw() !== deletionRaw || await this.importRegistryRaw() !== importRaw) {
          throw new Error(t("题库或重练卷清单已变化，请重新预检"));
        }
        await assertCurrent();
      };
      const afterPublish = async () => {
        for (const { path, content } of createPaths) {
          created.push({ file: await this.writeMarkdown(path, content), path, text: content });
        }
        for (const { path, content } of createPaths) {
          const text = await adapter.read(normalizePath(path)).catch(() => null);
          if (text !== content) throw new Error(t("备份文件核验失败，写入期间已变化或无法读取：{path}", { path }));
        }
        if (backup.data.practice_packages.length) {
          await checkPracticeBackup(this.app, paperFolder, next, packages, backup, "written", created);
        }
        await assertCurrent();
      };
      await prePublish();
      try {
        const extras: Extra[] = [];
        if (packageRaw) extras.push({ name: "practice_packages", before: hash16(before), text: packageRaw });
        if (plan.deletionRecords.length) extras.push({
          name: "deletion_registry",
          before: hash16(deletionRaw),
          // 合并后的登记表保持最新删除记录在前。
          text: serializeDeletionRegistryText(
            [...deletions.records, ...plan.deletionRecords]
              .sort((a, b) => b.deleted_at.localeCompare(a.deleted_at)),
          ),
        });
        if (plan.undoneImports.length) extras.push({
          name: "import_registry",
          before: hash16(importRaw),
          text: serializeImportRegistryText(importReg.records, [...importReg.undone, ...plan.undoneImports]),
        });
        if (changed || createPaths.length) {
          await this.persist(next, [], undefined, [], true, extras.length ? extras : undefined, prePublish, {
            actions: createPaths.map(asset => ({
              path: normalizePath(asset.path),
              before: hash16(""),
              content: asset.content,
            })),
          }, afterPublish);
          this.state = (await this.readTables()).state;
        } else await afterPublish();
      } catch (error) {
        if (await adapter.exists(joinPath(folder, "pending-save.json"))) throw error;
        return rollbackCreatedFiles(this.app.vault, created, error);
      }
      return {
        added: changed,
        unchanged: changed ? 0 : 1,
        conflicts,
        invalid,
        assetsCreated: created.length,
      };
    }, !confirmed);
  }

  private async finishSave(transaction: VaultTransaction, pending: PendingSave): Promise<void> {
    // 同一毫秒可能有多个导入，待完成的记录一定是最后一条。
    const last = parseImportRegistry(await this.importRegistryRaw()).records.at(-1);
    const record = last && last.created_at === pending.generatedAt ? last : undefined;
    if (pending.source) {
      const { paperId, original } = pending.source;
      const paper = this.state.papers.find(item => item.id === paperId);
      if (!paper) throw new Error(t("待恢复的原卷不存在"));
      const template = await this.readTemplate(PAPER_TEMPLATE_FILE, defaultPaperTemplate());
      const content = record?.paper.id === paperId
        ? record.source_after
        : generatePaperMarkdown(this.state, paper, template, pending.generatedAt);
      const file = this.app.vault.getAbstractFileByPath(paper.path);
      if (original === null && !file) {
        await this.writeMarkdownWithTemplater(paper.path, content);
      } else if (file instanceof TFile) {
        const current = await this.app.vault.read(file);
        if (original !== null && current === original && isPaperDraft(paper.path, current)) {
          await this.replaceUnchanged(file, original, content);
          await this.renderTemplate(file, content);
        } else if (!current.includes(paper.import_key || paper.id)) {
          this.notify(t("原卷已修改，已保留你的版本。请核对 {path}", { path: paper.path }));
        }
      } else {
        this.notify(t("原卷已移动，请核对路径 {path}", { path: paper.path }));
      }
    }
    for (const id of pending.notebooks) {
      try {
        await this.syncNotebook(id, pending.generatedAt, record?.paper.id === id ? record.notebook_after : undefined);
      } catch (error) {
        // 内容归属冲突需要人工核对，重放同一笔保存也不能授权覆盖。
        if (!(error instanceof NotebookIdentityError)) throw error;
        this.notify(error.message);
      }
    }
    await transaction.clear(pending);
  }

  async renamePaperPath(from: string, to: string): Promise<boolean> {
    if (!this.loadedFolder && !(await this.app.vault.adapter.exists(this.path("papers.json")))) return false;
    return this.serialize(async () => {
      const papers = this.state.papers.map(paper => ({
        ...paper,
        path: movedPath(paper.path, from, to),
        nb_path: movedPath(paper.nb_path, from, to),
      }));
      return this.savePaperPaths(papers);
    });
  }

  private async savePaperPaths(papers: Paper[]): Promise<boolean> {
    const changed = papers.filter((paper, i) =>
      paper.path !== this.state.papers[i].path || paper.nb_path !== this.state.papers[i].nb_path,
    );
    if (!changed.length) return false;
    const paths = papers.flatMap(paper => [paper.path, paper.nb_path]);
    if (new Set(paths).size !== paths.length) throw new Error(t("已有卷子使用此路径，请换一个位置"));
    const ids: string[] = [];
    for (const paper of changed) {
      const file = this.app.vault.getAbstractFileByPath(paper.nb_path);
      if (!(file instanceof TFile)) continue;
      if (matchesNotebook(paper, await this.app.vault.read(file))) ids.push(paper.id);
      else this.notify(t("随卷笔记身份不符，已跳过同步：{path}", { path: paper.nb_path }));
    }
    await this.persist({ ...this.state, papers }, [], undefined, ids);
    return true;
  }

  async removeDeletedPaper(path: string, paperId: string, sourceVersion = ""): Promise<void> {
    return this.serialize(async () => {
      if (!this.state.papers.some(paper => paper.id === paperId && paper.path === path)) return;
      if (await this.app.vault.adapter.exists(path)) return;
      const deletedAt = nowIso();
      const record = createDeletedPaperRecord(this.state, paperId, deletedAt, sourceVersion);
      if (!record) return;
      const raw = await this.deletionRegistryRaw();
      const registry = parseDeletionRegistry(raw);
      if (registry.errors.length) throw new Error(t("删除恢复登记无法更新：{error}", { error: registry.errors.join(t("；")) }));
      const next = structuredClone(this.state);
      const result = reconcileMissingPapers(next, id => id !== paperId);
      if (result.removedPaperIds.length) {
        next.daily_log = rebuildDailyLog(next.attempts);
        // 同一卷子更早的登记可能还保留着复习进度，一并留下。
        const records = [record, ...registry.records];
        await this.persist(next, [], undefined, [], true, [{
          name: "deletion_registry",
          before: hash16(raw),
          text: serializeDeletionRegistryText(records),
        }]);
      }
    });
  }

  async restoreDeletedPaper(record: DeletedPaperRecord, expectedFolder = this.dataFolder, choice?: RestoreChoice): Promise<{
    paper: number; questions: number; paper_links: number; cards: number; unchanged: number; replacedCards: number;
  }> {
    return this.serialize(async () => {
      const raw = await this.deletionRegistryRaw();
      const registry = parseDeletionRegistry(raw);
      if (registry.errors.length) throw new Error(t("删除恢复登记无法读取：{error}", { error: registry.errors.join(t("；")) }));
      const current = registry.records.find(item => item.paper.id === record.paper.id && item.deleted_at === record.deleted_at);
      if (!current || current.restored_at) throw new Error(t("删除登记已变化，请刷新后重新操作"));
      if (expectedFolder !== this.dataFolder) throw new Error(t("删除登记已变化，请刷新后重新操作"));
      const plan = await this.planRestore(current);
      const restored = applyDeletedPaperRestore(this.state, current, plan, nowIso(), choice);
      const records = registry.records.flatMap(item => item === current ? restored.leftover ?? [] : item);
      await this.persist(restored.next, [], undefined, [], true, [{
        name: "deletion_registry",
        before: hash16(raw),
        text: serializeDeletionRegistryText(records),
      }]);
      const unchanged = plan.paper.unchanged + plan.questions.unchanged
        + plan.paper_links.unchanged + plan.cards.unchanged;
      return {
        paper: restored.paper.added,
        questions: restored.questions.added,
        paper_links: restored.paper_links.added,
        cards: restored.cards.added,
        unchanged,
        replacedCards: restored.replacedCards,
      };
    });
  }


  private async writeMarkdown(path: string, content: string, notebookOwner?: Paper): Promise<TFile> {
    const normalized = normalizePath(path);
    const parent = normalized.split("/").slice(0, -1).join("/");
    if (parent) await this.ensureFolder(parent);
    const existing = this.app.vault.getAbstractFileByPath(normalized);
    if (notebookOwner && existing instanceof TFile) {
      await this.app.vault.process(existing, current => {
        if (looksLikePracticeFile(current)) {
          throw new NotebookIdentityError(t("目标路径是重练卷文件，拒绝覆盖：{path}", { path: normalized }));
        }
        if (existing.path !== normalized || !matchesNotebook(notebookOwner, current)) {
          throw new NotebookIdentityError(t("随卷笔记归属不明，拒绝覆盖，请核对：{path}", { path: normalized }));
        }
        return content;
      });
      return existing;
    }
    if (existing) throw new Error(t("{path} 不是 Markdown 文件", { path: normalized }));
    return this.app.vault.create(normalized, content);
  }

  /** 读取模板；模板缺失时按 fallback 写入一份默认模板，便于在库里直接改 */
  private async readTemplate(fileName: string, fallback: string): Promise<string> {
    const folder = cleanFolder(this.getSettings().templateFolder || "");
    if (!folder) return fallback;
    const path = normalizePath(joinPath(folder, fileName));
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) return this.app.vault.read(existing);
    if (existing) return fallback;
    try {
      await this.writeMarkdown(path, fallback);
    } catch {
      return fallback;
    }
    return fallback;
  }

  /**
   * 写入生成好的 Markdown；若模板里带 `<% ... %>` 且 Templater 已启用，
   * 交给 Templater 按目标文件解析后再落盘（未启用时标签保持原样）。
   */
  private async writeMarkdownWithTemplater(path: string, content: string, notebookOwner?: Paper): Promise<TFile> {
    const file = await this.writeMarkdown(path, content, notebookOwner);
    await this.renderTemplate(file, content);
    return file;
  }

  private async replaceUnchanged(file: TFile, expected: string, text: string): Promise<void> {
    await this.app.vault.process(file, current => {
      if (current !== expected) throw new Error(t("文件已修改，请核对 {path}", { path: file.path }));
      return text;
    });
  }

  private async renderTemplate(file: TFile, content: string): Promise<void> {
    if (!hasTemplaterTag(content) || !canRenderWithTemplater(this.app)) return;
    const rendered = await renderWithTemplater(this.app, content, file);
    if (rendered !== null && rendered !== content) await this.replaceUnchanged(file, content, rendered);
  }

  private async syncNotebook(paperId: string, updatedAt = nowIso(), overrideAfter?: string): Promise<void> {
    const paper = this.state.papers.find(item => item.id === paperId);
    if (!paper) return;
    if (this.state.papers.some(item => item.path === paper.nb_path)) throw new Error(t("随卷笔记路径与原卷冲突"));
    const template = await this.readTemplate(NOTEBOOK_TEMPLATE_FILE, defaultNotebookTemplate());
    const content = overrideAfter ?? generateNotebookMarkdown(this.state, paper, template, updatedAt);
    if (!matchesNotebook(paper, content)) throw new NotebookIdentityError(t("随卷模板身份字段冲突，请核对 {path}", { path: paper.nb_path }));
    await this.writeMarkdownWithTemplater(paper.nb_path, content, paper);
  }

  async previewMarkdown(paperId: string, kind: "paper" | "notebook"): Promise<{ path: string; body: string }> {
    const paper = this.state.papers.find(item => item.id === paperId);
    if (!paper) throw new Error(t("卷子不存在"));
    if (kind === "paper") {
      const { file, content } = await resolveOriginal(this.app, paper, linkedQuestions(paper.id, this.state.paper_links, this.state.questions));
      return { path: file.path, body: content };
    }
    // 笔记本可能被移动且无重命名事件，先尝试重新定位。
    const [located] = await reconnectPapers(this.app, [paper]);
    const path = located.nb_path;
    const body = await this.app.vault.adapter.read(path);
    if (!matchesNotebook(paper, body)) throw new Error(t("随卷笔记身份不符，已跳过同步：{path}", { path }));
    return { path, body };
  }

  private async allocatePaperPaths(title: string): Promise<{ path: string; nb_path: string }> {
    const paths = this.paperPaths(title);
    if (await this.app.vault.adapter.exists(paths.path) || await this.app.vault.adapter.exists(paths.nb_path)) {
      throw new Error(t("目标文件已存在：{path}。请先确认这是否是同一份卷子，再更换标题或整理旧文件", { path: paths.path }));
    }
    return paths;
  }

  private nextQuestionNo(state: NotebookState): number {
    return state.questions.reduce((max, question) => Math.max(max, question.question_no || 0), 0) + 1;
  }

  private nextQuestionId(state: NotebookState, questionIdentity: string, stemKeyValue: string, deletionRecords: DeletedPaperRecord[]): string {
    const taken = (qid: string) => state.questions.some((question) => question.qid === qid) ||
      deletionRecords.some((record) => record.questions.some((item) => item.qid === qid && questionKey(item.stem, item.options) !== questionIdentity));
    const base = `q-${hash16(questionIdentity).slice(0, 10)}`;
    if (!taken(base)) {
      for (const record of deletionRecords) {
        for (const item of record.questions) {
          if (questionKey(item.stem, item.options) === questionIdentity && item.stem_key === stemKeyValue && !taken(item.qid)) return item.qid;
        }
      }
      return base;
    }
    let index = 2;
    while (taken(`${base}-${index}`)) index += 1;
    return `${base}-${index}`;
  }

  private bumpDaily(state: NotebookState, date: string, isCorrect: boolean): void {
    const current: DailyRecord = { ...(state.daily_log[date] || emptyDailyRecord()) };
    current.attempts += 1;
    if (isCorrect) current.correct += 1;
    else current.wrong += 1;
    state.daily_log[date] = current;
  }

  async saveQuestion(input: QuestionInput, previous?: Question): Promise<void> {
    return this.serialize(async () => {
      if (previous) {
        // 编辑前为旧手写卷留存原文件来源行指纹（E2）
        const state = this.state;
        const papers = await Promise.all(state.papers.map(async (paper) => {
          if (paper.markdown_contract === "structured" || paper.source_basis) return paper;
          // 只保留已关联到当前题目的论文
          const links = state.paper_links.filter(l => l.paper_id === paper.id && l.qid === previous.qid);
          if (!links.length) return paper;
          try {
            const basis = legacySourceBasis(paper, await this.sourceText(paper.path), linkedQuestions(paper.id, state.paper_links, state.questions));
            return basis ? { ...paper, source_basis: basis } : paper;
          } catch { return paper; }
        }));
        await this.persist(editQuestion({ ...state, papers }, previous, input), [previous.qid]);
        return;
      }
      const item = prepareQuestion(input);
      const qkey = questionKey(item.stem, item.options);
      if (this.state.questions.some(q => questionKey(q.stem, q.options) === qkey)) throw new Error(t("题库已存在相同题干"));
      const title = `${t("单题")}-${this.nextQuestionNo(this.state)}`;
      const paths = this.paperPaths(title);
      const adapter = this.app.vault.adapter;
      const taken = await adapter.exists(paths.path) || await adapter.exists(paths.nb_path);
      await this.importBatch(taken ? title + "-" + makeId("q") : title, [item]);
    });
  }

  async importPaper(
    title: string, items: ParsedQuestion[], sourcePath = "", expectedSource?: string, sourceVersion = "",
  ): Promise<ImportResult> {
    return this.serialize(() => this.importBatch(title, items, sourcePath, expectedSource, sourceVersion));
  }

  private async importBatch(
    title: string, items: ParsedQuestion[], sourcePath = "", expectedSource?: string, sourceVersion = "",
  ): Promise<ImportResult> {
    if (!items.length) throw new Error(t("没有可导入的题目"));
    if (items.some((item) => !item.answer.trim())) throw new Error(t("请补齐标准答案后再导入"));
    const date = todayString();
    const timestamp = nowIso();
    const paperTitle = safeFileName(title.trim() || `${t("新建卷")}-${date}`);
    const { accepted, skipped, wrong, added, reused, pending, unresolved } = planImport(this.state.questions, items);
    if (unresolved) throw new Error(t("请先在核对题目中选择题型"));
    const rows = sourceRows(items);
    const importKey = stemKey(`${paperTitle}\n${rows.map(row => row.key).join("\n")}`);
    const newKeys = rows.map(row => row.key);
    const newDedupKeys = newKeys.filter((key, index, all) => all.indexOf(key) === index);
    const existingPaper = this.state.papers.find((entry) => {
      if (entry.title !== paperTitle) return false;
      // 相同导入指纹视为重复，即使源文件文本后来被改过。
      if (entry.import_key === importKey) return true;
      // 有来源行指纹的卷按整行序列比较，旧卷退回去重后的已关联题目指纹。
      const oldKeys = entry.source_basis
        ? entry.source_basis.rows.map(row => row.key)
        : [...new Set(linkedQuestions(entry.id, this.state.paper_links, this.state.questions).map(sourceKey))];
      const compare = entry.source_basis ? newKeys : newDedupKeys;
      return compare.length === oldKeys.length && compare.every((key, index) => key === oldKeys[index]);
    });
    if (existingPaper) throw new Error(t("「{title}」已导入过。如需再次导入，请先修改标题或内容", { title: existingPaper.title }));
    const rawSourcePath = sourcePath.trim();
    const normalizedSourcePath = rawSourcePath ? normalizePath(rawSourcePath) : "";
    if (normalizedSourcePath && !(await this.app.vault.adapter.exists(normalizedSourcePath))) {
      throw new Error(t("导入来源不存在：{path}", { path: normalizedSourcePath }));
    }
    if (normalizedSourcePath && !/\.md$/i.test(normalizedSourcePath)) {
      throw new Error(t("导入来源必须是 Markdown 文件：{path}", { path: normalizedSourcePath }));
    }
    if (normalizedSourcePath && this.state.papers.some((entry) => entry.path === normalizedSourcePath)) {
      throw new Error(t("该 Markdown 已经登记为一份卷子：{path}", { path: normalizedSourcePath }));
    }
    const raw = normalizedSourcePath ? await this.app.vault.adapter.read(normalizedSourcePath) : null;
    if (raw !== null && looksLikePracticeFile(raw)) throw new Error(t("这是重练文件，不能作为原卷导入"));
    if (expectedSource !== undefined && raw !== expectedSource) throw new Error(t("原卷已修改，请重新读取并检查后导入"));
    const generated = raw !== null && isPaperDraft(normalizedSourcePath, raw);
    // 手写来源按来源文件实际内容登记行指纹，生成或无来源时退回本次接受的题目。
    let basisRows = rows;
    if (raw !== null && !generated) {
      const parsed = parseBatchInput(raw);
      if (!parsed.error && parsed.items.length) basisRows = sourceRows(parsed.items);
    }
    const paperTemplate = await this.readTemplate(PAPER_TEMPLATE_FILE, defaultPaperTemplate());
    const notebookTemplate = await this.readTemplate(NOTEBOOK_TEMPLATE_FILE, defaultNotebookTemplate());
    const paths = normalizedSourcePath ? this.paperPaths(paperTitle, normalizedSourcePath) : await this.allocatePaperPaths(paperTitle);
    if (this.state.papers.some(item => [item.path, item.nb_path].some(path => path === paths.path || path === paths.nb_path))) {
      throw new Error(t("该文件已关联卷子，请选择其他文件"));
    }
    if (await this.app.vault.adapter.exists(paths.nb_path)) {
      throw new Error(t("目标错题本已存在：{path}。请先确认是否重复导入", { path: paths.nb_path }));
    }
    const paperId = generated ? draftId(normalizedSourcePath) : makeId("paper");
    if (this.state.papers.some((entry) => entry.id === paperId)) {
      throw new Error(t("原卷标识已存在：{id}。请新建一份原卷再导入", { id: paperId }));
    }
    const markdownContract: Paper["markdown_contract"] = normalizedSourcePath
      ? generated
        ? "structured"
        : "heading"
      : usesStructuredTemplate(paperTemplate)
        ? "structured"
        : "heading";
    const paper: Paper = {
      id: paperId,
      title: paperTitle,
      ...paths,
      created_at: date,
      markdown_contract: markdownContract,
      import_key: importKey,
      source_basis: { version: 1, rows: basisRows },
    };
    const next = {
      ...this.state,
      papers: [...this.state.papers, paper],
      questions: [...this.state.questions],
      paper_links: [...this.state.paper_links],
      cards: structuredClone(this.state.cards),
      daily_log: { ...this.state.daily_log },
      pending_reviews: [...this.state.pending_reviews],
    };
    const importRegistry = await this.readImportRegistry();
    if (importRegistry.errors.length) throw new Error(t("导入撤销登记无法更新：{error}", { error: importRegistry.errors.join(t("；")) }));
    const newAttempts: Attempt[] = [];
    const pendingReviews: PendingReview[] = [];
    const importedCauses: Record<string, string[]> = {};
    const deletionRecords = (await this.readDeletionRegistry()).records;
    for (const row of accepted) {
      const { item, key, qkey, existing, result, labels, causes, pending } = row;
      let question = existing;
      if (!question) {
        question = {
          qid: this.nextQuestionId(next, qkey, key, deletionRecords),
          question_no: this.nextQuestionNo(next),
          title: questionTitle(item.stem),
          type: item.type,
          stem: item.stem,
          stem_key: key,
          options: [...item.options],
          answer: item.answer,
          explain: item.explain,
          tags: labels,
        };
        next.questions.push(question);
      }
      row.qid = question.qid;

      const localBlockId = `q${String(item.order).padStart(2, "0")}-${question.qid.replace(/^q-/, "").slice(0, 8)}`;
      if (!next.paper_links.some((entry) => entry.paper_id === paper.id && entry.qid === question.qid)) {
        next.paper_links.push({
          paper_id: paper.id,
          qid: question.qid,
          order: item.order,
          local_block_id: localBlockId,
        });
      }
      if (pending) {
        const attemptId = makeId("att");
        const record = {
          attempt_id: attemptId,
          qid: question.qid,
          paper_id: paper.id,
          timestamp,
          student_answer: item.student_answer,
          causes: [...causes],
          basis: questionSnapshot(question, item.order),
        };
        next.pending_reviews.push(record);
        pendingReviews.push(record);
        continue;
      }
      if (!result) continue;
      let dueAfter: string | null = null;
      let actionTaken = t("首作答对；不收录错题本");
      const attemptId = makeId("att");
      if (!result.ok) {
        const transition = schedulePractice(next.cards, question.qid, false, item.student_answer, next.config, date, timestamp);
        dueAfter = transition.dueAfter;
        actionTaken = transition.actionTaken;
      } else {
        const existing = next.cards.find((entry) => entry.qid === question.qid);
        dueAfter = existing?.schedule.due_date ?? null;
        if (existing) actionTaken = t("首作答对；保留该题既有复习状态");
      }
      if (causes.length) importedCauses[attemptId] = causes;
      newAttempts.push({
        attempt_id: attemptId,
        qid: question.qid,
        timestamp,
        scene: "first_attempt",
        judge_mode: "auto",
        paper_id: paper.id,
        source_ref: `${paper.path}#${questionHeading(item.order, question)}`,
        student_answer: item.student_answer,
        is_correct: result.ok,
        action_taken: actionTaken,
        due_after: dueAfter,
        tags: [...question.tags],
      });
      this.bumpDaily(next, date, result.ok);
    }

    if (Object.keys(importedCauses).length) {
      next.knowledge = { ...next.knowledge, causes: { ...next.knowledge.causes, ...importedCauses } };
    }
    next.attempts = next.attempts.concat(newAttempts);
    const qids = next.paper_links.filter(link => link.paper_id === paper.id).map(link => link.qid);
    const acceptedQids = [...new Set(accepted.map(row => row.existing?.qid ?? row.qid)
      .filter((qid): qid is string => Boolean(qid)))];
    const newQuestionIds = [...new Set(accepted.flatMap(row => row.existing ? [] : [row.qid])
      .filter((qid): qid is string => Boolean(qid)))];
    const importRecord = createImportUndoRecord(this.state, next, {
      paper,
      newQuestionIds,
      affectedQuestionIds: acceptedQids,
      attempts: newAttempts,
      pendingIds: pendingReviews.map(item => item.attempt_id),
      sourcePath: normalizedSourcePath || paper.path,
      sourceBefore: raw,
      sourceAfter: generatePaperMarkdown(next, paper, paperTemplate, timestamp),
      createdAt: timestamp,
      sourceVersion,
      importId: makeId("import"),
      notebookAfter: generateNotebookMarkdown(next, paper, notebookTemplate, timestamp),
    });
    const importRegistryRaw = await this.importRegistryRaw();
    const parsedRegistry = parseImportRegistry(importRegistryRaw);
    if (parsedRegistry.errors.length) {
      throw new Error(t("导入撤销登记无法更新：{error}", { error: parsedRegistry.errors.join(t("；")) }));
    }
    const importRecords = [...parsedRegistry.records, importRecord];
    if (normalizedSourcePath && await this.app.vault.adapter.read(normalizedSourcePath) !== raw) {
      throw new Error(t("原卷已修改，请重新读取并检查后导入"));
    }
    await this.persist(next, qids, !normalizedSourcePath || generated ? { paperId, original: raw } : undefined, [], true, [{
      name: "import_registry",
      before: hash16(importRegistryRaw),
      text: serializeImportRegistryText(importRecords, parsedRegistry.undone),
      generated_at: timestamp,
    }]);
    return { paper, added, reused, wrong, attempts: newAttempts.length, pending, skipped };
  }

  async updateKnowledge(change: KnowledgeChange, active?: () => boolean): Promise<void> {
    return this.serialize(async () => {
      if (active && !active()) throw new Error(t("分析已停止，请重新开始"));
      if (change.kind === "move" || change.kind === "merge") {
        const scan = await this.scanKnowledgeNotes();
        const conflicts = planKnowledgeChangeNotes(
          this.state,
          change,
          scan.occupiedPaths,
          { scanned: scan.scanned },
        );
        if (conflicts.length) throw new Error(describeNoteConflicts(conflicts));
      }
      const next = changeKnowledge(this.state, change);
      if (next.knowledge === this.state.knowledge && next.questions === this.state.questions) return;
      await this.syncKnowledgeChangeNotes(next, change);
      if ((change.kind === "move" || change.kind === "merge") && this.currentSaveReceipt?.status !== 'recovering') await this.reconcileTopicNotes();
    });
  }

  /** 只读扫描知识点笔记与身份；供移动 / 合并前预检与写前复查共用。 */
  async knowledgeNoteScan(): Promise<Array<{ file_path: string; note_id: string | null; topic_id: string | null; topic_path: string | null }>> {
    return this.serialize(async () => {
      const scan = await this.scanKnowledgeNotes();
      return scan.scanned.map(note => ({ file_path: note.file_path, note_id: note.note_id, topic_id: note.topic_id, topic_path: note.topic_path }));
    });
  }
  /**
   * 语义路径变更时，登记表只是缓存；标准位置的实体笔记要一起改名。
   * 目录外移动过的笔记仍保持外部位置，只更新 frontmatter 的语义路径。
   */
  private async syncKnowledgeChangeNotes(next: NotebookState, change: KnowledgeChange): Promise<void> {
    if (change.kind !== "move" && change.kind !== "merge") return this.persist(next);
    const adapter = this.app.vault.adapter;
    const scan = await this.scanKnowledgeNotes();
    const oldTopics = this.state.knowledge.topics ?? [];
    const nextTopics = next.knowledge.topics ?? [];
    const notes = next.knowledge.notes ?? [];
    const operations: Array<{
      source: string;
      target: string;
      topicPath: string;
      topicId: string;
      noteId: string;
    }> = [];
    for (const topic of oldTopics) {
      if (topic.status !== "active" || !belongsTo(topic.path, change.from)) continue;
      const note = notes.find(item => item.topic_id === topic.id);
      if (!note) continue;
      const nextTopic = nextTopics.find(item => item.id === topic.id);
      if (!nextTopic) continue;
      const linked = scan.reconciliation.linked.filter(item => item.note_id === note.id && item.topic_id === topic.id);
      if (linked.length !== 1) throw new Error(t("数据已更新，请重新打开学习卡"));
      const lastSeen = linked[0].last_seen_path;
      const canonicalSource = topicNotePath(topic.path);
      const canonicalTarget = topicNotePath(nextTopic.path);
      const source = lastSeen ?? canonicalSource;
      const target = source === canonicalSource ? canonicalTarget : source;
      operations.push({ source, target, topicPath: nextTopic.path, topicId: topic.id, noteId: note.id });
    }
    if (!operations.length) return this.persist(next);

    const readVerified = async (path: string, expectedNoteId: string, expectedTopicId: string): Promise<string> => {
      const raw = await adapter.read(path);
      if (looksLikePracticeFile(raw)) throw new Error(t("知识点笔记与重练卷冲突，请核对文件"));
      const meta = parseKnowledgeNoteMeta(raw);
      if (meta.note_id !== expectedNoteId || meta.topic_id !== expectedTopicId) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      return raw;
    };
    const compareAndWrite = async (path: string, expected: string, replacement: string): Promise<string> => {
      const update = (raw: string) => {
        if (raw !== expected) throw new Error(t("数据已更新，请重新打开学习卡"));
        return replacement;
      };
      if (typeof adapter.process === "function") return adapter.process(path, update);
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || file.path !== path) throw new Error(t("数据已更新，请重新打开学习卡"));
      return this.app.vault.process(file, update);
    };

    const targetByLower = new Map<string, string>();
    for (const operation of operations) {
      const lower = operation.target.toLowerCase();
      const collision = targetByLower.get(lower);
      if (collision) {
        throw new Error(t("知识点笔记目标冲突，请改名后重试：{first}、{second}", {
          first: collision,
          second: operation.target,
        }));
      }
      targetByLower.set(lower, operation.target);
      if (operation.source !== operation.target && await adapter.exists(operation.target)) {
        throw new Error(t("{path} 已存在，未覆盖", { path: operation.target }));
      }
    }
    const renamed: Array<{ operation: (typeof operations)[number]; content: string; written: string }> = [];
    try {
      for (const operation of operations) {
        const content = await readVerified(operation.source, operation.noteId, operation.topicId);
        const written = withKnowledgeNoteMeta(content, {
          note_id: operation.noteId,
          topic_id: operation.topicId,
          topic_path: operation.topicPath,
        });
        if (operation.source !== operation.target) {
          const parent = operation.target.split("/").slice(0, -1).join("/");
          if (parent) await this.ensureFolder(parent);
          if (await adapter.exists(operation.target)) {
            throw new Error(t("{path} 已存在，未覆盖", { path: operation.target }));
          }
          await adapter.rename(operation.source, operation.target);
        }
        renamed.push({ operation, content, written });
        await compareAndWrite(operation.target, content, written);
      }
      await this.persist(next);
    } catch (error) {
      const rollbackFailures: string[] = [];
      for (let index = renamed.length - 1; index >= 0; index -= 1) {
        const rollback = renamed[index];
        try {
          const { operation, content, written } = rollback;
          const { noteId, topicId } = operation;
          const current = await readVerified(operation.target, noteId, topicId);
          if (current !== written && current !== content) {
            throw new Error(t('数据已更新，请重新打开学习卡'));
          }
          if (operation.source !== operation.target) {
            if (await adapter.exists(operation.source)) {
              throw new Error(t('{path} 已存在，未覆盖', { path: operation.source }));
            }
            await adapter.rename(operation.target, operation.source);
          }
          if ((await readVerified(operation.source, noteId, topicId)) !== current) {
            throw new Error(t('数据已更新，请重新打开学习卡'));
          }
          if (current !== content) {
            await compareAndWrite(operation.source, current, content);
          }
        } catch (rollbackError) {
          rollbackFailures.push(t("{path}：{detail}", {
            path: rollback.operation.source,
            detail: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
          }));
        }
      }
      if (!rollbackFailures.length) throw error;
      const originalMessage = error instanceof Error ? error.message : String(error);
      throw new Error(t("知识点笔记迁移失败：{error}；回滚失败：{rollback}", {
        error: originalMessage,
        rollback: rollbackFailures.join(t("；")),
      }));
    }
  }

  private async scanKnowledgeNotes(): Promise<KnowledgeNoteScan> {
    const scanned: ScannedKnowledgeNote[] = [];
    const occupiedPaths = new Set<string>();
    const topicNotePrefix = `${TOPIC_NOTE_FOLDER}/`;
    const walk = async (entry: TAbstractFile | null | undefined): Promise<void> => {
      if (!entry) return;
      if (entry instanceof TFile) {
        if (entry.extension === "md") {
          const raw = await this.app.vault.read(entry);
          const markdown = stripBom(raw);
          if (looksLikePracticeFile(markdown)) {
            occupiedPaths.add(entry.path);
            return;
          }
          const meta = parseKnowledgeNoteMeta(markdown);
          scanned.push({ file_path: entry.path, ...meta, ...((!meta.note_id || !meta.topic_id) ? { content: raw } : {}) });
        }
        return;
      }
      const children = (entry as { children?: TAbstractFile[] }).children;
      if (Array.isArray(children)) for (const child of children) await walk(child);
    };
    await walk(this.app.vault.getAbstractFileByPath(TOPIC_NOTE_FOLDER));
    const scannedPaths = new Set(scanned.map(note => note.file_path));
    for (const file of indexedMarkdown(this.app, meta => Boolean(meta.mn_schema || meta.note_id || meta.topic_id || meta.topic_path))) {
      if (file.path === TOPIC_NOTE_FOLDER || file.path.startsWith(topicNotePrefix) || scannedPaths.has(file.path)) continue;
      const scannedNote = this.scannedExternalKnowledgeNote(file);
      if (scannedNote) {
        if (!scannedNote.note_id || !scannedNote.topic_id) scannedNote.content = await this.app.vault.read(file);
        scanned.push(scannedNote);
      }
    }
    const reconciliation = reconcileKnowledgeNotes(this.state, scanned, nowIso());
    const occupied = new Set([...scanned.map(note => note.file_path), ...occupiedPaths]);
    return { scanned, reconciliation, occupiedPaths: occupied };
  }

  /** 目录外的笔记不整库读正文；只从宿主 metadata cache 识别本插件写入的稳定元数据。 */
  private scannedExternalKnowledgeNote(file: TFile): ScannedKnowledgeNote | null {
    const frontmatter = this.app.metadataCache?.getFileCache(file)?.frontmatter;
    const read = (key: string): string | null => {
      const value = frontmatter?.[key];
      return typeof value === "string" && value.trim() ? value.trim() : null;
    };
    if (read("practice_id") || read("schema")?.startsWith("mistake-notebook-practice-")) return null;
    const noteId = read("note_id");
    const topicId = read("topic_id");
    const topicPath = read("topic_path");
    if (!read("mn_schema") && !noteId && !topicId && !topicPath) return null;
    return { file_path: file.path, note_id: noteId, topic_id: topicId, topic_path: topicPath };
  }

  private async persistKnowledge(nextKnowledge: NotebookState["knowledge"]): Promise<void> {
    if (nextKnowledge === this.state.knowledge) return;
    await this.persist({ ...this.state, knowledge: nextKnowledge }, [], undefined, [], false);
    if (this.currentSaveReceipt?.status === "recovering") throw new Error(t("知识点笔记登记表保存失败，请刷新后重试"));
  }

  private async reconcileTopicNotes(): Promise<KnowledgeNoteScan> {
    const result = await this.scanKnowledgeNotes();
    await this.persistKnowledge(result.reconciliation.knowledge);
    if (result.reconciliation.knowledge !== this.state.knowledge) {
      throw new Error(t("知识点笔记登记表保存失败，请刷新后重试"));
    }
    return result;
  }

  /** 串行队列内的小核验：fresh 与 snapshot 均需 ready/external 且双 ID 非空且一致，返回 fresh.path 对应的 TFile。 */
  private assertResolvableTopicSnapshot(fresh: TopicNoteSnapshot, snapshot: TopicNoteSnapshot): TFile {
    const ok = (s: TopicNoteSnapshot): boolean =>
      (s.state === "ready" || s.state === "external")
      && !!s.topic_id && !!s.note_id && !!s.path && !!s.content;
    if (!ok(fresh) || !ok(snapshot)
        || fresh.topic_id !== snapshot.topic_id || fresh.note_id !== snapshot.note_id) {
      throw new Error(t("数据已更新，请重新打开学习卡"));
    }
    const file = this.app.vault.getAbstractFileByPath(fresh.path as string);
    if (!(file instanceof TFile)) {
      throw new Error(t("数据已更新，请重新打开学习卡"));
    }
    return file;
  }

  /** 校验磁盘上的 frontmatter 双 ID 与快照一致，不一致视为题库已更新。 */
  private async assertTopicNoteMetaMatches(
    fresh: TopicNoteSnapshot,
    snapshot: TopicNoteSnapshot,
    file: TFile,
  ): Promise<void> {
    const meta = parseKnowledgeNoteMeta(stripBom(await this.app.vault.read(file)));
    const snapMeta = parseKnowledgeNoteMeta(snapshot.content ?? "");
    if (meta.note_id !== snapMeta.note_id || meta.topic_id !== snapMeta.topic_id
        || fresh.topic_id !== meta.topic_id || fresh.note_id !== meta.note_id) {
      throw new Error(t("数据已更新，请重新打开学习卡"));
    }
  }

  public async resolveTopicNote(snapshot: TopicNoteSnapshot): Promise<TFile> {
    return this.serialize(async () => {
      if (snapshot.dataFolder !== this.dataFolder) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      const fresh = await this.readTopicNoteUnserialized(snapshot.topic_path);
      const file = this.assertResolvableTopicSnapshot(fresh, snapshot);
      await this.assertTopicNoteMetaMatches(fresh, snapshot, file);
      return file;
    });
  }

  async appendTopicGuide(snapshot: TopicNoteSnapshot, guide: string, date: string): Promise<void> {
    await this.serialize(async () => {
      if (snapshot.dataFolder !== this.dataFolder) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      const fresh = await this.readTopicNoteUnserialized(snapshot.topic_path);
      if (fresh.state === "missing" && snapshot.state === "missing"
          && fresh.topic_id === snapshot.topic_id) {
        await this.createTopicNoteUnserialized(
          snapshot.topic_path,
          appendGuideToNote(topicNoteTemplate(snapshot.topic_path), guide, date, t("AI 错题讲解与避坑总结")),
        );
        return;
      }
      const file = this.assertResolvableTopicSnapshot(fresh, snapshot);
      await this.assertTopicNoteMetaMatches(fresh, snapshot, file);
      await this.app.vault.process(file, (raw) => {
        const meta = parseKnowledgeNoteMeta(stripBom(raw));
        if (fresh.path !== file.path || this.app.vault.getAbstractFileByPath(file.path) !== file) {
          throw new Error(t("数据已更新，请重新打开学习卡"));
        }
        if (meta.note_id !== snapshot.note_id || meta.topic_id !== snapshot.topic_id
            || fresh.topic_id !== meta.topic_id || fresh.note_id !== meta.note_id) {
          throw new Error(t("数据已更新，请重新打开学习卡"));
        }
        const next = appendGuideToNote(raw, guide, date, t("AI 错题讲解与避坑总结"));
        if (next === raw) {
          return next;
        }
        if (stripBom(raw) !== snapshot.content) {
          throw new Error(t("数据已更新，请重新打开学习卡"));
        }
        return next;
      });
    });
  }
  async readTopicNote(path: string): Promise<TopicNoteSnapshot> {
    return this.serialize(() => this.readTopicNoteUnserialized(path));
  }

  private async readTopicNoteUnserialized(path: string): Promise<TopicNoteSnapshot> {
    const topicPathValue = normalizePath(path.trim());
    let scan: KnowledgeNoteScan;
    try {
      scan = await this.reconcileTopicNotes();
    } catch (error) {
      return this.topicNoteError(topicPathValue, error);
    }
    const { reconciliation } = scan;
    const topic = (reconciliation.knowledge.topics ?? []).find(item => item.status === "active" && item.path === topicPathValue);
    const preferredPath = topicNotePath(topicPathValue);
    const candidates = [
      ...reconciliation.linked.filter(item => item.topic_path === topicPathValue).map(item => item.last_seen_path),
      ...reconciliation.unclaimed.filter(item => item.topic_path === topicPathValue).map(item => item.file_path),
    ];
    const registeredNoteIds = new Set((reconciliation.knowledge.notes ?? [])
      .filter(note => note.topic_id === topic?.id).map(note => note.id));
    const conflicts = reconciliation.conflicts.filter(issue =>
      issue.note_paths.some(notePath => candidates.includes(notePath))
      || issue.topic_ids.includes(topic?.id ?? "")
      || issue.note_ids.some(id => registeredNoteIds.has(id)),
    );
    if (!topic) {
      const unclaimed = reconciliation.unclaimed.filter(item => item.topic_path === topicPathValue);
      if (unclaimed.length) {
        return {
          state: "unclaimed", topic_path: topicPathValue, preferred_path: preferredPath, path: null, content: null,
          dataFolder: this.dataFolder, topic_id: null, note_id: null,
          message: t("发现可认领的笔记，确认后才建立语义实体和关联。"), conflicts: [], unclaimed,
        };
      }
      return {
        state: "missing", topic_path: topicPathValue, preferred_path: preferredPath, path: null, content: null,
        dataFolder: this.dataFolder, topic_id: null, note_id: null,
        message: t("这个知识点还没有登记为语义实体。"), conflicts: [], unclaimed: [],
      };
    }
    if (conflicts.length) {
      return {
        state: "conflict", topic_path: topicPathValue, preferred_path: preferredPath, path: null, content: null,
        dataFolder: this.dataFolder, topic_id: topic.id, note_id: null,
        message: conflicts.map(issue => issue.message).join(t("；")),
        conflicts: conflicts.map(issue => issue.message), unclaimed: [],
      };
    }
    const linked = reconciliation.linked.find(item => item.topic_path === topicPathValue);
    if (!linked) {
      const registered = reconciliation.knowledge.notes?.find(note => note.topic_id === topic.id);
      if (registered) {
        return {
          state: "missing_registered", topic_path: topicPathValue, preferred_path: registered.preferred_path,
          path: registered.last_seen_path, content: null,
          dataFolder: this.dataFolder, topic_id: topic.id, note_id: registered.id,
          message: t("登记的笔记文件已不在库中，可找回文件后重试。"), conflicts: [], unclaimed: [],
        };
      }
    }
    if (linked) {
      const file = this.app.vault.getAbstractFileByPath(linked.last_seen_path);
      if (!(file instanceof TFile)) {
        return {
          state: "missing_registered", topic_path: topicPathValue, preferred_path: preferredPath, path: linked.last_seen_path,
          content: null, dataFolder: this.dataFolder, topic_id: topic.id, note_id: linked.note_id,
          message: t("登记的笔记文件已不在库中，可找回文件后重试。"), conflicts: [], unclaimed: [],
        };
      }
      return {
        state: linked.external ? "external" : "ready", topic_path: topicPathValue,
        preferred_path: linked.preferred_path, path: linked.last_seen_path,
        content: stripBom(await this.app.vault.read(file)),
        dataFolder: this.dataFolder, topic_id: topic.id, note_id: linked.note_id,
        message: "", conflicts: [], unclaimed: [],
      };
    }
    const unclaimed = reconciliation.unclaimed.filter(item => item.topic_path === topicPathValue);
    if (!unclaimed.length) {
      return {
        state: "missing", topic_path: topicPathValue, preferred_path: preferredPath, path: null, content: null,
        dataFolder: this.dataFolder, topic_id: topic.id, note_id: null,
        message: t("还没有知识点笔记。"), conflicts: [], unclaimed: [],
      };
    }
    const preferredUnclaimed = unclaimed.find(item => item.file_path === preferredPath);
    return {
      state: "unclaimed", topic_path: topicPathValue, preferred_path: preferredPath, path: null, content: null,
      dataFolder: this.dataFolder, topic_id: topic.id, note_id: null,
      message: t("发现可认领的笔记，确认后才建立关联。"), conflicts: [],
      unclaimed: preferredUnclaimed ? [preferredUnclaimed] : unclaimed,
    };
  }

  private topicNoteError(path: string, error: unknown): TopicNoteSnapshot {
    const message = error instanceof Error ? error.message : String(error);
    return {
      state: "error", topic_path: path, preferred_path: topicNotePath(path), path: null, content: null,
      dataFolder: this.dataFolder, topic_id: null, note_id: null,
      message, conflicts: [], unclaimed: [],
    };
  }

  /** K07 新建知识点笔记：走串行队列，先读快照，仅缺失态可新建，已存在（含仅大小写不同）一律不覆盖。 */
  async createTopicNote(path: string, content: string): Promise<TFile> {
    return this.serialize(async () => {
      const snapshot = await this.readTopicNoteUnserialized(path);
      if (snapshot.state !== "missing") {
        throw new Error(snapshot.message || t("{path} 已存在，未覆盖", { path }));
      }
      return this.createTopicNoteUnserialized(path, content);
    });
  }

  private async createTopicNoteUnserialized(path: string, content: string): Promise<TFile> {
    const ensured = ensureKnowledgeTopic(this.state.knowledge, path);
    const topic = ensured.knowledge.topics?.find(item => item.id === ensured.topic_id);
    if (!topic) throw new Error(t("知识点实体创建失败，请重试"));
    const target = normalizePath(topicNotePath(topic.path));
    const existing = this.app.vault.getAbstractFileByPath(target);
    if (existing) throw new Error(t("{path} 已存在，未覆盖", { path: target }));
    const parent = target.split("/").slice(0, -1).join("/");
    const siblings = parent ? (this.app.vault.getAbstractFileByPath(parent) as { children?: TAbstractFile[] } | null) : null;
    if (Array.isArray(siblings?.children)) {
      const lower = target.toLowerCase();
      const clash = siblings.children.find(child => child.path.toLowerCase() === lower);
      if (clash) throw new Error(t("{path} 已存在（仅大小写不同），未覆盖", { path: clash.path }));
    }
    if (parent) await this.ensureFolder(parent);
    await this.persistKnowledge(ensured.knowledge);
    const noteId = makeId("kn");
    const file = await this.app.vault.create(target, withKnowledgeNoteMeta(content, {
      note_id: noteId,
      topic_id: topic.id,
      topic_path: topic.path,
    }));
    const note = {
      id: noteId, topic_id: topic.id, preferred_path: target,
      last_seen_path: target, last_seen_at: nowIso(), created_at: nowIso(),
    };
    const nextKnowledge = {
      ...ensured.knowledge,
      notes: [...(ensured.knowledge.notes ?? []).filter(item => item.topic_id !== topic.id), note],
    };
    await this.persistKnowledge(nextKnowledge);
    if (nextKnowledge !== this.state.knowledge) throw new Error(t("知识点笔记登记表保存失败，请刷新后重试"));
    return file;
  }

  async adoptTopicNote(path: string, filePath: string, expected?: TopicNoteSnapshot): Promise<TFile> {
    return this.serialize(async () => {
      const file = this.app.vault.getAbstractFileByPath(normalizePath(filePath));
      if (!(file instanceof TFile)) throw new Error(t("找不到要认领的笔记：{path}", { path: filePath }));
      const raw = await this.app.vault.read(file);
      if (looksLikePracticeFile(raw)) throw new Error(t("这是重练文件，不能被认领为知识点笔记"));
      const fresh = await this.readTopicNoteUnserialized(path);
      const prev = expected ?? fresh;
      if (fresh.state !== "unclaimed" || prev.state !== "unclaimed") {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      if (prev.dataFolder !== this.dataFolder || fresh.topic_id !== prev.topic_id || fresh.topic_path !== prev.topic_path) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      if (!fresh.unclaimed.some(n => n.file_path === file.path && n.content === raw) ||
        !prev.unclaimed.some(n => n.file_path === file.path && n.content === raw)) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      const ensured = ensureKnowledgeTopic(this.state.knowledge, path);
      const topic = ensured.knowledge.topics?.find(item => item.id === ensured.topic_id);
      if (!topic) throw new Error(t("知识点实体创建失败，请重试"));
      const noteId = parseKnowledgeNoteMeta(raw).note_id || makeId("kn");
      if ((ensured.knowledge.notes ?? []).some(note => note.id === noteId && note.last_seen_path !== file.path)) {
        throw new Error(t("笔记 ID 已被其他文件使用：{id}", { id: noteId }));
      }
      await this.persistKnowledge(ensured.knowledge);
      await this.app.vault.process(file, current => {
        if (current !== raw || this.app.vault.getAbstractFileByPath(file.path) !== file) {
          throw new Error(t("数据已更新，请重新打开学习卡"));
        }
        return withKnowledgeNoteMeta(current, {
          note_id: noteId,
          topic_id: topic.id,
          topic_path: topic.path,
        });
      });
      await this.reconcileTopicNotes();
      const registered = (this.state.knowledge.notes ?? []).find(note => note.last_seen_path === file.path);
      if (!registered || registered.id !== noteId) {
        throw new Error(t("数据已更新，请重新打开学习卡"));
      }
      return file;
    });
  }

  /** 只读扫描知识点笔记路径；供移动 / 合并前预检使用。 */
  async knowledgeNotePaths(): Promise<string[]> {
    return this.serialize(async () => {
      const scan = await this.scanKnowledgeNotes();
      return [...scan.occupiedPaths];
    });
  }

  private practiceDraft(qids?: Set<string>): NotebookState {
    const cards = this.state.cards.map(card => !qids || qids.has(card.qid) ? structuredClone(card) : card);
    return { ...this.state, cards, attempts: [...this.state.attempts], daily_log: { ...this.state.daily_log } };
  }

  private recordPractice(
    next: NotebookState, { question, paper, link }: PracticePackageEntry,
    isCorrect: boolean, studentAnswer: string, judgeMode: JudgeMode, timestamp: string, practiceId?: string,
  ): Attempt {
    const date = dayKey(timestamp);
    const transition = schedulePractice(next.cards, question.qid, isCorrect, studentAnswer, next.config, date, timestamp);
    const attempt: Attempt = {
      attempt_id: makeId("att"), qid: question.qid, timestamp, scene: "notebook_review", judge_mode: judgeMode,
      ...(practiceId ? { practice_id: practiceId } : {}),
      paper_id: paper.id, source_ref: `${paper.path}#${questionHeading(link.order, question)}`,
      student_answer: studentAnswer, is_correct: isCorrect, action_taken: transition.actionTaken,
      due_after: transition.dueAfter, tags: [...question.tags],
    };
    next.attempts.push(attempt);
    this.bumpDaily(next, date, isCorrect);
    return attempt;
  }

  async judge(
    qid: string,
    paperId: string,
    isCorrect: boolean,
    studentAnswer: string,
    judgeMode: JudgeMode,
    expectedRevision?: number,
  ): Promise<Attempt> {
    return this.serialize(async () => {
      if (expectedRevision !== undefined && expectedRevision !== this.workflowRevision) {
        throw new Error(t("题目刚被其他操作更新，请刷新后重新作答"));
      }
      const paper = this.state.papers.find(entry => entry.id === paperId);
      const link = this.state.paper_links.find(entry => entry.paper_id === paperId && entry.qid === qid);
      const question = this.state.questions.find(entry => entry.qid === qid);
      if (!paper || !link || !question) throw new Error(t("找不到这道题或关联卷子，请刷新后重试"));
      if (question.type === "subjective" && judgeMode !== "manual_mark") throw new Error(t("主观题仅支持人工判分"));
      const next = this.practiceDraft(new Set([qid]));
      const attempt = this.recordPractice(next, { question, paper, link }, isCorrect, studentAnswer, judgeMode, nowIso());
      await this.persist(next, [qid]);
      return attempt;
    });
  }

  /** 人工评定待评作答，评完计入 attempts 并按原作答时间归档。 */
  async gradePending(attemptId: string, isCorrect: boolean, seenVersion?: string): Promise<void> {
    await this.serialize(async () => {
      const pending = openPendingReviews(this.state).find(item => item.attempt_id === attemptId);
      if (!pending) throw new Error(t("这条作答已评过或已失效，请刷新"));
      const paper = this.state.papers.find(entry => entry.id === pending.paper_id)!;
      const link = this.state.paper_links.find(entry => entry.paper_id === pending.paper_id && entry.qid === pending.qid)!;
      const question = this.state.questions.find(entry => entry.qid === pending.qid)!;
      const sourceRef = `${paper.path}#${questionHeading(link.order, question)}`;
      const next = gradePendingReview(this.state, attemptId, isCorrect, sourceRef, todayString(), seenVersion);
      await this.persist(next, [pending.qid]);
    });
  }

  async scanDue(): Promise<number> {
    return this.serialize(async () => {
      const cards = structuredClone(this.state.cards);
      const changed = scanDueCards(cards, todayString());
      if (!changed.length) return 0;
      await this.persist({ ...this.state, cards }, changed.map(card => card.qid));
      return changed.length;
    });
  }

  async updateConfig(next: ReviewConfig): Promise<void> {
    return this.serialize(async () => {
      const config = {
        wrong_delay_days: clampInt(next.wrong_delay_days, 0, 365, 2),
        wrong_repeat_count: clampInt(next.wrong_repeat_count, 1, 99, 2),
        right_delay_days: clampInt(next.right_delay_days, 0, 365, 5),
        right_repeat_count: clampInt(next.right_repeat_count, 0, 99, 1),
        leech_threshold: clampInt(next.leech_threshold, 1, 99, 3),
      };
      await this.persist({ ...this.state, config });
    });
  }

  /** 手动标记已掌握：只改 cards.json 现有字段并同步随卷错题本，不写 attempts / daily_log / rounds。 */
  async markMastered(qid: string, expectedRevision?: number): Promise<void> {
    return this.serialize(async () => {
      if (expectedRevision !== undefined && expectedRevision !== this.workflowRevision) {
        throw new Error(t("题目刚被其他操作更新，请刷新后重新操作"));
      }
      const cards = this.state.cards.map(entry => entry.qid === qid ? structuredClone(entry) : entry);
      const card = cards.find(entry => entry.qid === qid);
      if (!card) throw new Error(t("找不到复习记录，请刷新后重试"));
      if (card.status === "mastered") return;
      applyManualMastered(card, nowIso());
      await this.persist({ ...this.state, cards }, [qid]);
    });
  }

  /** 归档/恢复只改 cards.json 现有字段；恢复状态由当前日期和剩余次数现算。 */
  async setCardArchived(qid: string, archived: boolean, expectedRevision?: number): Promise<void> {
    return this.serialize(async () => {
      if (expectedRevision !== undefined && expectedRevision !== this.workflowRevision) {
        throw new Error(t("题目刚被其他操作更新，请刷新后重新操作"));
      }
      const cards = this.state.cards.map(entry => entry.qid === qid ? structuredClone(entry) : entry);
      const card = cards.find(entry => entry.qid === qid);
      if (!card) throw new Error(t("找不到复习记录，请刷新后重试"));
      if (archived ? card.status === "archived" : card.status !== "archived") return;
      if (archived) applyArchived(card, nowIso());
      else restoreArchived(card, todayString(), nowIso());
      await this.persist({ ...this.state, cards }, [qid]);
    });
  }

  async completeRound(): Promise<RoundLog | null> {
    return this.serialize(async () => {
      const stats = currentRoundStats(this.state.attempts, this.state.rounds);
      if (!stats.answered) return null;
      let timestamp = nowIso();
      const latestAttempt = this.state.attempts.reduce(
        (latest, attempt) => (attempt.timestamp > latest ? attempt.timestamp : latest),
        "",
      );
      if (latestAttempt && timestamp <= latestAttempt) {
        timestamp = new Date(new Date(latestAttempt).getTime() + 1).toISOString();
      }
      const round: RoundLog = { round_id: makeId("round"), timestamp, ...stats };
      await this.persist({ ...this.state, rounds: [...this.state.rounds, round] });
      return round;
    });
  }
}
