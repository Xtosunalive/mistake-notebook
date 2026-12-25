import { App, TFile, normalizePath } from "obsidian";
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
  ParsedQuestion,
  Question,
  ReviewConfig,
  RoundLog,
} from "../types";
import {
  addDays,
  clampInt,
  cleanFolder,
  emptyDailyRecord,
  emptyState,
  joinPath,
  makeId,
  normalizeDailyRecord,
  nowIso,
  reconcileMissingPapers,
  questionTitle,
  safeFileName,
  stemKey,
  stripBom,
  todayString,
} from "../utils";
import { gradeAnswer } from "../domain/grading";
import {
  applyCorrect,
  applyManualMastered,
  applyWrong,
  createWrongCard,
  currentRoundStats,
  scanDueCards,
} from "../domain/scheduler";
import {
  DEFAULT_NOTEBOOK_TEMPLATE,
  DEFAULT_PAPER_TEMPLATE,
  NOTEBOOK_TEMPLATE_FILE,
  PAPER_TEMPLATE_FILE,
  fillTemplate,
  generateNotebookMarkdown,
  generatePaperMarkdown,
  questionHeading,
  usesStructuredTemplate,
} from "./markdown";
import { canRenderWithTemplater, hasTemplaterTag, renderWithTemplater } from "../../utils/templater";

const ARRAY_FILES = ["questions", "paper_links", "cards", "papers"] as const;

export class MistakeNotebookStore {
  private app: App;
  private getSettings: () => MistakeNotebookSettings;
  private state: NotebookState = emptyState();
  private operationQueue: Promise<unknown> = Promise.resolve();
  private prunedPapersLastLoad: string[] = [];

  constructor(app: App, getSettings: () => MistakeNotebookSettings) {
    this.app = app;
    this.getSettings = getSettings;
  }

  get snapshot(): NotebookState {
    return this.state;
  }

  get prunedPaperIdsLastLoad(): string[] {
    return this.prunedPapersLastLoad;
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
    const base = safeFileName(title.trim() || `新建卷-${todayString()}`);
    if (sourcePath.trim() && /\.md$/i.test(sourcePath.trim())) {
      const source = normalizePath(sourcePath.trim());
      const parent = source.split("/").slice(0, -1).join("/");
      return {
        path: source,
        nb_path: normalizePath(joinPath(parent, `${base}-错题本.md`)),
      };
    }
    return {
      path: normalizePath(joinPath(this.paperFolder, `${base}.md`)),
      nb_path: normalizePath(joinPath(this.paperFolder, `${base}-错题本.md`)),
    };
  }

  /**
   * 按「原卷模板.md」创建一份可编辑的原卷草稿。
   * 草稿只是 Markdown 资产，不会写入错题本状态，用户填写题目后再通过导入流程登记。
   */
  async createPaperDraft(title: string): Promise<TFile> {
    const paperTitle = safeFileName(title.trim() || `新建卷-${todayString()}`);
    const paths = this.paperPaths(paperTitle);
    if (await this.app.vault.adapter.exists(paths.path)) {
      throw new Error(`原卷文件已存在：${paths.path}`);
    }
    if (await this.app.vault.adapter.exists(paths.nb_path)) {
      throw new Error(`随卷错题本文件已存在：${paths.nb_path}`);
    }
    const template = await this.readTemplate(PAPER_TEMPLATE_FILE, DEFAULT_PAPER_TEMPLATE);
    const draftId = `paper-${stemKey(`draft:${paths.path}`).slice(3)}`;
    const content = fillTemplate(template, {
      paper_id: draftId,
      title: paperTitle,
      paper_title: paperTitle,
      date: todayString(),
      paper_link: `[[${paths.path.replace(/\.md$/i, "")}|原卷]]`,
      notebook_link: `[[${paths.nb_path.replace(/\.md$/i, "")}|随卷错题本]]`,
      notebook: `[[${paths.nb_path.replace(/\.md$/i, "")}|随卷错题本]]`,
      notebook_title: `${paperTitle}-错题本`,
      total_count: "0",
      question_count: "0",
      wrong_count: "0",
      source_hash: "",
      updated_at: nowIso(),
      mistake_notebook_source: "true",
      questions: [
        "<!--",
        "填写题目时保留以下结构。导入时插件会识别 Q 标题、题干、选项、答案、解析和标签。",
        "## Q1 题目标题",
        "",
        "题干内容",
        "",
        "- A. 选项一",
        "- B. 选项二",
        "",
        "> **答案：** A",
        "> **解析：** 解析内容",
        "",
        "#知识点",
        "-->",
      ].join("\n"),
    });
    return this.writeMarkdownWithTemplater(paths.path, `${content.trimEnd()}\n`);
  }

  path(fileName: string): string {
    return normalizePath(joinPath(this.dataFolder, fileName));
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.operationQueue.then(operation, operation);
    this.operationQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async ensureFolder(folder: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    let current = "";
    for (const part of cleanFolder(folder).split("/").filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }
  }

  private async writeAtomic(path: string, content: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    const temporary = `${path}.tmp`;
    await adapter.write(temporary, content);
    try {
      await adapter.rename(temporary, path);
      return;
    } catch {
      // Windows（OneDrive / Defender / 文件索引占用）下覆盖 rename 可能报 EPERM/EBUSY，回退直接写盘并安全清理临时文件。
      await adapter.write(path, content);
      try {
        if (await adapter.exists(temporary)) await adapter.remove(temporary);
      } catch {
        // 主文件已落盘，临时文件删除受阻不应打断当前事务。
      }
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
      throw new Error(`${path} 解析失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async ensureStorage(): Promise<void> {
    await this.ensureFolder(this.dataFolder);
    const adapter = this.app.vault.adapter;
    for (const name of ARRAY_FILES) {
      const path = this.path(`${name}.json`);
      if (!(await adapter.exists(path))) await this.writeAtomic(path, "[]\n");
    }
    const configPath = this.path("config.json");
    if (!(await adapter.exists(configPath))) {
      await this.writeAtomic(configPath, `${JSON.stringify(DEFAULT_REVIEW_CONFIG, null, 2)}\n`);
    }
    const dailyPath = this.path("daily_log.json");
    if (!(await adapter.exists(dailyPath))) await this.writeAtomic(dailyPath, "{}\n");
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
    const lines = raw.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line) continue;
      try {
        rows.push(JSON.parse(line) as T);
      } catch (error) {
        throw new Error(`${path} 第 ${index + 1} 行解析失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return rows;
  }

  async load(): Promise<NotebookState> {
    await this.ensureStorage();
    const [questions, paperLinks, cards, papers, config, dailyLog, attempts, rounds] = await Promise.all([
      this.readJson<Question[]>(this.path("questions.json"), []),
      this.readJson<NotebookState["paper_links"]>(this.path("paper_links.json"), []),
      this.readJson<Card[]>(this.path("cards.json"), []),
      this.readJson<NotebookState["papers"]>(this.path("papers.json"), []),
      this.readJson<Partial<ReviewConfig>>(this.path("config.json"), {}),
      this.readJson<Record<string, unknown>>(this.path("daily_log.json"), {}),
      this.readJsonLines<Attempt>(this.path("attempts.jsonl")),
      this.readJsonLines<RoundLog>(this.path("rounds.jsonl")),
    ]);
    const daily = Object.fromEntries(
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
    this.state = {
      papers,
      questions: normalizedQuestions,
      paper_links: paperLinks,
      cards: cards.map((card) => ({ ...card, archived_at: card.archived_at ?? null })),
      attempts,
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
    const sourceStatus = new Map<string, boolean>();
    await Promise.all(
      papers.map(async (paper) => {
        sourceStatus.set(paper.path, await this.app.vault.adapter.exists(paper.path));
      }),
    );
    const reconciled = reconcileMissingPapers(
      this.state,
      (_paperId, path) => sourceStatus.get(path) !== false,
    );
    this.prunedPapersLastLoad = reconciled.removedPaperIds;
    if (reconciled.removedPaperIds.length || questionsMigrated) await this.persist();
    return this.state;
  }

  private async persist(): Promise<void> {
    const writes: Array<[string, unknown]> = [
      ["questions.json", this.state.questions],
      ["paper_links.json", this.state.paper_links],
      ["cards.json", this.state.cards],
      ["papers.json", this.state.papers],
      ["config.json", this.state.config],
      ["daily_log.json", this.state.daily_log],
    ];
    for (const [name, value] of writes) {
      await this.writeAtomic(this.path(name), `${JSON.stringify(value, null, 2)}\n`);
    }
  }

  private async appendLines(path: string, rows: unknown[]): Promise<void> {
    if (!rows.length) return;
    const body = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
    await this.app.vault.adapter.append(path, body);
  }

  private async writeMarkdown(path: string, content: string): Promise<TFile> {
    const normalized = normalizePath(path);
    const parent = normalized.split("/").slice(0, -1).join("/");
    if (parent) await this.ensureFolder(parent);
    const existing = this.app.vault.getAbstractFileByPath(normalized);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, content);
      return existing;
    }
    if (existing) throw new Error(`${normalized} 不是 Markdown 文件`);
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
  private async writeMarkdownWithTemplater(path: string, content: string): Promise<TFile> {
    const file = await this.writeMarkdown(path, content);
    if (!hasTemplaterTag(content) || !canRenderWithTemplater(this.app)) return file;
    const rendered = await renderWithTemplater(this.app, content, file);
    if (rendered !== null && rendered !== content) await this.app.vault.modify(file, rendered);
    return file;
  }

  async syncPaper(paperId: string): Promise<void> {
    const paper = this.state.papers.find((item) => item.id === paperId);
    if (!paper) return;
    const template = await this.readTemplate(PAPER_TEMPLATE_FILE, DEFAULT_PAPER_TEMPLATE);
    await this.writeMarkdownWithTemplater(paper.path, generatePaperMarkdown(this.state, paper, template));
  }

  async syncNotebook(paperId: string): Promise<void> {
    const paper = this.state.papers.find((item) => item.id === paperId);
    if (!paper) return;
    const template = await this.readTemplate(NOTEBOOK_TEMPLATE_FILE, DEFAULT_NOTEBOOK_TEMPLATE);
    await this.writeMarkdownWithTemplater(paper.nb_path, generateNotebookMarkdown(this.state, paper, template));
  }

  async previewPaperMarkdown(paperId: string): Promise<{ path: string; body: string }> {
    const paper = this.state.papers.find((item) => item.id === paperId);
    if (!paper) throw new Error("卷子不存在");
    const template = await this.readTemplate(PAPER_TEMPLATE_FILE, DEFAULT_PAPER_TEMPLATE);
    return { path: paper.path, body: generatePaperMarkdown(this.state, paper, template) };
  }

  async previewNotebookMarkdown(paperId: string): Promise<{ path: string; body: string }> {
    const paper = this.state.papers.find((item) => item.id === paperId);
    if (!paper) throw new Error("卷子不存在");
    const template = await this.readTemplate(NOTEBOOK_TEMPLATE_FILE, DEFAULT_NOTEBOOK_TEMPLATE);
    return { path: paper.nb_path, body: generateNotebookMarkdown(this.state, paper, template) };
  }

  private async syncNotebooksForQuestions(qids: string[]): Promise<void> {
    const qidSet = new Set(qids);
    const paperIds = [...new Set(this.state.paper_links.filter((link) => qidSet.has(link.qid)).map((link) => link.paper_id))];
    for (const paperId of paperIds) await this.syncNotebook(paperId);
  }

  private async allocatePaperPaths(title: string): Promise<{ path: string; nb_path: string }> {
    const paths = this.paperPaths(title);
    if (await this.app.vault.adapter.exists(paths.path) || await this.app.vault.adapter.exists(paths.nb_path)) {
      throw new Error(`目标文件已存在：${paths.path}。请先确认这是否是同一份卷子，再更换标题或整理旧文件`);
    }
    return paths;
  }

  private nextQuestionNo(): number {
    return this.state.questions.reduce((max, question) => Math.max(max, question.question_no || 0), 0) + 1;
  }

  private nextQuestionId(key: string): string {
    const base = `q-${key.replace(/^fp_/, "").slice(0, 10)}`;
    if (!this.state.questions.some((question) => question.qid === base)) return base;
    let index = 2;
    while (this.state.questions.some((question) => question.qid === `${base}-${index}`)) index += 1;
    return `${base}-${index}`;
  }

  private bumpDaily(date: string, isCorrect: boolean): void {
    const current: DailyRecord = this.state.daily_log[date] || emptyDailyRecord();
    current.attempts += 1;
    if (isCorrect) current.correct += 1;
    else current.wrong += 1;
    this.state.daily_log[date] = current;
  }

  private async sourceMetadata(path: string): Promise<{ paperId: string; generated: boolean } | null> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    try {
      const content = stripBom(await this.app.vault.read(file));
      const paperId = content.match(/^paper_id:\s*([^\s]+)\s*$/m)?.[1]?.replace(/^['"]|['"]$/g, "") || "";
      const generated = /^mistake_notebook_source:\s*["']?true["']?\s*$/m.test(content);
      const unresolved = /\{\{[^}]+\}\}/.test(paperId);
      return paperId && generated && !unresolved ? { paperId, generated } : null;
    } catch {
      return null;
    }
  }

  async importPaper(title: string, items: ParsedQuestion[], sourcePath = ""): Promise<ImportResult> {
    return this.serialize(async () => {
      if (!items.length) throw new Error("没有可导入的题目");
      if (items.some((item) => !item.answer.trim())) throw new Error("存在缺少标答的题目，请补齐后再导入");
      const date = todayString();
      const timestamp = nowIso();
      const paperTitle = safeFileName(title.trim() || `新建卷-${date}`);
      const uniqueItems: ParsedQuestion[] = [];
      const batchKeys = new Set<string>();
      let skipped = 0;
      for (const item of items) {
        const key = stemKey(item.stem);
        if (batchKeys.has(key)) {
          skipped += 1;
          continue;
        }
        batchKeys.add(key);
        uniqueItems.push(item);
      }
      const importKey = stemKey(`${paperTitle}\n${uniqueItems.map((item) => stemKey(item.stem)).join("\n")}`);
      const existingPaper = this.state.papers.find((entry) => entry.import_key === importKey);
      if (existingPaper) throw new Error(`该批次已导入过：${existingPaper.title}。如需重导，请先修改卷子标题或内容`);
      const rawSourcePath = sourcePath.trim();
      const normalizedSourcePath = rawSourcePath ? normalizePath(rawSourcePath) : "";
      if (normalizedSourcePath && !(await this.app.vault.adapter.exists(normalizedSourcePath))) {
        throw new Error(`导入来源不存在：${normalizedSourcePath}`);
      }
      if (normalizedSourcePath && !/\.md$/i.test(normalizedSourcePath)) {
        throw new Error(`导入来源必须是 Markdown 文件：${normalizedSourcePath}`);
      }
      if (normalizedSourcePath && this.state.papers.some((entry) => entry.path === normalizedSourcePath)) {
        throw new Error(`该 Markdown 已经登记为一份卷子：${normalizedSourcePath}`);
      }
      const source = normalizedSourcePath ? await this.sourceMetadata(normalizedSourcePath) : null;
      const paperTemplate = await this.readTemplate(PAPER_TEMPLATE_FILE, DEFAULT_PAPER_TEMPLATE);
      const paths = normalizedSourcePath ? this.paperPaths(paperTitle, normalizedSourcePath) : await this.allocatePaperPaths(paperTitle);
      if (await this.app.vault.adapter.exists(paths.nb_path)) {
        throw new Error(`目标错题本已存在：${paths.nb_path}。请先确认是否重复导入`);
      }
      const paperId = source?.paperId || makeId("paper");
      if (this.state.papers.some((entry) => entry.id === paperId)) {
        throw new Error(`原卷标识已存在：${paperId}。请新建一份原卷再导入`);
      }
      const markdownContract: Paper["markdown_contract"] = normalizedSourcePath
        ? source?.generated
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
      };
      this.state.papers.push(paper);
      const newAttempts: Attempt[] = [];
      let added = 0;
      let reused = 0;
      let wrong = 0;

      for (const item of uniqueItems) {
        const key = stemKey(item.stem);
        let question = this.state.questions.find((entry) => entry.stem_key === key);
        if (question) reused += 1;
        else {
          question = {
            qid: this.nextQuestionId(key),
            question_no: this.nextQuestionNo(),
            title: questionTitle(item.stem),
            type: item.type,
            stem: item.stem,
            stem_key: key,
            options: [...item.options],
            answer: item.answer,
            explain: item.explain,
            tags: [...item.tags],
          };
          this.state.questions.push(question);
          added += 1;
        }

        const localBlockId = `q${String(item.order).padStart(2, "0")}-${question.qid.replace(/^q-/, "").slice(0, 8)}`;
        if (!this.state.paper_links.some((entry) => entry.paper_id === paper.id && entry.qid === question.qid)) {
          this.state.paper_links.push({
            paper_id: paper.id,
            qid: question.qid,
            order: item.order,
            local_block_id: localBlockId,
          });
        }
        if (!item.student_answer) continue;

        const result = gradeAnswer(question, item.student_answer);
        let dueAfter: string | null = null;
        let actionTaken = "首作答对；不收录错题本";
        if (!result.ok) {
          wrong += 1;
          let card = this.state.cards.find((entry) => entry.qid === question.qid);
          if (card) {
            const transition = applyWrong(card, item.student_answer, this.state.config, date, timestamp);
            dueAfter = transition.dueAfter;
            actionTaken = transition.actionTaken;
          } else {
            const created = createWrongCard(question.qid, item.student_answer, this.state.config, date, timestamp);
            card = created.card;
            this.state.cards.push(card);
            dueAfter = created.transition.dueAfter;
            actionTaken = created.transition.actionTaken;
          }
        } else {
          const existing = this.state.cards.find((entry) => entry.qid === question.qid);
          dueAfter = existing?.schedule.due_date ?? null;
          if (existing) actionTaken = "首作答对；保留该题既有复习状态";
        }

        newAttempts.push({
          attempt_id: makeId("att"),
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
        });
        this.bumpDaily(date, result.ok);
      }

      this.state.attempts.push(...newAttempts);
      await this.persist();
      await this.appendLines(this.path("attempts.jsonl"), newAttempts);
      if (!normalizedSourcePath || source?.generated) await this.syncPaper(paper.id);
      // 跨卷复用的题可能已在旧卷中存在错题卡；新卷导入后旧卷的随卷错题本也要同步。
      await this.syncNotebooksForQuestions(this.state.paper_links.filter((link) => link.paper_id === paper.id).map((link) => link.qid));
      return { paper, added, reused, wrong, attempts: newAttempts.length, skipped };
    });
  }

  async judge(
    qid: string,
    paperId: string,
    isCorrect: boolean,
    studentAnswer: string,
    judgeMode: JudgeMode,
  ): Promise<Attempt> {
    return this.serialize(async () => {
      const card = this.state.cards.find((entry) => entry.qid === qid);
      const paper = this.state.papers.find((entry) => entry.id === paperId);
      const link = this.state.paper_links.find((entry) => entry.paper_id === paperId && entry.qid === qid);
      const question = this.state.questions.find((entry) => entry.qid === qid);
      if (!card || !paper || !link || !question) throw new Error("题目、卷子或挂载关系不存在，请刷新后重试");
      const date = todayString();
      const timestamp = nowIso();
      const transition = isCorrect
        ? applyCorrect(card, studentAnswer, this.state.config, date, timestamp)
        : applyWrong(card, studentAnswer, this.state.config, date, timestamp);
      const attempt: Attempt = {
        attempt_id: makeId("att"),
        qid,
        timestamp,
        scene: "notebook_review",
        judge_mode: judgeMode,
        paper_id: paperId,
        source_ref: `${paper.path}#${questionHeading(link.order, question)}`,
        student_answer: studentAnswer,
        is_correct: isCorrect,
        action_taken: transition.actionTaken,
        due_after: transition.dueAfter,
      };
      this.state.attempts.push(attempt);
      this.bumpDaily(date, isCorrect);
      await this.persist();
      await this.appendLines(this.path("attempts.jsonl"), [attempt]);
      // 同一 qid 可被多份卷子挂载：判分后同步所有引用它的随卷错题本。
      await this.syncNotebooksForQuestions([qid]);
      return attempt;
    });
  }

  async scanDue(): Promise<number> {
    return this.serialize(async () => {
      const changed = scanDueCards(this.state.cards, todayString());
      if (!changed.length) return 0;
      await this.persist();
      await this.syncNotebooksForQuestions(changed.map((card) => card.qid));
      return changed.length;
    });
  }

  async updateConfig(next: ReviewConfig): Promise<void> {
    return this.serialize(async () => {
      this.state.config = {
        wrong_delay_days: clampInt(next.wrong_delay_days, 0, 365, 2),
        wrong_repeat_count: clampInt(next.wrong_repeat_count, 1, 99, 2),
        right_delay_days: clampInt(next.right_delay_days, 0, 365, 5),
        right_repeat_count: clampInt(next.right_repeat_count, 0, 99, 1),
        leech_threshold: clampInt(next.leech_threshold, 1, 99, 3),
      };
      await this.persist();
    });
  }

  /** 手动标记已掌握：只改 cards.json 现有字段并同步随卷错题本，不写 attempts / daily_log / rounds。 */
  async markMastered(qid: string): Promise<void> {
    return this.serialize(async () => {
      const card = this.state.cards.find((entry) => entry.qid === qid);
      if (!card) throw new Error("题目卡片不存在，请刷新后重试");
      if (card.status === "mastered") return;
      applyManualMastered(card, nowIso());
      await this.persist();
      await this.syncNotebooksForQuestions([qid]);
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
      this.state.rounds.push(round);
      await this.appendLines(this.path("rounds.jsonl"), [round]);
      return round;
    });
  }
}
