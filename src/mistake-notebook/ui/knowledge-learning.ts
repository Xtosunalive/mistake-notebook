import { App, Notice, TFile, setIcon } from "obsidian";
import type { TopicNoteSnapshot } from "../adapters/store";
import { askModel, readConnection } from "../adapters/topic-model";
import { topicNoteTemplate } from "../domain/knowledge";
import { hydrateRichImages, renderRichText } from "../ui/rich-text";
import { buildTopicGuidePrompt } from "../domain/topic-guide";
import {
  notePreview,
  selectAnchor,
  selectPractice,
  questionInTopic,
  topicNotePathOf,
  type AnchorQuestion,
  type LearningSource,
  type PracticeResult,
} from "../domain/knowledge-learning";
import { answerText } from "./answer-card";
import type { ReviewSessionItem } from "../domain/review-queue";
import type { SessionOutcome } from "../domain/review-session";
import { getLocale, t } from "../i18n";
import type { Attempt, NotebookState, Question } from "../types";
import { escapeHtml, formatTime, questionDisplayTitle, todayString } from "../utils";
import { actionButton, iconButton, linkButton } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";
import { TopicConnectionModal } from "./topic-connection";
import { getCurrentThemePreset } from "../settings";

export type { LearningSource };

export interface LearningEntry {
  source: LearningSource;
  tag: string;
  state: NotebookState;
  /** 答题进入：当前题与本次作答；汇总进入：本轮会话；分析进入：日期范围；管理进入：无。 */
  question?: Question;
  attempt?: Attempt | null;
  inlineFeedback?: boolean;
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
  adoptNote: (path: string, filePath: string, snapshot: TopicNoteSnapshot) => Promise<TFile>;
  /** 追加 AI 讲解到笔记（missing 状态会先建笔记），切库时拒绝。 */
  appendTopicGuide: (snapshot: TopicNoteSnapshot, guide: string, date: string) => Promise<void>;
  /** 解析笔记 ID 对应的当前文件。 */
  resolveTopicNote: (snapshot: TopicNoteSnapshot) => Promise<TFile>;
  /** 弹窗打开期间业务数据版本是否仍一致；笔记登记表自动修复不触发。 */
  isStale?: () => boolean;
}

export interface LearningModel {
  source: LearningSource;
  tag: string;
  parentPath: string;
  leafName: string;
  anchor: AnchorQuestion | null;
  practice: PracticeResult;
  related: Array<{ question: Question; attempt: Attempt }>;
  inlineFeedback?: boolean;
  causes: string[];
}

export function buildLearningModel(entry: LearningEntry): LearningModel {
  const { state, tag, source } = entry;
  const slash = tag.lastIndexOf("/");
  const parentPath = slash > 0 ? tag.slice(0, slash).split("/").join(" / ") : "";
  const leafName = slash >= 0 ? tag.slice(slash + 1) : tag;
  const picked = source === "topic" ? null : selectAnchor(state, tag, source, entry);
  const anchor = picked?.kind === "anchor" ? picked.anchor : null;
  const exclude = new Set(entry.exclude ?? []);
  if (anchor) exclude.add(anchor.question.qid);
  const hierarchical = source === "topic";
  const inScope = (question: Question) => hierarchical ? questionInTopic(question, tag) : question.tags.includes(tag);
  const practice = selectPractice(state, tag, exclude, anchor?.question.qid, hierarchical);
  const latestAttempts = new Map<string, Attempt>();
  for (const attempt of state.attempts) {
    const current = latestAttempts.get(attempt.qid);
    if (!current || attempt.timestamp > current.timestamp) latestAttempts.set(attempt.qid, attempt);
  }
  const related = state.questions
    .filter(question => inScope(question) && question.qid !== anchor?.question.qid && latestAttempts.has(question.qid))
    .map(question => ({ question, attempt: latestAttempts.get(question.qid)! }))
    .sort((left, right) => Number(left.attempt.is_correct) - Number(right.attempt.is_correct)
      || left.question.question_no - right.question.question_no);
  return {
    source,
    inlineFeedback: entry.inlineFeedback,
    tag,
    parentPath,
    leafName,
    anchor,
    practice,
    related,
    causes: anchor?.attempt ? state.knowledge.causes[anchor.attempt.attempt_id] ?? [] : [],
  };
}

function attemptDate(attempt: Attempt): string {
  return formatTime(attempt.timestamp).slice(0, 10);
}

function anchorSection(model: LearningModel): string {
  const anchor = model.anchor;
  if (!anchor) return "";
  const { question, attempt } = anchor;
  const removed = model.anchor?.removed;
  const isCorrect = Boolean(attempt?.is_correct);
  const heading = model.inlineFeedback || model.source === "review" || model.source === "receipt"
    ? (isCorrect ? t("这次答对") : t("这次答错"))
    : attempt
      ? (isCorrect ? t("上次答对，{date}", { date: attemptDate(attempt) }) : t("上次答错，{date}", { date: attemptDate(attempt) }))
      : t("还没有作答");
  const answers = attempt
    ? `<div class="mn-learn-answers">
        <div class="mn-learn-answer"><span class="mn-learn-label">${escapeHtml(t("我的答案"))}</span><strong>${escapeHtml(answerText(question, attempt.student_answer, attempt.judge_mode === "manual_mark"))}</strong></div>
        ${removed ? "" : `<div class="mn-learn-answer"><span class="mn-learn-label">${escapeHtml(t("当前答案"))}</span><strong>${escapeHtml(answerText(question, question.answer))}</strong></div>`}
      </div>`
    : "";
  const cause = attempt && !attempt.is_correct && model.causes.length
    ? `<p class="mn-learn-cause"><span class="mn-learn-label">${escapeHtml(t("错因："))}</span>${escapeHtml(model.causes.join(t("、")))}</p>`
    : "";
  return `<section class="mn-learn-section mn-learn-anchor"><h3 class="mn-learn-heading">${escapeHtml(heading)}${attempt?.judge_mode === "manual_mark" ? escapeHtml(t("，手动标记")) : ""}${removed ? escapeHtml(t("，原题已移除")) : ""}</h3>
    <p class="mn-learn-stem">${renderRichText(question.stem)}</p>
    ${answers}${cause}</section>`;
}

function compareSection(model: LearningModel, expanded: boolean, openQid: string | null, showAll: boolean): string {
  if (!model.related.length) return "";
  const toggle = `<button type="button" class="mn-learn-fold" data-learn-related aria-expanded="${expanded}" aria-controls="mn-learn-compare-list">
    <span>${escapeHtml(t("对照着看"))}</span><span class="mn-learn-fold-side">${escapeHtml(t("{count} 题", { count: model.related.length }))}</span></button>`;
  const shown = showAll ? model.related : model.related.slice(0, 3);
  const more = model.related.length > 3 ? `<button type="button" class="mn-learn-fold" data-learn-more aria-expanded="${showAll}">${escapeHtml(showAll ? t("收起") : t("还有 {count} 题", { count: model.related.length - 3 }))}</button>` : "";
  const list = expanded
    ? `<div id="mn-learn-compare-list">${shown.map(({ question, attempt }) => {
        const open = openQid === question.qid;
        const manualMark = attempt.judge_mode === "manual_mark";
        const result = attempt.is_correct ? t("答对") : t("答错");
        const detail = open ? `<div class="mn-learn-compare-panel" id="mn-learn-compare-${escapeHtml(question.qid)}" data-learn-compare-detail>
          <div class="mn-learn-answers">
            <div class="mn-learn-answer"><span class="mn-learn-label">${escapeHtml(t("当时的作答（{result}）", { result }))}</span><strong>${escapeHtml(answerText(question, attempt.student_answer, attempt.judge_mode === "manual_mark"))}</strong></div>
            <div class="mn-learn-answer"><span class="mn-learn-label">${escapeHtml(t("当前答案"))}</span><strong>${escapeHtml(answerText(question, question.answer))}</strong></div>
          </div>
          ${question.explain ? `<div class="mn-learn-explain"><span class="mn-learn-label">${escapeHtml(t("解析"))}</span><p>${renderRichText(question.explain)}</p></div>` : ""}
          <button type="button" class="mn-learn-compare-detail" data-learn-detail="${escapeHtml(question.qid)}">${escapeHtml(t("题目详情"))}</button>
        </div>` : "";
        return `<div class="mn-learn-compare-row" data-learn-compare-row>
          <button type="button" class="mn-learn-compare-top" data-learn-compare-toggle="${escapeHtml(question.qid)}" aria-expanded="${open}" aria-controls="mn-learn-compare-${escapeHtml(question.qid)}">
            <span class="mn-learn-compare-stem">${escapeHtml(questionDisplayTitle(question.stem))}</span>
            <span class="mn-learn-compare-result">${manualMark ? escapeHtml(t("手动 ")) : ""}${escapeHtml(result)}</span>
          </button>${detail}</div>`;
      }).join("")}${more}</div>`
    : "";
  return `<section class="mn-learn-section mn-learn-compare" data-learn-compare>
    ${toggle}${list}</section>`;
}

export class KnowledgeLearningModal extends AppModal {
  private readonly view: KnowledgeLearningView;
  private trigger: HTMLElement | null = null;

  constructor(app: App, private entry: LearningEntry) {
    super(app, { size: "lg", className: "mn-learn" });
    this.view = new KnowledgeLearningView(app, entry, { onClose: () => this.close(), onDetail: entry.onDetail });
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
  onDetail?: (qid: string) => void;
  closeLabel?: string;
  returnLabel?: string;
}

export class KnowledgeLearningView {
  private model: LearningModel;
  private explainOpen = false;
  private relatedOpen = false;
  private showAllRelated = false;
  private compareOpenQid: string | null = null;
  private noteSnapshot: TopicNoteSnapshot | null = null;
  private noteState: TopicNoteSnapshot["state"] | "loading" = "loading";
  private openedDetail = new Set<string>();
  private host: HTMLElement | null = null;
  private busy = false;
  private confirmOpen = false;
  private aiGenerating = false;
  private aiWriting = false;
  private aiGuide = "";
  private aiWrittenGuide = "";
  private aiError = "";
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
    const returnLabel = model.inlineFeedback || this.entry.source === "review" || this.entry.source === "receipt" ? "继续作答" : "返回";
    const tip = !model.anchor ? "" : this.entry.source === "review"
      ? canPractice
        ? t("临时加练，提交后排期；练完回到本题，本轮进度不变")
        : t("本轮进度不变")
      : canPractice
        ? model.practice.kind === "candidate" && model.practice.candidate.kind === "unseen" ? t("未作答题，提交后记入正常作答") : t("另一道待复习题，提交后记入正常作答")
        : model.inlineFeedback ? "" : t("暂时没有另一道合适的题");
    if (!this.host) return;
    const oldBody = this.host.querySelector<HTMLElement>(".mn-app-modal-body");
    const scrollTop = oldBody?.scrollTop || 0;
    const focused = this.host.ownerDocument.activeElement;
    const active = this.host.contains(focused) ? focused : null;
    const activeCompare = active instanceof HTMLElement ? active.dataset.learnCompareToggle || "" : "";
    const activeId = active?.id || "";
    this.host.innerHTML = `
      <header class="mn-app-modal-head"><div class="mn-learn-head"><h2 class="mn-app-modal-title" id="mn-learn-title" tabindex="-1">${escapeHtml(model.leafName)}</h2></div>
        ${this.options.closeLabel ? iconButton({ icon: "x", label: this.options.closeLabel, attrs: "data-learn-close", className: "mn-learn-close" }) : ""}</header>
      <div class="mn-app-modal-body"><div class="mn-learn-layout">
        <div class="mn-learn-main">${anchorSection(model)}
          ${!model.anchor ? "" : model.anchor.question.explain ? `<div class="mn-learn-section mn-learn-explain-fold"><button type="button" class="mn-learn-fold" data-learn-explain aria-expanded="${this.explainOpen}"><span>${escapeHtml(t("解析"))}</span><span class="mn-learn-fold-side">${escapeHtml(this.explainOpen ? t("收起") : t("展开"))}</span></button>${this.explainOpen ? `<div class="mn-learn-explain"><p>${renderRichText(model.anchor.question.explain)}</p></div>` : ""}</div>` : `<section class="mn-learn-section mn-learn-explain-fold"><div class="mn-learn-fold"><span>${escapeHtml(t("解析"))}</span><span class="mn-learn-fold-side">${escapeHtml(t("这道题暂无解析"))}</span></div></section>`}
          ${this.noteSection()}${this.aiGuideSection()}${compareSection(model, this.relatedOpen, this.compareOpenQid, this.showAllRelated)}</div>
      </div></div>
      <footer class="mn-app-modal-foot"><small class="mn-learn-tip">${escapeHtml(tip)}</small>
        ${actionButton({ label: this.options.returnLabel || returnLabel, variant: canPractice ? "subtle" : "primary", attrs: "data-learn-return" })}
        ${canPractice ? actionButton({ label: "换一道试试", variant: "primary", attrs: "data-learn-practice" }) : ""}</footer>`;
    hydrateRichImages(this.host, this.app);
    const body = this.host.querySelector<HTMLElement>(".mn-app-modal-body");
    if (body && scrollTop) body.scrollTop = scrollTop;
    if (activeCompare) this.host.querySelector<HTMLElement>(`[data-learn-compare-toggle="${CSS.escape(activeCompare)}"]`)?.focus({ preventScroll: true });
    else if (activeId) this.host.querySelector<HTMLElement>(`#${CSS.escape(activeId)}`)?.focus({ preventScroll: true });
    this.host.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => setIcon(element, element.dataset.icon || ""));
    this.host.querySelector("[data-learn-close]")?.addEventListener("click", () => this.close());
    this.host.querySelector("[data-learn-return]")?.addEventListener("click", () => this.close());
    this.host.querySelector("[data-learn-explain]")?.addEventListener("click", () => {
      this.explainOpen = !this.explainOpen;
      this.render();
      this.host?.querySelector<HTMLElement>("[data-learn-explain]")?.focus({ preventScroll: true });
    });
    this.host.querySelector("[data-learn-related]")?.addEventListener("click", (event) => {
      this.relatedOpen = !this.relatedOpen;
      this.render();
      this.host?.querySelector<HTMLElement>("[data-learn-related]")?.focus({ preventScroll: true });
      event.preventDefault();
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-compare-toggle]").forEach((button) => {
      button.addEventListener("click", () => {
        const qid = button.dataset.learnCompareToggle || "";
        this.compareOpenQid = this.compareOpenQid === qid ? null : qid;
        if (qid) this.openedDetail.add(qid);
        this.render();
      });
    });
    this.host.querySelector("[data-learn-more]")?.addEventListener("click", () => {
      this.showAllRelated = !this.showAllRelated;
      this.render();
      this.host?.querySelector<HTMLElement>("[data-learn-more]")?.focus({ preventScroll: true });
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-detail]").forEach((button) => {
      button.addEventListener("click", () => this.options.onDetail?.(button.dataset.learnDetail || ""));
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-note-open]").forEach((button) => {
      button.addEventListener("click", () => void this.openNote(button.dataset.learnNoteOpen || ""));
    });
    this.host.querySelectorAll<HTMLElement>("[data-learn-note-adopt]").forEach((button) => {
      button.addEventListener("click", () => void this.confirmAdoptNote(button.dataset.learnNoteAdopt || ""));
    });
    this.host.querySelector("[data-learn-note-create]")?.addEventListener("click", () => void this.confirmCreateNote());
    this.host.querySelector("[data-learn-note-retry]")?.addEventListener("click", () => void this.loadNote());
    this.host.querySelector("[data-learn-ai-guide]")?.addEventListener("click", () => void this.generateAiGuide());
    this.host.querySelector("[data-learn-ai-write]")?.addEventListener("click", () => void this.writeAiGuideToNote());
    this.host.querySelector("[data-learn-practice]")?.addEventListener("click", () => void this.startPractice());
  }

  private aiGuideSection(): string {
    const heading = `<div class="mn-learn-ai-head"><h3 class="mn-learn-heading">${escapeHtml(t("AI 错题讲解与避坑总结"))}</h3>${actionButton({
      label: this.aiGenerating ? "正在结合错题生成讲解…" : this.aiGuide ? "重新生成" : "AI 生成讲解总结",
      variant: "subtle",
      size: "sm",
      attrs: `data-learn-ai-guide${this.aiGenerating || this.aiWriting ? " disabled" : ""}`,
    })}</div>`;
    const error = this.aiError ? `<p class="mn-learn-empty">${escapeHtml(this.aiError)}</p>` : "";
    const writable = (this.noteState === "ready" || this.noteState === "external" || this.noteState === "missing") && this.aiGuide !== this.aiWrittenGuide;
    const body = this.aiGuide
      ? `<div class="mn-learn-ai-body"><pre class="mn-learn-ai-text">${escapeHtml(this.aiGuide)}</pre><div class="mn-learn-ai-actions">${actionButton({
          label: this.aiGuide === this.aiWrittenGuide ? t("已写入知识点笔记") : "写入知识点笔记",
          variant: "primary",
          size: "sm",
          attrs: `data-learn-ai-write${this.aiWriting || this.aiGenerating || !writable ? " disabled" : ""}`,
        })}</div></div>`
      : "";
    const connection = readConnection(this.app);
    let origin = "—";
    try {
      origin = new URL(connection.endpoint ?? "").origin;
    } catch {
      origin = "—";
    }
    const { questionCount } = buildTopicGuidePrompt(this.entry.state, this.entry.tag, getLocale());
    const meta = `<p class="mn-learn-ai-meta">${escapeHtml(t("将向 {origin} 发送当前知识点及 {count} 道错题的题干、选项、参考答案和解析文本。", { origin, count: String(questionCount) }))}</p>`;
    return `<section class="mn-learn-section mn-learn-ai">${heading}${meta}${error}${body}</section>`;
  }

  private async generateAiGuide(): Promise<void> {
    if (this.aiGenerating || this.aiWriting) return;
    if (this.entry.isStale?.()) {
      new Notice(t("题库已更新，请重新打开学习卡"));
      return;
    }
    const connection = readConnection(this.app);
    if (!connection.endpoint || !connection.model) {
      new Notice(t("请先在「模型设置」中配置本地或云端 AI 接口。"));
      new TopicConnectionModal(this.app, () => { if (this.host?.isConnected) this.render(); }).open();
      return;
    }
    const { prompt, questionCount } = buildTopicGuidePrompt(this.entry.state, this.entry.tag, getLocale(), this.app.vault.getFiles().map((file) => file.path));
    if (!questionCount) {
      this.aiError = t("该知识点下暂无可用于生成讲解的题目。");
      this.render();
      return;
    }
    this.aiGenerating = true;
    this.aiError = "";
    this.aiGuide = "";
    this.aiWrittenGuide = "";
    this.render();
    try {
      const reply = (await askModel(this.app, connection, prompt)).trim();
      if (!reply) throw new Error(t("AI 回复为空，生成讲解失败"));
      this.aiGuide = reply;
    } catch (error) {
      this.aiError = t("生成讲解失败：{error}", { error: error instanceof Error ? error.message : String(error) });
    } finally {
      this.aiGenerating = false;
      if (this.host?.isConnected) this.render();
    }
  }

  private async writeAiGuideToNote(): Promise<void> {
    if (!this.aiGuide || this.aiWriting || this.aiGenerating) return;
    if (this.noteState !== "ready" && this.noteState !== "external" && this.noteState !== "missing") return;
    if (this.entry.isStale?.()) {
      new Notice(t("题库已更新，请重新打开学习卡"));
      return;
    }
    this.aiWriting = true;
    this.render();
    try {
      const snapshot = this.noteSnapshot;
      if (!snapshot) throw new Error(t("笔记尚未就绪，稍后再试。"));
      await this.entry.appendTopicGuide(snapshot, this.aiGuide, todayString());
      this.aiWrittenGuide = this.aiGuide;
      new Notice(t("已写入知识点笔记"));
      await this.loadNote();
    } catch (error) {
      new Notice(t("写入知识点笔记失败：{error}", { error: error instanceof Error ? error.message : String(error) }), 8000);
    } finally {
      this.aiWriting = false;
      if (this.host?.isConnected) this.render();
    }
  }

  private noteSection(): string {
    const heading = `<h3 class="mn-learn-heading">${escapeHtml(t("知识点笔记"))}</h3>`;
    const snapshot = this.noteSnapshot;
    if (this.noteState === "loading") return `<section class="mn-learn-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(t("正在读取笔记…"))}</p></section>`;
    if (this.noteState === "error" || !snapshot) {
      return `<section class="mn-learn-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot?.message || t("笔记读取失败，请重试。"))}</p>${linkButton({ label: "重试", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "conflict") {
      const items = snapshot.conflicts.map(message => `<li>${escapeHtml(message)}</li>`).join("");
      return `<section class="mn-learn-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(t("笔记关联有冲突，插件不会自动选择。"))}</p><ul class="mn-learn-note-issues">${items}</ul>${linkButton({ label: "重新检查", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "unclaimed") {
      const items = snapshot.unclaimed.map(note => `<li><div class="mn-learn-note-path">${escapeHtml(note.file_path)}</div>${linkButton({ label: "认领这篇笔记", attrs: `data-learn-note-adopt="${escapeHtml(note.file_path)}"` })}</li>`).join("");
      return `<section class="mn-learn-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(t("选择已有笔记，确认后关联到这个知识点。"))}</p><ul class="mn-learn-note-issues">${items}</ul></section>`;
    }
    if (this.noteState === "missing_registered") {
      return `<section class="mn-learn-section mn-learn-notes">${heading}<p class="mn-learn-empty">${escapeHtml(snapshot.message || t("登记的笔记文件已不在库中。"))}</p>${linkButton({ label: "重新检查", attrs: "data-learn-note-retry" })}</section>`;
    }
    if (this.noteState === "missing") {
      return getLocale() === "zh"
        ? `<section class="mn-learn-section mn-learn-notes"><button type="button" class="mn-learn-fold" data-learn-note-create><span>知识点笔记</span><span class="mn-learn-fold-side">新建</span></button></section>`
        : `<section class="mn-learn-section mn-learn-notes"><button type="button" class="mn-learn-fold" data-learn-note-create><span>${escapeHtml(t("知识点笔记"))}</span><span class="mn-learn-fold-side">${escapeHtml(t("新建"))}</span></button></section>`;
    }
    const notePath = snapshot.path || snapshot.preferred_path;
    const preview = notePreview(snapshot.content || "");
    const status = this.noteState === "external" ? `<p class="mn-learn-note-status">${escapeHtml(t("笔记路径已移动，仍按笔记 ID 关联。"))}</p>` : "";
    const open = `<button type="button" class="mn-learn-fold" data-learn-note-open="${escapeHtml(notePath)}"><span>${escapeHtml(t("知识点笔记"))}</span><span class="mn-learn-fold-side">${escapeHtml(t("打开"))}</span></button>`;
    return `<section class="mn-learn-section mn-learn-notes">${open}${status}${preview ? `<p class="mn-learn-note-preview">${escapeHtml(preview)}</p>` : `<p class="mn-learn-empty">${escapeHtml(t("这篇笔记还没写内容。"))}</p>`}</section>`;
  }

  private async openNote(path: string): Promise<void> {
    try {
      if (this.entry.isStale?.()) {
        new Notice(t("题库已更新，请重新打开学习卡"));
        return;
      }
      const snapshot = this.noteSnapshot ?? await this.entry.readTopicNote(this.entry.tag);
      const file = await this.entry.resolveTopicNote(snapshot);
      await this.app.workspace.getLeaf("tab").openFile(file);
    } catch {
      new Notice(t("未找到笔记，可先在库中搜索：{path}", { path }));
    }
  }

  private confirmCreateNote(): void {
    if (this.busy || this.confirmOpen) return;
    const snapshot = this.noteSnapshot;
    const path = snapshot?.preferred_path || topicNotePathOf(this.entry.tag);
    const modal = new ConfirmActionModal(
      this.app,
      "新建知识点笔记？",
      t("将在 {path} 新建并写入稳定 ID 元数据，不会改动题库或复习计划。", { path }),
      "新建并打开",
      () => this.createNote(),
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
      t("将为 {path} 写入或补齐稳定 ID 元数据；正文不会改动。", { path }),
      "认领并打开",
      () => this.adoptNote(path),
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
      if (this.entry.isStale?.()) throw new Error(t("题库已更新，请重新打开学习卡"));
      const file = await this.entry.createNote(this.entry.tag, topicNoteTemplate(this.entry.tag));
      await this.loadNote();
      await this.app.workspace.getLeaf("tab").openFile(file);
    } finally {
      this.busy = false;
    }
  }

  private async adoptNote(path: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.entry.isStale?.()) throw new Error(t("题库已更新，请重新打开学习卡"));
      if (!this.noteSnapshot) throw new Error(t("题库已更新，请重新打开学习卡"));
      const file = await this.entry.adoptNote(this.entry.tag, path, this.noteSnapshot);
      await this.loadNote();
      await this.app.workspace.getLeaf("tab").openFile(file);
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
      new Notice(t("题库已更新，请重新打开学习卡"));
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
      new Notice(t("这道题已不可开练，已刷新学习卡"));
      return;
    }
    this.close();
    onPractice(picked.candidate.item);
  }
}
