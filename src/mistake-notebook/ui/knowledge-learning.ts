import { App, Notice, TFile, setIcon } from "obsidian";
import { displayAnswer } from "../adapters/markdown";
import type { TopicNoteSnapshot } from "../adapters/store";
import { topicNoteTemplate } from "../domain/knowledge";
import {
  analysisStats,
  notePreview,
  selectAnchor,
  selectComparison,
  selectPractice,
  questionInTopic,
  topicNotePathOf,
  type AnchorQuestion,
  type LearningSource,
  type PracticeResult,
} from "../domain/knowledge-learning";
import { buildReviewQueue, type ReviewSessionItem } from "../domain/review-queue";
import type { SessionOutcome } from "../domain/review-session";
import type { Attempt, NotebookState, Question } from "../types";
import { escapeHtml, formatTime, questionDisplayTitle } from "../utils";
import { actionButton, linkButton } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";
import { getCurrentThemePreset } from "../settings";

export type { LearningSource };

export interface LearningEntry {
  source: LearningSource;
  tag: string;
  state: NotebookState;
  /** 答题进入：当前题与本次作答；汇总进入：本轮会话；分析进入：日期范围；管理进入：无。 */
  question?: Question;
  attempt?: Attempt | null;
  session?: { items: ReviewSessionItem[]; outcomes: Record<string, SessionOutcome>; index: number; attemptId?: string; submitted?: boolean };
  range?: { start: string; end: string; days: number };
  /** 汇总进入时排除整轮出现过的题（含跳过）。 */
  exclude?: Set<string>;
  /** 回到原宿主：关闭弹窗后由调用方决定是否重绘。 */
  onReturn?: () => void;
  /** 换一道试试：答题反馈进入临时加练，其余来处进入现有单题复习（含替换活动会话确认）。 */
  onPractice?: (item: ReviewSessionItem) => void;
  /** 相关题目展开后进入现有题目详情。 */
  onDetail?: (qid: string) => void;
  /** 读笔记 / 新建 / 认领由 store 串行执行。 */
  readTopicNote: (path: string) => Promise<TopicNoteSnapshot>;
  createNote: (path: string, content: string) => Promise<TFile>;
  adoptNote: (path: string, filePath: string) => Promise<TFile>;
  /** 弹窗打开期间业务数据版本是否仍一致；笔记登记表自动修复不触发。 */
  isStale?: () => boolean;
}

export interface LearningModel {
  tag: string;
  parentPath: string;
  leafName: string;
  sourceLabel: string;
  anchor: AnchorQuestion | null;
  comparison: { question: Question; attempt: Attempt } | null;
  practice: PracticeResult;
  related: Question[];
  relatedDue: number;
  stats: { attempts: number; wrong: number; rate: number } | null;
  causes: string[];
}

const SOURCE_LABELS: Record<LearningSource, string> = {
  review: "本次答错",
  receipt: "本轮复习小票",
  analysis: "学习分析",
  topic: "知识点管理",
};

export function buildLearningModel(entry: LearningEntry): LearningModel {
  const { state, tag, source } = entry;
  const slash = tag.lastIndexOf("/");
  const parentPath = slash > 0 ? tag.slice(0, slash).split("/").join(" / ") : "";
  const leafName = slash >= 0 ? tag.slice(slash + 1) : tag;
  const picked = selectAnchor(state, tag, source, entry);
  const anchor = picked.kind === "anchor" ? picked.anchor : null;
  const exclude = new Set(entry.exclude ?? []);
  if (anchor) exclude.add(anchor.question.qid);
  const comparison = selectComparison(state, tag, anchor, exclude);
  if (comparison) exclude.add(comparison.question.qid);
  const hierarchical = source === "analysis" || source === "topic";
  const inScope = (question: Question) => hierarchical ? questionInTopic(question, tag) : question.tags.includes(tag);
  const practice = selectPractice(state, tag, exclude, anchor?.question.qid, hierarchical);
  const dueQids = new Set(
    buildReviewQueue(state)
      .filter(item => state.questions.some(question => question.qid === item.qid && inScope(question)))
      .map(item => item.qid),
  );
  const related = state.questions
    .filter(inScope)
    .sort((left, right) => left.question_no - right.question_no);
  let sourceLabel = SOURCE_LABELS[source];
  if (source === "review" && entry.question) sourceLabel = `题库第 ${entry.question.question_no} 题　本次${entry.attempt && entry.attempt.is_correct ? "答对" : "答错"}`;
  if (source === "analysis" && entry.range) {
    const stats = analysisStats(state, tag, entry.range);
    sourceLabel = `近 ${entry.range.days} 天，${stats.attempts ? `作答 ${stats.attempts} 次，答错 ${stats.wrong} 次，错误率 ${stats.rate}%` : "暂无作答"}`;
  }
  return {
    tag,
    parentPath,
    leafName,
    sourceLabel,
    anchor,
    comparison,
    practice,
    related,
    relatedDue: related.filter((question) => dueQids.has(question.qid)).length,
    stats: source === "analysis" && entry.range ? analysisStats(state, tag, entry.range) : null,
    causes: anchor?.attempt ? state.knowledge.causes[anchor.attempt.attempt_id] ?? [] : [],
  };
}

function answerText(question: Question, answer: string): string {
  const raw = (answer || "").trim();
  if (raw.startsWith("[")) return displayAnswer(raw);
  return displayAnswer(raw) || "—";
}

function attemptDate(attempt: Attempt): string {
  return formatTime(attempt.timestamp).slice(0, 10);
}

function anchorSection(model: LearningModel): string {
  const anchor = model.anchor;
  if (!anchor) {
    return `<section class="mn-learn-section mn-learn-anchor"><h3 class="mn-learn-heading">先看这次错误</h3>
      <p class="mn-learn-empty">这个知识点还没有可核实的作答记录，先看笔记或相关题目。</p></section>`;
  }
  const { question, attempt } = anchor;
  const removed = model.anchor?.removed;
  const meta = attempt
    ? `<div class="mn-learn-meta"><span>${escapeHtml(attemptDate(attempt))}</span><span>题库第 ${question.question_no} 题</span>${attempt.judge_mode === "manual_mark" ? "<span>手动标记</span>" : ""}${removed ? '<span class="mn-learn-warn">原题已移除</span>' : ""}</div>`
    : `<div class="mn-learn-meta"><span>题库第 ${question.question_no} 题</span><span>本轮判定：答错</span></div>`;
  const manualMark = Boolean(attempt && attempt.student_answer.startsWith("["));
  const answers = attempt
    ? `<div class="mn-learn-answers">
        <div class="mn-learn-answer${attempt.is_correct || manualMark ? "" : " is-wrong"}"><span class="mn-learn-label">我的答案</span><strong>${escapeHtml(answerText(question, attempt.student_answer))}</strong>${manualMark ? "" : attempt.is_correct ? '<span class="mn-status mn-correct"><i aria-hidden="true"></i>答对</span>' : '<span class="mn-status mn-wrong"><i aria-hidden="true"></i>答错</span>'}</div>
        ${removed ? "" : `<div class="mn-learn-answer"><span class="mn-learn-label">当前答案</span><strong>${escapeHtml(answerText(question, question.answer))}</strong></div>`}
      </div>`
    : `<p class="mn-learn-empty">这一轮没有保存可核实的作答内容，只显示题目与本轮判定。</p>`;
  const cause = attempt && !attempt.is_correct
    ? `<p class="mn-learn-cause"><span class="mn-learn-label">本次错因</span>${model.causes.length ? escapeHtml(model.causes.join("、")) : '<span class="mn-learn-muted">未记录</span>'}</p>`
    : "";
  const explain = question.explain
    ? `<div class="mn-learn-explain"><span class="mn-learn-label">本题解析</span><p>${escapeHtml(question.explain)}</p></div>`
    : '<p class="mn-learn-empty">这道题暂无解析。</p>';
  return `<section class="mn-learn-section mn-learn-anchor"><h3 class="mn-learn-heading">${attempt?.is_correct ? "这次答对" : "这次答错"}</h3>
    ${meta}
    <p class="mn-learn-stem">${escapeHtml(question.stem)}</p>
    ${answers}${explain}${cause}</section>`;
}

function comparisonSection(model: LearningModel, revealed: boolean): string {
  const heading = `<h3 class="mn-learn-heading">对照着看</h3>`;
  if (!model.anchor) return "";
  if (!model.comparison) {
    return `<section class="mn-learn-section mn-learn-compare" data-learn-compare>${heading}
      <p class="mn-learn-empty">还没有另一道已作答的相关题。</p></section>`;
  }
  const { question, attempt } = model.comparison;
  const toggle = actionButton({
    label: revealed ? "收起对照" : "看对照",
    size: "sm",
    attrs: `data-learn-reveal aria-expanded="${revealed}" aria-controls="mn-learn-compare-body"`,
  });
  const body = revealed
    ? `<div class="mn-learn-unfold" id="mn-learn-compare-body">
        <div class="mn-learn-meta"><span>${escapeHtml(attemptDate(attempt))}</span><span>${attempt.is_correct ? "答对" : "答错"}${attempt.judge_mode === "manual_mark" ? "　手动标记" : ""}</span></div>
        <div class="mn-learn-answers">
          <div class="mn-learn-answer${attempt.is_correct ? "" : " is-wrong"}"><span class="mn-learn-label">当时的作答</span><strong>${escapeHtml(answerText(question, attempt.student_answer))}</strong></div>
          <div class="mn-learn-answer"><span class="mn-learn-label">当前答案</span><strong>${escapeHtml(answerText(question, question.answer))}</strong></div>
        </div>
        ${question.explain ? `<div class="mn-learn-explain"><span class="mn-learn-label">本题解析</span><p>${escapeHtml(question.explain)}</p></div>` : '<p class="mn-learn-empty">这题暂无解析。</p>'}
      </div>`
    : "";
  return `<section class="mn-learn-section mn-learn-compare" data-learn-compare>${heading}
    <div class="mn-learn-compare-head"><span class="mn-learn-meta"><span>以前做过</span><span>题库第 ${question.question_no} 题</span></span>${toggle}</div>
    <p class="mn-learn-stem">${escapeHtml(question.stem)}</p>${body}</section>`;
}

function thoughtSection(model: LearningModel): string {
  if (!model.anchor) return "";
  const text = model.comparison
    ? "两道题里，哪个条件变了？做法要变吗？"
    : "如果只改一个条件，答案还成立吗？";
  return `<div class="mn-learn-thought"><span data-icon="lightbulb" aria-hidden="true"></span><span>${text}</span></div>`;
}

function relatedSection(model: LearningModel, expanded: boolean): string {
  const toggle = linkButton({
    label: `${model.related.length} 题${model.relatedDue ? `，待复习 ${model.relatedDue} 题` : ""}`,
    attrs: `data-learn-related aria-expanded="${expanded}" aria-controls="mn-learn-related-list" aria-label="${expanded ? "收起" : "展开"}相关题目，共 ${model.related.length} 题"`,
  });
  const listId = expanded ? ' id="mn-learn-related-list"' : "";
  const list = expanded
    ? `<ul class="mn-learn-related-list"${listId}>${model.related.map((question) => {
        const status = model.anchor?.question.qid === question.qid ? "当前题" : model.comparison?.question.qid === question.qid ? "对照题" : model.practice.kind === "candidate" && model.practice.candidate.question.qid === question.qid ? (model.practice.candidate.kind === "unseen" ? "未作答" : "待复习") : "";
        return `<li><button type="button" class="mn-button mn-subtle mn-learn-related-item" data-learn-detail="${escapeHtml(question.qid)}"><span>第 ${question.question_no} 题</span><small>${escapeHtml(questionDisplayTitle(question.stem))}</small></button>${status ? `<small class="mn-learn-related-status">${status}</small>` : ""}</li>`;
      }).join("")}</ul>`
    : "";
  return `<section class="mn-learn-side-section mn-learn-side-related"><h3 class="mn-learn-heading"><span data-icon="layers" aria-hidden="true"></span>相关题目</h3>${toggle}${list}</section>`;
}

export class KnowledgeLearningModal extends AppModal {
  private readonly view: KnowledgeLearningView;
  private trigger: HTMLElement | null = null;

  constructor(app: App, private entry: LearningEntry) {
    super(app, { size: "lg", className: "mn-learn" });
    this.view = new KnowledgeLearningView(app, entry, { onClose: () => this.close() });
  }

  onOpen(): void {
    this.trigger = document.activeElement as HTMLElement | null;
    this.contentEl.addClass("mn-modal", "mn-app-modal", "mn-app-modal--lg", "mn-learn");
    this.contentEl.dataset.theme = getCurrentThemePreset();
    this.view.mount(this.contentEl, "modal");
    // 整个弹窗（含顶栏、底栏）消化 Esc 与作答字母，不穿透到底层答题。
    this.contentEl.addEventListener("keydown", (event) => this.view.trapKeys(event));
    // 读屏按知识点名播报对话框；标题先获焦，Esc / Tab 都从弹窗内开始。
    // Obsidian 在 onOpen 之后才把焦点放进 modal-container，这里延后一帧再落到标题。
    this.modalEl?.setAttribute("aria-labelledby", "mn-learn-title");
    window.setTimeout(() => {
      if (this.contentEl.isConnected) this.contentEl.querySelector<HTMLElement>("#mn-learn-title")?.focus({ preventScroll: true });
    }, 0);
    window.setTimeout(() => {
      if (this.contentEl.isConnected) this.contentEl.querySelector<HTMLElement>("#mn-learn-title")?.focus({ preventScroll: true });
    }, 120);
  }

  onClose(): void {
    super.onClose();
    // Obsidian 关弹窗后会把焦点还给之前的活动面板；延后一帧再回到触发控件，保持原页签与键盘位置。
    const trigger = this.trigger;
    window.setTimeout(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    }, 0);
  }

}

export interface KnowledgeLearningViewOptions {
  onClose?: () => void;
  closeLabel?: string;
  returnLabel?: string;
}

export class KnowledgeLearningView {
  private model: LearningModel;
  private revealed = false;
  private relatedOpen = false;
  private noteSnapshot: TopicNoteSnapshot | null = null;
  private noteState: TopicNoteSnapshot["state"] | "loading" = "loading";
  private openedDetail = new Set<string>();
  private host: HTMLElement | null = null;
  private busy = false;
  private confirmOpen = false;
  private keydownHandler: ((event: KeyboardEvent) => void) | null = null;

  constructor(
    private app: App,
    private entry: LearningEntry,
    private options: KnowledgeLearningViewOptions = {},
  ) {
    this.model = buildLearningModel(entry);
  }

  mount(host: HTMLElement, mode: "modal" | "embedded" = "embedded"): void {
    this.host = host;
    this.keydownHandler = (event: KeyboardEvent) => this.trapKeys(event);
    if (mode === "embedded") {
      host.addEventListener("keydown", this.keydownHandler, true);
      host.addClass("mn-modal", "mn-app-modal", "mn-app-modal--lg", "mn-learn", "mn-learn-embedded");
      host.dataset.theme = getCurrentThemePreset();
    }
    this.render();
    void this.loadNote();
  }

  private close(): void {
    if (this.keydownHandler && this.host) this.host.removeEventListener("keydown", this.keydownHandler, true);
    this.keydownHandler = null;
    if (this.options.onClose) this.options.onClose();
    else this.host?.dispatchEvent(new CustomEvent("knowledge-learning-close"));
  }

  private async loadNote(): Promise<void> {
    this.noteState = "loading";
    this.render();
    try {
      this.noteSnapshot = await this.entry.readTopicNote(this.entry.tag);
      this.noteState = this.noteSnapshot.state;
    } catch {
      this.noteState = "error";
    }
    if (this.host?.isConnected) {
      const focused = this.host.ownerDocument.activeElement;
      const refocusTitle = focused === this.host.querySelector("#mn-learn-title");
      this.render();
      if (refocusTitle) this.host.querySelector<HTMLElement>("#mn-learn-title")?.focus({ preventScroll: true });
    }
  }

  private render(): void {
    const model = this.model;
    const canPractice = Boolean(model.anchor) && model.practice.kind === "candidate" && Boolean(this.entry.onPractice);
    const returnLabel = this.entry.source === "review" && this.entry.question ? `返回第 ${this.entry.question.question_no} 题` : this.entry.source === "receipt" ? "返回小票" : "返回";
    const tip = this.entry.source === "review"
      ? canPractice
        ? "临时加练，提交后排期；练完回到本题，本轮进度不变"
        : "本轮进度不变"
      : canPractice
        ? model.practice.kind === "candidate" && model.practice.candidate.kind === "unseen" ? "未作答题，提交后记入正常作答" : "另一道待复习题，提交后记入正常作答"
        : "暂时没有另一道合适的题";
    const title = `${model.parentPath ? `${escapeHtml(model.parentPath)} / ` : ""}${escapeHtml(model.leafName)}`;
    const closeLabel = this.options.closeLabel || "关闭";
    if (!this.host) return;
    this.host.innerHTML = `
      <header class="mn-app-modal-head"><div class="mn-learn-head"><h2 class="mn-app-modal-title" id="mn-learn-title" tabindex="-1">${escapeHtml(model.leafName)}</h2>
        <div class="mn-learn-path" title="${title}">${escapeHtml(model.tag)}</div>
        <div class="mn-learn-source"><span data-icon="book-open" aria-hidden="true"></span><span>来自：${escapeHtml(model.sourceLabel)}</span></div></div>
        ${actionButton({ label: closeLabel, size: "sm", variant: "subtle", attrs: `data-learn-close aria-label="${escapeHtml(closeLabel)}学习卡"`, className: "mn-learn-close" })}</header>
      <div class="mn-app-modal-body"><div class="mn-learn-layout">
        <div class="mn-learn-main">${anchorSection(model)}${comparisonSection(model, this.revealed)}${thoughtSection(model)}</div>
        <aside class="mn-learn-side" aria-label="笔记与相关题目">${this.noteSection()}${relatedSection(model, this.relatedOpen)}</aside>
      </div></div>
      <footer class="mn-app-modal-foot"><small class="mn-learn-tip">${escapeHtml(tip)}</small>
        ${actionButton({ label: this.options.returnLabel || returnLabel, variant: canPractice ? "subtle" : "primary", attrs: "data-learn-return" })}
        ${canPractice ? actionButton({ label: "换一道试试", variant: "primary", attrs: "data-learn-practice" }) : ""}</footer>`;
    this.host.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => setIcon(element, element.dataset.icon || ""));
    this.host.querySelector("[data-learn-close]")?.addEventListener("click", () => this.close());
    this.host.querySelector("[data-learn-return]")?.addEventListener("click", () => this.close());
    this.host.querySelector("[data-learn-reveal]")?.addEventListener("click", (event) => {
      this.revealed = !this.revealed;
      this.render();
      this.host?.querySelector<HTMLElement>("[data-learn-reveal]")?.focus({ preventScroll: true });
      event.preventDefault();
    });
    this.host.querySelector("[data-learn-related]")?.addEventListener("click", (event) => {
      this.relatedOpen = !this.relatedOpen;
      this.render();
      this.host?.querySelector<HTMLElement>("[data-learn-related]")?.focus({ preventScroll: true });
      event.preventDefault();
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-detail]").forEach((button) => {
      button.addEventListener("click", () => {
        const qid = button.dataset.learnDetail || "";
        this.openedDetail.add(qid);
        this.entry.onDetail?.(qid);
      });
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-note-open]").forEach((button) => {
      button.addEventListener("click", () => void this.openNote(button.dataset.learnNoteOpen || ""));
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-note-adopt]").forEach((button) => {
      button.addEventListener("click", () => void this.confirmAdoptNote(button.dataset.learnNoteAdopt || ""));
    });
    this.host.querySelector("[data-learn-note-create]")?.addEventListener("click", () => void this.confirmCreateNote());
    this.host.querySelector("[data-learn-note-retry]")?.addEventListener("click", () => void this.loadNote());
    this.host.querySelector("[data-learn-practice]")?.addEventListener("click", () => void this.startPractice());
  }

  private noteSection(): string {
    const heading = `<h3 class="mn-learn-heading"><span data-icon="pen-line" aria-hidden="true"></span>知识点笔记</h3>`;
    const snapshot = this.noteSnapshot;
    if (this.noteState === "loading" || !snapshot) return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">正在读取笔记…</p></section>`;
    if (this.noteState === "error") {
      return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot.message || "笔记读取失败，请重试。")}</p>${linkButton({ label: "重试", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "conflict") {
      const items = snapshot.conflicts.map(message => `<li>${escapeHtml(message)}</li>`).join("");
      return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">笔记关联有冲突，插件不会自动选择。</p><ul class="mn-learn-note-issues">${items}</ul>${linkButton({ label: "重新检查", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "unclaimed") {
      const items = snapshot.unclaimed.map(note => `<li><div class="mn-learn-note-path">${escapeHtml(note.file_path)}</div>${linkButton({ label: "认领这篇笔记", attrs: `data-learn-note-adopt="${escapeHtml(note.file_path)}"` })}</li>`).join("");
      return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot.message)}</p><ul class="mn-learn-note-issues">${items}</ul></section>`;
    }
    if (this.noteState === "missing_registered") {
      return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot.message || "登记的笔记文件已不在库中。")}</p><div class="mn-learn-note-path">${escapeHtml(snapshot.path || snapshot.preferred_path)}</div>${linkButton({ label: "重新检查", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "missing") {
      return `<section class="mn-learn-side-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot.message || "还没有知识点笔记。")}</p>${linkButton({ label: "新建笔记", attrs: "data-learn-note-create" })}</section>`;
    }
    const notePath = snapshot.path || snapshot.preferred_path;
    const preview = notePreview(snapshot.content || "");
    const status = this.noteState === "external" ? '<p class="mn-learn-note-status">笔记路径已移动，仍按笔记 ID 关联。</p>' : "";
    const open = linkButton({ label: "打开原文", icon: "external-link", attrs: `data-learn-note-open="${escapeHtml(notePath)}"` });
    return `<section class="mn-learn-side-section mn-learn-notes">${heading}${status}${preview ? `<p class="mn-learn-note-preview">${escapeHtml(preview)}</p>` : '<p class="mn-learn-empty">这篇笔记还没写内容。</p>'}<div class="mn-learn-note-path">${escapeHtml(notePath)}</div>${open}</section>`;
  }

  private async openNote(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`未找到笔记，可先在库中搜索：${path}`);
      return;
    }
    await this.app.workspace.getLeaf("tab").openFile(file);
  }

  private confirmCreateNote(): void {
    if (this.busy || this.confirmOpen) return;
    const snapshot = this.noteSnapshot;
    const path = snapshot?.preferred_path || topicNotePathOf(this.entry.tag);
    const modal = new ConfirmActionModal(
      this.app,
      "新建知识点笔记？",
      `将在 ${path} 新建并写入稳定 ID 元数据，不会改动题库或复习计划。`,
      "新建并打开",
      () => {
        this.confirmOpen = false;
        void this.createNote();
      },
    );
    modal.open();
    this.confirmOpen = true;
    const originalClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      this.confirmOpen = false;
      originalClose();
    };
  }

  private confirmAdoptNote(path: string): void {
    if (this.busy || this.confirmOpen) return;
    const modal = new ConfirmActionModal(
      this.app,
      "认领这篇笔记？",
      `将为 ${path} 写入或补齐稳定 ID 元数据；正文不会改动。`,
      "认领并打开",
      () => {
        this.confirmOpen = false;
        void this.adoptNote(path);
      },
    );
    modal.open();
    this.confirmOpen = true;
    const originalClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      this.confirmOpen = false;
      originalClose();
    };
  }

  private async createNote(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const file = await this.entry.createNote(this.entry.tag, topicNoteTemplate(this.entry.tag));
      await this.loadNote();
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      new Notice(`新建知识点笔记失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.busy = false;
    }
  }

  private async adoptNote(path: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const file = await this.entry.adoptNote(this.entry.tag, path);
      await this.loadNote();
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch (error) {
      new Notice(`认领知识点笔记失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.busy = false;
    }
  }

  /** Esc / Enter / A–D 只在学习卡内消化，不穿透到底层答题。 */
  trapKeys(event: KeyboardEvent): void {
    const key = event.key;
    if (key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.close();
      return;
    }
    if (!/^[a-dA-D]$/.test(key) || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, a, input, textarea, select, [contenteditable]")) return;
    // 学习卡内不响应作答字母；显式吞掉，避免 Scope 把它当成底层选择题。
    event.preventDefault();
    event.stopPropagation();
  }

  private async startPractice(): Promise<void> {
    const { onPractice } = this.entry;
    if (!onPractice || this.busy) return;
    if (this.entry.isStale?.()) {
      new Notice("题库已更新，请重新打开学习卡");
      return;
    }
    const picked = this.model.practice;
    if (picked.kind !== "candidate") return;
    // 开练前复核候选仍可用；失效就刷新并提示，不静默换题。
    const fresh = buildLearningModel({
      ...this.entry,
      exclude: new Set([...(this.entry.exclude ?? []), ...this.openedDetail]),
    });
    const still = fresh.practice.kind === "candidate" && fresh.practice.candidate.item.qid === picked.candidate.item.qid;
    if (!still) {
      this.model = fresh;
      this.render();
      new Notice("这道题已不可开练，已刷新学习卡");
      return;
    }
    this.close();
    onPractice(picked.candidate.item);
  }
}
