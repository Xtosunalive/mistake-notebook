import { App, Notice } from "obsidian";
import type { MistakeNotebookStore } from "../adapters/store";
import { readVerifiedFile, watchPracticeFiles } from "../adapters/practice-source";
import { linkedQuestions, resolveOriginal } from "../adapters/paper-source";
import { readPracticeAnswers } from "../adapters/markdown";
import { practiceHeading, practiceRevision, practiceRows, type PracticeInspection, type PracticeAnswer } from "../domain/practice-package";
import { PracticeDraft } from "../domain/practice-draft";
import { t } from "../i18n";
import type { PracticePackage } from "../types";
import { ConfirmActionModal } from "./modals";
import { practiceTitle } from "./library-scope";

// 活动视图只共享变更版本。已关闭视图的草稿可由下次打开的视图接管。
interface DraftShelf {
  closed: Map<string, PracticeDraft>[];
  changes: Map<string, { version: number }>;
}
const drafts = new WeakMap<MistakeNotebookStore, Map<string, DraftShelf>>();

// 改名、移动后仍能续答，登记题序或版本变化时隔离旧草稿。
function draftKey(pack: PracticePackage) {
  return JSON.stringify([pack.id, pack.generatedAt, pack.items.map(item =>
    [item.paperId, item.qid, item.order, item.fingerprint])]);
}

export function hasClosedPracticeDrafts(store: MistakeNotebookStore): boolean {
  const folders = drafts.get(store);
  if (!folders) return false;
  for (const shelf of folders.values()) {
    if (shelf.closed.length) return true;
  }
  return false;
}

export const practiceFilters = { all: "全部", pending: "未作答", ready: "未提交", done: "已提交", check: "需核对", invalid: "失效", readonly: "主观题仅供查看" };
export type PracticeFilter = keyof typeof practiceFilters;

export class PracticeSession {
  filter: PracticeFilter = "all";
  returnTo?: { pack: PracticePackage; heading: string; filter: PracticeFilter };
  pack?: PracticePackage;
  answering = false;
  busy = false;
  problem = "";
  receipt = "";
  revision = "";
  private folder: string;
  private generation = 0;
  private switching?: symbol;
  private stop?: () => void;
  private confirm?: ConfirmActionModal;
  private saved: Map<string, PracticeDraft>;
  private activeKey = "";
  private shelf: DraftShelf;
  private recovery = false;
  private disposed = false;

  constructor(private app: App, private store: MistakeNotebookStore, private redraw: () => void,
    private select: () => void, private onSaved: () => Promise<void>) {
    this.folder = store.dataFolder;
    const folders = drafts.get(store) ?? new Map();
    drafts.set(store, folders);
    this.shelf = folders.get(this.folder) ?? { closed: [], changes: new Map() };
    folders.set(this.folder, this.shelf);
    this.saved = this.shelf.closed.pop() ?? new Map();
  }

  get draft() { return this.saved.get(this.activeKey); }
  get isActive() { return !this.disposed && this.folder === this.store.dataFolder; }
  hasDraft(pack: PracticePackage) { return Boolean(this.saved.get(draftKey(pack))?.dirty); }
  get dirty() { return [...this.saved.values()].filter(draft => draft.dirty); }

  dispose() {
    this.disposed = true;
    this.reset();
    if (this.dirty.length) this.shelf.closed.push(this.saved);
    this.saved = new Map();
  }

  cancelSwitch() {
    this.switching = undefined;
  }

  cancelPending() {
    this.cancelSwitch();
    if (!this.busy) this.generation++;
  }

  visitPaper() {
    const { pack, draft, filter, answering, returnTo } = this;
    this.reset();
    if (!pack) this.returnTo = returnTo;
    if (!pack || !answering || !draft) return;
    const index = pack.items.findIndex(item => item.qid === draft.current);
    if (index >= 0) this.returnTo = { pack, heading: practiceHeading(index), filter };
  }

  reset() {
    this.cancelSwitch();
    this.returnTo = undefined;
    this.filter = "all";
    this.generation++;
    this.stop?.();
    this.stop = undefined;
    this.confirm?.close();
    this.confirm = undefined;
    this.pack = undefined;
    this.activeKey = "";
    this.answering = this.busy = this.recovery = false;
    this.problem = this.receipt = this.revision = "";
  }

  leave(next: () => void) {
    this.confirmLeave(() => {
      this.cancelPending();
      this.answering = false;
      this.receipt = "";
      next();
    });
  }

  confirmLeave(next: () => void) {
    if (this.busy) return;
    const key = this.activeKey;
    const leave = () => {
      if (this.isActive && this.answering && !this.busy && this.activeKey === key) next();
    };
    if (!this.draft?.dirty) return leave();
    new ConfirmActionModal(this.app, "离开作答？",
      t("「{title}」有 {count} 题已修改。草稿暂存在本次会话，重开同一份卷子可以继续。", {
        title: practiceTitle(this.pack),
        count: this.draft.dirty,
      }),
      "保留草稿并离开", leave).open();
  }

  async openOriginal(paperId: string, requested: () => boolean) {
    const { generation, pack } = this;
    const qid = this.draft?.current;
    const current = () => requested() && this.current(generation) && this.answering && this.draft?.current === qid;
    if (!pack || !current() || this.busy) return;
    try {
      const source = () => {
        const row = practiceRows(this.store.snapshot, pack).find(row => row.item.qid === qid);
        return row && !row.problem ? row.entry.paper : undefined;
      };
      const paper = source();
      if (!paper || paper.id !== paperId) throw new Error(t("原题关联已失效，请核对来源"));
      const snapshot = this.store.snapshot;
      const { file } = await resolveOriginal(this.app, paper, linkedQuestions(paper.id, snapshot.paper_links, snapshot.questions));
      if (!current()) return;
      const latest = source();
      if (latest?.id !== paperId || latest.path !== paper.path || latest.import_key !== paper.import_key) {
        throw new Error(t("原卷登记已变化，请重新打开"));
      }
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      if (current()) new Notice(error.message);
    }
  }

  async openFile(pack: PracticePackage, key = false) {
    const generation = this.generation;
    try {
      const state = key ? await this.store.load() : this.store.snapshot;
      if (!this.current(generation)) return;
      if (key && practiceRows(state, pack).some(row => !row.readOnly && !row.attempt)) {
        this.problem = t("作答记录已变化，请重新读取。");
        this.redraw();
        return;
      }
      const source = await this.read(pack);
      if (!this.current(generation)) return;
      const file = await readVerifiedFile(this.app,
        key ? source.pack.answerPath : source.pack.studentPath,
        key ? source.answer : source.student);
      if (!this.current(generation)) return;
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      if (this.current(generation)) new Notice(error.message);
    }
  }

  private async read(pack: PracticePackage) {
    const source = (await this.store.inspectPracticePackages()).find(item => item.pack.id === pack.id);
    if (!source || source.status !== "available") throw new Error(source?.reason || t("重练卷登记已移除"));
    if (draftKey(pack) !== draftKey(source.pack)) {
      throw new Error(t("重练卷登记已变化，请重新选卷"));
    }
    return source;
  }

  private current(generation: number) {
    return generation === this.generation && this.isActive;
  }

  async activate(pack: PracticePackage, answering: boolean) {
    if (this.busy || !this.isActive) return;
    const request = this.switching = Symbol();
    const current = () => this.switching === request && this.isActive;
    const key = draftKey(pack);
    const resume = answering && this.returnTo && draftKey(this.returnTo.pack) === key ? this.returnTo : undefined;
    let source: PracticeInspection | undefined;
    let problem = "";
    try {
      source = await this.read(pack);
      if (!current()) return;
    } catch (error) {
      if (!current()) return;
      problem = error instanceof Error ? error.message : String(error);
      if (!answering || !this.saved.has(key)) {
        new Notice(problem);
        return;
      }
    } finally {
      if (current()) this.cancelSwitch();
    }
    this.reset();
    if (resume) this.filter = resume.filter;
    this.pack = source?.pack ?? pack;
    this.activeKey = key;
    this.problem = problem;
    this.answering = answering;
    this.select();
    this.stop = watchPracticeFiles(this.app, this.store.paperFolder, this.store.path("practice_packages.json"),
      () => {
        if (!this.busy) void this.refresh(true);
      }, () => this.pack ? [this.pack] : []);
    try {
      if (source) this.merge(source);
    } catch (error) {
      this.problem = error.message;
    }
    this.redraw();
  }

  private merge(source: PracticeInspection) {
    this.pack = source.pack;
    this.problem = "";
    this.revision = practiceRevision(source);
    if (!this.answering) return;
    const rows = practiceRows(this.store.snapshot, source.pack);
    const file = readPracticeAnswers(source.student, rows);
    const changes = this.shelf.changes.get(this.activeKey) ?? { version: 0 };
    this.shelf.changes.set(this.activeKey, changes);
    const draft = this.draft ?? new PracticeDraft(file, rows[0].item.qid, changes);
    draft.merge(file, new Set(rows.filter(row => row.attempt).map(row => row.item.qid)));
    this.saved.set(this.activeKey, draft);
  }

  confirmDiscard() {
    const draft = this.draft;
    if (!draft?.dirty || this.busy) return;
    const generation = this.generation;
    const version = draft.version;
    this.confirm = new ConfirmActionModal(this.app, "放弃修改？", t("将 {count} 题恢复到重练卷文件中的作答，已提交的记录保留。", { count: draft.dirty }), "放弃修改", () => {
      if (!this.current(generation) || !this.answering || this.busy || this.draft !== draft || draft.version !== version) return;
      draft.discard();
      this.redraw();
    }, true);
    this.confirm.open();
  }

  async refresh(background = false) {
    if (!this.pack || this.busy) return;
    const generation = ++this.generation;
    this.confirm?.close();
    this.confirm = undefined;
    if (!background) {
      this.problem = t("正在核对重练卷…");
      this.redraw();
    }
    try {
      if (this.recovery) await this.store.load();
      if (!this.current(generation) || this.busy) return;
      const source = await this.read(this.pack);
      if (!this.current(generation) || this.busy) return;
      if (background && !this.problem && this.revision === practiceRevision(source)) return;
      this.merge(source);
      this.recovery = false;
    } catch (error) {
      if (!this.current(generation) || this.busy) return;
      this.problem = error.message;
    }
    // 等待读取时可能新开确认框，刷新后旧选择失效。
    this.generation++;
    this.confirm?.close();
    this.confirm = undefined;
    this.redraw();
  }

  submit(answers: PracticeAnswer[], detail: string, options?: { immediate?: boolean; onSettled?: () => void }) {
    if (this.problem || this.busy || this.switching || !answers.length) return;
    const { pack, revision, generation } = this;
    const version = this.draft.version;
    const commit = async () => {
      if (!this.current(generation) || this.busy || !this.answering) return;
      if (this.draft.version !== version) {
        this.problem = t("本卷草稿已在其他窗口修改，请重新读取并核对。");
        this.redraw();
        return;
      }
      this.busy = true;
      this.receipt = "";
      this.redraw();
      let written = false;
      try {
        await this.store.submitPracticeAnswers(pack, answers, this.folder, revision);
        written = true;
        if (!this.current(generation)) return;
        if (this.store.lastSaveReceipt?.status === "recovering") {
          this.recovery = true;
          this.problem = t("已记录作答，随卷错题本待同步，请重新读取。");
          return;
        }
        const state = await this.store.load();
        if (!this.current(generation)) return;
        await this.onSaved();
        if (!this.current(generation)) return;
        const rows = practiceRows(state, pack);
        const gradable = rows.filter(row => !row.readOnly);
        const recorded = new Map(gradable.filter(row => row.attempt).map(row => [row.item.qid, row.attempt]));
        if (answers.some(item => recorded.get(item.qid)?.student_answer !== item.answer)) {
          throw new Error(t("作答记录尚未核对完成"));
        }
        const right = answers.filter(item => recorded.get(item.qid).is_correct).length;
        this.draft.merge(this.draft.base, new Set(recorded.keys()));
        this.filter = "all";
        this.draft.current = answers[0].qid;
        this.receipt = t("本次提交 {total} 题，答对 {right} 题，答错 {wrong} 题。还有 {remaining} 题未交。", {
          total: answers.length,
          right,
          wrong: answers.length - right,
          remaining: gradable.length - recorded.size,
        });
      } catch (error) {
        if (!this.current(generation)) return;
        this.recovery = true;
        this.problem = (written ? t("已提交，请核对记录。") : t("请重新读取，核对记录后再提交。")) + error.message;
      } finally {
        if (this.current(generation)) {
          this.busy = false;
          this.confirm = undefined;
          this.redraw();
          options?.onSettled?.();
        }
      }
    };
    if (options?.immediate) {
      void commit();
      return;
    }
    this.confirm = new ConfirmActionModal(this.app, "交回答案？", detail, "确认交回", commit);
    this.confirm.open();
  }
}
