import { ItemView, Notice, Scope, TAbstractFile, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import {
  TABLE_LABELS,
  actionButton,
  appliedFilterTags,
  bindCollapsibleCards,
  collapsibleCard, filterPopover, iconButton, linkButton, searchBox, taskRow,
  dataTable,
  emptyState,
  paperListItem,
  resultStatus,
  statusPill,
} from "./ui/components";
import { Preferences } from "./ui/preferences";
import { ConfirmActionModal, PaperPicker, QuestionDetailModal, QuestionHistoryModal } from "./ui/modals";
import { PendingReviewModal } from "./ui/pending-review";
import { openPendingReviews } from "./domain/pending-review";
import { openRestoreReview } from "./ui/restore-review";
import { TopicManager } from "./ui/topic-manager";
import { TopicEditor, annotationRow } from "./ui/topic-editor";
import { KnowledgeLearningModal, KnowledgeLearningView, type LearningEntry, type LearningSource } from "./ui/knowledge-learning";
import { processedQids, receiptTopics } from "./domain/knowledge-learning";
import { belongsTo, importPrompt, topics, UNCLASSIFIED, type KnowledgeChange } from "./domain/knowledge";
import { TopicAnalysis } from "./adapters/topic-analysis";
import { QuestionLibrary } from "./ui/question-library";
import { BackupPanel } from "./ui/backup-panel";
import { PracticeSession } from "./ui/practice-session";
import { openOriginalQuestion } from "./ui/open-original";
import { QuestionEditor } from "./ui/question-editor";
import { AnalysisCards } from "./ui/analysis-cards";
import { applyPagerClick, pagerHtml, paginate, type PageState } from "./ui/paging";
import { hydrateRichImages } from "./ui/rich-text";
import { mountAnswerTrendChart, trendDescription, type TrendMetric } from "./ui/analysis-chart";
import type { AnswerTrendChart } from "./ui/analysis-chart";
import { MistakeNotebookStore } from "./adapters/store";
import { answerGroup, bindAnswerCard, renderAnswerCard, selectAnswerChoice } from "./ui/answer-card";
import { questionHeading } from "./adapters/markdown";
import { applyTypeChoices, planImport } from "./domain/import-plan";
import { questionKey } from "./domain/question-identity";
import type { ImportUndoPlan, ImportUndoRecord } from "./domain/import-undo";
import { choiceOptions, gradeAnswer } from "./domain/grading";
import { attemptsForQuestion } from "./domain/review";
import { parseBatchInput } from "./domain/parser";
import {
  dailySeries,
  previousSeries,
  rangeStats,
} from "./domain/analysis";
import type { DayPoint, RangeStats } from "./domain/analysis";
import type { ReconciliationReport } from "./domain/reconciliation";
import type { DeletedPaperRecord, DeletedPaperRestorePlan, RestoreChoice } from "./domain/deletion-recovery";
import { liveStatus } from "./domain/scheduler";
import {
  buildReviewQueue,
  filterQueueRows,
  itemsForRows,
  queueCounts,
  queueIndex,
  reviewItemForQuestion,
} from "./domain/review-queue";
import type { QueueFilter, ReviewSessionItem } from "./domain/review-queue";
import {
  REVIEW_SESSION_STORAGE_KEY,
  createReviewSession,
  pendingReviewQuestions,
  restoreReviewSession,
  sessionSummary,
  toReviewSessionSnapshot,
  wrongRetryItems,
} from "./domain/review-session";
import type { ReviewSessionState, SessionSummary } from "./domain/review-session";
import { SAMPLE_JSON, SAMPLE_PIPE, VIEW_TYPE_MISTAKE_NOTEBOOK, normalizeThemePreset } from "./settings";
import type {
  Card,
  MainTab,
  NotebookState,
  Paper,
  PaperLink,
  ParsedQuestion,
  Question,
  QuestionType,
} from "./types";
import {
  diffDays,
  escapeHtml,
  formatTime,
  questionDisplayTitle,
  stripBom,
  todayString,
  typeLabel,
  withoutMd,
} from "./utils";
import { getLocale, t, type MessageKey } from "./i18n";

function listSep(): string {
  return getLocale() === "zh" ? "，" : ", ";
}

function enumSep(): string {
  return getLocale() === "zh" ? "、" : ", ";
}

function semiSep(): string {
  return getLocale() === "zh" ? "；" : "; ";
}

type VaultMode =
  | "reconcile"
  | "backup"
  | "deleted"
  | "imported"
  | "papers"
  | "knowledge"
  | "questions"
  | "paper_links"
  | "cards"
  | "attempts"
  | "daily_log"
  | "config"
  | "rounds"
  | "notebook"
  | "paper";

interface ReviewSummaryState {
  summary: SessionSummary;
  wrongItems: ReviewSessionItem[];
  /** 离开汇总前临时保留本轮会话，用于 K04 分组与 K05 排除整轮出现过的题。 */
  session: ReviewSessionState;
}

const TABS: Array<{ id: MainTab; label: MessageKey }> = [
  { id: "home", label: "今日复习" },
  { id: "notebook", label: "题库" },
  { id: "review", label: "学习分析" },
];

export class MistakeNotebookView extends ItemView {
  private store: MistakeNotebookStore;
  private rootEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private activeTab: MainTab = "home";
  private loading = true;
  private busy = false;
  private practice: PracticeSession;
  private library = new QuestionLibrary();
  private readonly reviewGroup = answerGroup();
  private topicAnalysis: TopicAnalysis;
  private selectedPaperId = "";
  private vaultPaperId = "";
  private importTitle = t("新建卷-{date}", { date: todayString() });
  private importText = "";
  private importTypeChoices = new Map<string, QuestionType>();
  private importSourcePath = "";
  private importSourceText?: string;
  private importDirty = false;
  private importUndo: (ImportUndoRecord & { plan: ImportUndoPlan }) | null = null;
  private importTimer: number | null = null;
  private importFormat: "text" | "json" = "text";
  private importStep: 1 | 2 | 3 = 1;
  private reviewActionRevision = 0;
  private reviewRevealedQid = "";
  private scanError = "";
  private pendingDeletions: DeletedPaperRecord[] = [];
  private bankStatus: QueueFilter = "review";
  private bankTag = "all";
  private bankQuery = "";
  private bankPopQuery = "";
  private collapsedCards = new Set<string>(["notebook-cleared"]);
  private vaultMode: VaultMode = "paper_links";
  private analysisRange: 7 | 30 | 90 = 7;
  private analysisCards = new AnalysisCards();
  private scanningDue = false;
  private reviewSession: ReviewSessionState | null = null;
  private pausedSession: ReviewSessionState | null = null;
  private extraPracticeReturn: ReviewSessionState | null = null;
  private reviewSummary: ReviewSummaryState | null = null;
  private summaryTopicsExpanded = false;
  private preferences: Preferences;
  private sessionKey: string;
  private draftTimer: number | null = null;
  private polling = false;
  private vaultRenderToken = 0;
  private dataReloadTimer: number | null = null;
  private dayRolloverTimer: number | null = null;
  private lastRenderedDay = "";
  private analysisChart: AnswerTrendChart | null = null;
  private trendMetric: TrendMetric = "total";
  private selectedDay: string | null = null;
  private homePager: PageState = { page: 0, size: 0 };
  private homeQueueItems: ReviewSessionItem[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private relayoutTimer: number | null = null;
  private backupPanel: BackupPanel;

  constructor(leaf: WorkspaceLeaf, store: MistakeNotebookStore, private pluginVersion = "") {
    super(leaf);
    this.store = store;
    this.topicAnalysis = new TopicAnalysis(this.app, store, (id, message) => {
      if (!this.rootEl) return;
      new Notice(message);
      if (this.activeTab === "notebook" && !this.busy && !this.reviewSession && !this.reviewSummary &&
          (this.library.scopeId !== "" || this.currentPaper()?.id === id)) this.render();
      void this.refreshDataFingerprint();
    });
    this.preferences = new Preferences(this.app);
    this.backupPanel = new BackupPanel(this.app, store, {
      version: this.pluginVersion,
      reload: () => this.reload(),
    });
    this.sessionKey = REVIEW_SESSION_STORAGE_KEY + ":" + store.dataFolder;
  }

  /** 把当前外观主题预设挂到根元素，accent 只进隔离区，骨架不随主题变色。 */
  applyThemePreset(): void {
    if (this.rootEl) this.rootEl.dataset.theme = normalizeThemePreset(this.store.themePreset);
  }

  /** 切换语言后重建顶栏文案并重绘当前页。 */
  applyLanguage(): void {
    if (!this.rootEl) return;
    this.buildShell();
    this.render();
  }

  getViewType(): string {
    return VIEW_TYPE_MISTAKE_NOTEBOOK;
  }

  getDisplayText(): string {
    return t("错题本");
  }

  getIcon(): string {
    return "book-open-check";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mistake-notebook-container");
    this.contentEl.empty();
    this.rootEl = this.contentEl.createDiv({ cls: "mn-root" });
    this.rootEl.setAttribute("aria-busy", "false");
    this.applyThemePreset();
    this.loadCollapsedCards();
    this.buildShell();
    if (this.bodyEl && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.scheduleRelayout());
      this.resizeObserver.observe(this.bodyEl);
    }
    this.scope = new Scope(this.app.scope);
    this.registerReviewShortcuts();
    this.registerEvent(this.app.workspace.on("css-change", () => {
      if (this.activeTab === "review" && !this.loading && !this.reviewSession && !this.reviewSummary) {
        this.renderAnalysis(false);
      }
    }));
    await this.reload();
    this.registerDataFolderEvents();
    this.registerDomEvent(window, "beforeunload", event => {
      if (this.practice?.dirty.length) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    this.registerInterval(window.setInterval(() => void this.scanDueInBackground(), 30 * 60 * 1000));
    // Obsidian 不索引点目录（.mistake-notebook）里的文件，vault 事件不会触发；用轻量 stat 轮询兜底外部修改。
    this.registerInterval(window.setInterval(() => void this.pollDataChanges(), 3000));
    this.registerDomEvent(window, "focus", () => void this.pollDataChanges().then(() => this.scanDueInBackground()));
    this.registerDomEvent(window, "blur", () => {
      if (this.draftTimer !== null) this.persistActiveSession();
    });
    this.scheduleDayRollover();
  }

  async onClose(): Promise<void> {
    this.practice?.dispose();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.relayoutTimer !== null) window.clearTimeout(this.relayoutTimer);
    this.relayoutTimer = null;
    this.topicAnalysis.clear();
    this.destroyAnalysisChart();
    if (this.reviewSession) this.persistActiveSession();
    this.extraPracticeReturn = null;
    if (this.importTimer !== null) window.clearTimeout(this.importTimer);
    if (this.dataReloadTimer !== null) window.clearTimeout(this.dataReloadTimer);
    if (this.dayRolloverTimer !== null) window.clearTimeout(this.dayRolloverTimer);
    this.importTimer = null;
    this.dataReloadTimer = null;
    this.dayRolloverTimer = null;
    this.rootEl = null;
    this.bodyEl = null;
  }

  private loadCollapsedCards(): void {
    const saved = this.preferences.read("mistake-notebook:collapsed-cards");
    if (Array.isArray(saved)) this.collapsedCards = new Set(saved.filter(id => typeof id === "string"));
  }

  private saveCollapsedCards(): void {
    this.preferences.write("mistake-notebook:collapsed-cards", [...this.collapsedCards]);
  }

  private persistActiveSession(): boolean {
    if (this.draftTimer !== null) window.clearTimeout(this.draftTimer);
    this.draftTimer = null;
    const session = this.extraPracticeReturn ?? this.reviewSession;
    if (!session) return true;
    return this.preferences.write(this.sessionKey, toReviewSessionSnapshot(session));
  }

  private clearSessionStorage(): void {
    if (this.draftTimer !== null) window.clearTimeout(this.draftTimer);
    this.draftTimer = null;
    this.preferences.write(this.sessionKey, null);
  }

  private loadPausedSession(): void {
    const key = REVIEW_SESSION_STORAGE_KEY + ":" + this.store.dataFolder;
    if (!this.practice || key !== this.sessionKey) {
      if (this.reviewSession) this.persistActiveSession();
      this.sessionKey = key;
      this.topicAnalysis.clear();
      this.practice?.dispose();
      this.library = new QuestionLibrary();
      this.practice = new PracticeSession(this.app, this.store, () => {
        if (this.activeTab === "notebook") this.render();
      }, () => {
        this.library.scopeId = "";
        this.library.view = "list";
        this.library.open();
      }, () => this.refreshDataFingerprint());
      this.reviewSession = null;
      this.extraPracticeReturn = null;
      this.reviewSummary = null;
    }
    if (this.reviewSession || this.reviewSummary) return;
    const saved = this.preferences.read(key, REVIEW_SESSION_STORAGE_KEY, raw => Boolean(restoreReviewSession(this.state, raw)));
    this.pausedSession = restoreReviewSession(this.state, saved);
    if (saved && !this.pausedSession) this.clearSessionStorage();
  }

  /** 监听数据目录与已登记原卷的文件变化，debounce 后从磁盘重读并核对源文件。 */
  private registerDataFolderEvents(): void {
    const onChange = (file: TAbstractFile | null | undefined): void => this.scheduleDataReload(file?.path || "");
    this.registerEvent(this.app.vault.on("modify", onChange));
    this.registerEvent(this.app.vault.on("create", onChange));
    this.registerEvent(
      this.app.vault.on("delete", (file) => this.scheduleDataReload(file?.path || "", true)),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.scheduleDataReload(oldPath, true);
        this.scheduleDataReload(file?.path || "");
      }),
    );
  }

  private dataFingerprint = "";

  private async dataFolderFingerprint(): Promise<string> {
    const names = ["questions.json", "knowledge.json", "paper_links.json", "cards.json", "papers.json", "config.json", "daily_log.json", "attempts.jsonl", "rounds.jsonl", "deletion_registry.json", "import_registry.json", "pending_reviews.json"];
    const parts = await Promise.all(
      names.map(async (name) => {
        try {
          const stat = await this.app.vault.adapter.stat(this.store.path(name));
          return `${name}:${stat ? `${stat.mtime}:${stat.size}` : "missing"}`;
        } catch {
          return `${name}:missing`;
        }
      }),
    );
    return parts.join("|");
  }

  private async refreshDataFingerprint(): Promise<void> {
    this.dataFingerprint = await this.dataFolderFingerprint();
  }

  /** 轮询数据文件指纹：外部修改后静默重读，保证页面始终是磁盘上的最新真源。 */
  private async pollDataChanges(): Promise<void> {
    if (!this.rootEl || this.rootEl.ownerDocument.hidden || this.polling || this.loading || this.busy || this.practice?.busy || this.scanningDue) return;
    this.polling = true;
    try {
      const fingerprint = await this.dataFolderFingerprint();
      if (!this.rootEl || this.loading || this.busy || fingerprint === this.dataFingerprint) return;
      await this.reload(false, true);
    } finally {
      this.polling = false;
    }
  }

  private isDataFile(path: string): boolean {
    const folder = this.store.dataFolder.replace(/\/+$/, "");
    return Boolean(folder) && (path === folder || path.startsWith(`${folder}/`));
  }

  private isTrackedPaperFile(path: string): boolean {
    return this.state.papers.some((paper) => paper.path === path || paper.nb_path === path);
  }

  private scheduleDataReload(path: string, allowTrackedPaper = false): void {
    if ((!allowTrackedPaper && !this.isDataFile(path)) || !this.rootEl) return;
    if (allowTrackedPaper && !this.isTrackedPaperFile(path)) return;
    // 插件自己的写盘事件在 busy/loading 期间忽略，避免自触发闪烁。
    if (this.loading || this.busy) return;
    if (this.dataReloadTimer !== null) window.clearTimeout(this.dataReloadTimer);
    this.dataReloadTimer = window.setTimeout(() => {
      this.dataReloadTimer = null;
      if (!this.rootEl || this.loading || this.busy) return;
      void this.reload(false, true);
    }, 350);
  }

  /** 到次日零点自动重算，避免页面跨天停留在昨天的区间窗口。 */
  private scheduleDayRollover(): void {
    if (this.dayRolloverTimer !== null) window.clearTimeout(this.dayRolloverTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    this.dayRolloverTimer = window.setTimeout(() => {
      this.dayRolloverTimer = null;
      void this.scanDueInBackground().finally(() => this.scheduleDayRollover());
    }, Math.max(1000, next.getTime() - now.getTime()));
  }

  private get state(): NotebookState {
    return this.store.snapshot;
  }

  private buildShell(): void {
    if (!this.rootEl) return;
    this.rootEl.innerHTML = `
      <header class="mn-header">
        <div class="mn-header-inner">
          <nav class="mn-nav" aria-label="${escapeHtml(t("错题本导航"))}">
            ${TABS.map((tab) => `
              <button class="mn-tab" type="button" data-tab="${tab.id}">
                <span>${t(tab.label)}</span>
              </button>
            `).join("")}
          </nav>
          <div class="mn-header-actions">
            ${actionButton({ label: t("导入卷子"), variant: "primary", icon: "plus", className: "mn-nav-import", attrs: 'data-tab="import"' })}
            ${actionButton({ label: t("开始复习"), variant: "primary", icon: "play", className: "mn-nav-review", attrs: "data-home-primary" })}
          </div>
        </div>
      </header>
      <main class="mn-body"><div class="mn-body-inner"><div class="mn-loading">${t("正在读取错题本数据…")}</div></div></main>
    `;
    this.bodyEl = this.rootEl.querySelector(".mn-body-inner");
    this.hydrateIcons(this.rootEl.querySelector<HTMLElement>(".mn-header"));
    bindCollapsibleCards(this.bodyEl, this.collapsedCards, () => {
      this.saveCollapsedCards();
      this.scheduleRelayout(460);
    });
    this.rootEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
      button.addEventListener("click", () => this.requestTab(button.dataset.tab as MainTab));
    });
    this.rootEl.querySelector<HTMLButtonElement>("[data-home-primary]")?.addEventListener("click", () => {
      if (this.activeTab === "home") {
        if (this.homeQueueItems.length) this.startReviewSession(this.homeQueueItems);
        return;
      }
      this.startReviewSession();
    });
    this.registerDomEvent(document, "pointerdown", (event) => {
      const target = event.target as Node | null;
      this.bodyEl?.querySelectorAll<HTMLElement>(".mn-dropdown.is-open").forEach((root) => {
        if (target && root.contains(target)) return;
        this.setDropdownOpen(root, false);
      });
      this.bodyEl?.querySelectorAll<HTMLElement>(".mn-filter-pop:not([hidden])").forEach((pop) => {
        const anchor = pop.closest<HTMLElement>("[data-filter-anchor]");
        if (target && anchor?.contains(target)) return;
        this.closeFilterPop(pop);
      });
      this.bodyEl?.querySelectorAll<HTMLElement>(".mn-weak-sort").forEach((wrap) => {
        if (target && wrap.contains(target)) return;
        wrap.querySelector<HTMLElement>("[data-weak-sort-menu]")?.setAttribute("hidden", "");
        wrap.querySelector("[data-weak-sort-toggle]")?.setAttribute("aria-expanded", "false");
        wrap.closest<HTMLElement>(".mn-card")?.classList.remove("is-dropdown-open");
      });
    });
    this.registerDomEvent(document, "keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Escape") return;
      const openSort = this.bodyEl?.querySelector<HTMLElement>(".mn-weak-sort-menu:not([hidden])");
      if (openSort) {
        event.preventDefault();
        const wrap = openSort.closest<HTMLElement>(".mn-weak-sort");
        openSort.setAttribute("hidden", "");
        wrap?.querySelector("[data-weak-sort-toggle]")?.setAttribute("aria-expanded", "false");
        wrap?.closest<HTMLElement>(".mn-card")?.classList.remove("is-dropdown-open");
        wrap?.querySelector<HTMLElement>("[data-weak-sort-toggle]")?.focus();
        return;
      }
      const openPop = this.bodyEl?.querySelector<HTMLElement>(".mn-filter-pop:not([hidden])");
      if (openPop) {
        event.preventDefault();
        this.closeFilterPop(openPop);
        openPop.closest<HTMLElement>("[data-filter-anchor]")?.querySelector<HTMLElement>("[data-filter-toggle]")?.focus();
        return;
      }
      this.closeDropdowns();
    });
  }

  private closeFilterPop(pop: HTMLElement): void {
    pop.hidden = true;
    pop.closest<HTMLElement>("[data-filter-anchor]")?.querySelector<HTMLElement>("[data-filter-toggle]")?.setAttribute("aria-expanded", "false");
  }

  /** 容器尺寸或卡片折叠变化后重算当前页条数并保住页首锚点；防抖合并连续 resize。 */
  private scheduleRelayout(delay = 120): void {
    if (this.relayoutTimer !== null) window.clearTimeout(this.relayoutTimer);
    this.relayoutTimer = window.setTimeout(() => {
      this.relayoutTimer = null;
      this.relayoutView();
    }, delay);
  }

  private relayoutView(): void {
    if (!this.rootEl || !this.bodyEl || this.loading || this.reviewSession || this.reviewSummary) return;
    if (this.activeTab === "home") this.renderHome();
    else if (this.activeTab === "notebook") this.library.relayout();
    else if (this.activeTab === "review") this.renderAnalysis(false);
  }

  /** 统一封装的自定义下拉：不依赖系统原生 select 弹层，列表宽度跟随内容自适应。 */
  private dropdownHtml(config: {
    id: string;
    label: string;
    value: string;
    options: Array<{ value: string; label: string }>;
    className: string;
    triggerClass?: string;
    align?: "left" | "right";
    searchable?: boolean;
  }): string {
    const selected = config.options.find((option) => option.value === config.value) || config.options[0];
    return `<div class="mn-dropdown ${config.className}${config.align === "right" ? " is-right" : ""}">
      <button class="mn-dropdown-trigger ${config.triggerClass || ""}" type="button" id="${config.id}" data-dropdown-toggle aria-haspopup="listbox" aria-expanded="false" aria-label="${escapeHtml(config.label)}" title="${escapeHtml(config.label)}">
        <span class="mn-dropdown-value">${escapeHtml(selected?.label || "")}</span>
      </button>
      <div class="mn-dropdown-panel${config.searchable ? " has-search" : ""}" role="listbox" aria-label="${escapeHtml(config.label)}" hidden>
        ${config.searchable ? `<div class="mn-dropdown-header">${searchBox({ attrs: "data-dropdown-search", placeholder: t("搜索{label}", { label: config.label }), ariaLabel: t("搜索{label}", { label: config.label }) })}</div>` : ""}
        <div class="mn-dropdown-list">
          ${config.options.map((option) => {
            const active = option.value === config.value;
            return `<button class="mn-dropdown-option${active ? " is-active" : ""}" type="button" role="option" aria-selected="${active}" data-dropdown-value="${escapeHtml(option.value)}"><span class="mn-dropdown-option-label">${escapeHtml(option.label)}</span><span class="mn-dropdown-check" data-icon="check" aria-hidden="true"></span></button>`;
          }).join("")}
          ${config.searchable ? `<div class="mn-dropdown-empty" hidden>${t("没有匹配的选项")}</div>` : ""}
        </div>
      </div>
    </div>`;
  }

  private setDropdownOpen(root: HTMLElement, open: boolean): void {
    const toggle = root.querySelector<HTMLElement>("[data-dropdown-toggle]");
    const panel = root.querySelector<HTMLElement>(".mn-dropdown-panel");
    root.classList.toggle("is-open", open);
    root.closest<HTMLElement>(".mn-card")?.classList.toggle("is-dropdown-open", open);
    toggle?.setAttribute("aria-expanded", String(open));
    if (panel) panel.hidden = !open;
    if (panel) {
      const search = panel.querySelector<HTMLInputElement>("[data-dropdown-search]");
      if (search) {
        if (open) {
          search.value = "";
          panel.querySelectorAll<HTMLElement>(".mn-dropdown-option").forEach((option) => { option.hidden = false; });
          const empty = panel.querySelector<HTMLElement>(".mn-dropdown-empty");
          if (empty) empty.hidden = true;
          search.focus();
        }
      }
    }
    if (open && !panel?.querySelector<HTMLInputElement>("[data-dropdown-search]")) {
      panel?.querySelector<HTMLElement>(".mn-dropdown-option.is-active")?.focus();
    }
  }

  private closeDropdowns(): void {
    this.bodyEl?.querySelectorAll<HTMLElement>(".mn-dropdown.is-open").forEach((root) => this.setDropdownOpen(root, false));
  }

  private bindDropdown(id: string, onSelect: (value: string) => void): void {
    const root = this.bodyEl?.querySelector<HTMLElement>(`#${id}`)?.closest<HTMLElement>(".mn-dropdown");
    if (!root) return;
    const toggle = root.querySelector<HTMLElement>("[data-dropdown-toggle]");
    const panel = root.querySelector<HTMLElement>(".mn-dropdown-panel");
    if (!toggle || !panel) return;
    toggle.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = panel.hidden;
      this.closeDropdowns();
      if (open) this.setDropdownOpen(root, true);
    });
    toggle.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (key !== "ArrowDown" && key !== "ArrowUp") return;
      event.preventDefault();
      this.closeDropdowns();
      this.setDropdownOpen(root, true);
    });
    panel.addEventListener("click", (event) => {
      const option = (event.target as HTMLElement).closest<HTMLElement>("[data-dropdown-value]");
      if (!option) return;
      onSelect(option.dataset.dropdownValue || "");
    });
    const search = panel.querySelector<HTMLInputElement>("[data-dropdown-search]");
    if (search) {
      search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        let visible = 0;
        panel.querySelectorAll<HTMLElement>(".mn-dropdown-option").forEach((option) => {
          const text = (option.textContent || "").toLowerCase();
          const match = !query || text.includes(query);
          option.hidden = !match;
          if (match) visible += 1;
        });
        const empty = panel.querySelector<HTMLElement>(".mn-dropdown-empty");
        if (empty) empty.hidden = visible > 0;
      });
    }
    panel.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (event.isComposing) return;
      const optionsList = Array.from(panel.querySelectorAll<HTMLElement>("[data-dropdown-value]:not([hidden])"));
      const current = optionsList.indexOf(panel.ownerDocument.activeElement as HTMLElement);
      if (key === "Enter" && event.target === search && optionsList.length) {
        event.preventDefault();
        optionsList[0].click();
        return;
      }
      if (key === "Escape") {
        event.preventDefault();
        this.setDropdownOpen(root, false);
        toggle.focus();
        return;
      }
      if (key !== "ArrowDown" && key !== "ArrowUp") return;
      event.preventDefault();
      if (key === "ArrowUp" && current === 0 && search) {
        search.focus();
        return;
      }
      const next = key === "ArrowDown" ? Math.min(optionsList.length - 1, current + 1) : Math.max(0, current - 1);
      optionsList[next]?.focus();
    });
  }

  private requestTab(tab: MainTab): void {
    this.practice?.cancelPending();
    if (this.practice?.answering) {
      this.practice.leave(() => this.requestTab(tab));
      return;
    }
    if (this.reviewSession) {
      this.pauseReviewSession(tab, false);
      return;
    }
    if (this.reviewSummary) {
      this.reviewSummary = null;
      this.activeTab = tab;
      if (tab === "import") this.importStep = 1;
      this.render();
      return;
    }
    const activate = () => {
      this.activeTab = tab;
      if (tab === "import") this.importStep = 1;
      this.render();
    };
    if (tab !== "import" && this.activeTab === "import" && this.importDirty) {
      new ConfirmActionModal(
        this.app,
        t("离开导入页？"),
        t("可返回继续编辑。关闭错题本后草稿会丢失。"),
        t("保留草稿并离开"),
        activate,
      ).open();
      return;
    }
    activate();
  }

  private confirmDraftChange(replace: () => void): void {
    if (!this.importDirty || !this.importText) {
      replace();
      return;
    }
    new ConfirmActionModal(this.app, t("替换当前草稿？"), t("当前导入内容将被替换，此操作无法撤销。"), t("替换草稿"), replace, true).open();
  }

  private replaceImportDraft(text: string, title: string, format: "text" | "json", path = ""): void {
    this.confirmDraftChange(() => {
      this.importTypeChoices.clear();
      this.importText = text;
      this.importTitle = title;
      this.importSourcePath = path;
      this.importSourceText = path ? text : undefined;
      this.importFormat = format;
      this.importDirty = true;
      this.importStep = 1;
      this.renderImport();
    });
  }

  private clearImportDraft(): void {
    const clear = () => {
      this.importTypeChoices.clear();
      this.importText = "";
      this.importSourcePath = "";
      this.importSourceText = undefined;
      this.importDirty = false;
      this.importStep = 1;
      this.renderImport();
    };
    if (!this.importText) {
      clear();
      return;
    }
    new ConfirmActionModal(
      this.app,
      t("清空导入草稿？"),
      t("当前导入内容将被删除，此操作无法撤销。"),
      t("清空草稿"),
      clear,
      true,
    ).open();
  }

  async reload(showNotice = false, quiet = false): Promise<void> {
    this.backupPanel.clearImport();
    if (!quiet) {
      this.loading = true;
      this.render();
    }
    try {
      await this.store.load();
      const dueCount = await this.store.scanDue();
      this.pendingDeletions = await this.store.pendingDeletions();
      this.ensurePaperSelection();
      this.loadPausedSession();
      this.loading = false;
      this.render();
      await this.refreshDataFingerprint();
      if (showNotice) new Notice(dueCount ? t("已刷新，{count} 道题已到复习时间", { count: dueCount }) : t("错题本已刷新"));
    } catch (error) {
      this.loading = false;
      const message = error instanceof Error ? error.message : String(error);
      if (quiet) {
        this.scanError = message;
        this.renderScanError();
        return;
      }
      if (this.bodyEl) {
        this.bodyEl.innerHTML = `<div class="mn-empty mn-error"><strong>${t("读取失败")}</strong><p>${escapeHtml(message)}</p>${actionButton({ label: t("重试"), variant: "subtle", attrs: 'id="mn-retry-load"' })}</div>`;
        this.bodyEl.querySelector("#mn-retry-load")?.addEventListener("click", () => void this.reload(true));
      }
      new Notice(t("错题本读取失败：{message}", { message }), 8000);
    }
  }

  private async scanDueInBackground(): Promise<void> {
    if (this.loading || this.busy || this.scanningDue) return;
    this.scanningDue = true;
    try {
      const dayChanged = this.lastRenderedDay !== todayString();
      const count = await this.store.scanDue();
      this.scanError = "";
      this.bodyEl?.querySelector("[data-scan-error]")?.remove();
      if (count > 0) await this.refreshDataFingerprint();
      if (count > 0 || dayChanged) {
        this.render();
        if (count > 0) new Notice(t("{count} 道题已到期并回到随卷错题本", { count }));
      }
    } catch (error) {
      this.scanError = error instanceof Error ? error.message : String(error);
      this.renderScanError();
    } finally {
      this.scanningDue = false;
    }
  }

  private renderScanError(): void {
    if (!this.bodyEl || !this.scanError || this.loading) return;
    this.bodyEl.querySelector("[data-scan-error]")?.remove();
    const notice = document.createElement("div");
    notice.dataset.scanError = "";
    notice.className = "mn-operation-notice";
    notice.innerHTML = `<span>${escapeHtml(t("检查复习时间失败：{message}", { message: this.scanError }))}</span>${actionButton({ label: t("重试"), variant: "subtle", attrs: 'data-retry-scan="1"' })}`;
    notice.querySelector("button")?.addEventListener("click", () => void this.scanDueInBackground());
    this.bodyEl.prepend(notice);
  }

  private ensurePaperSelection(): void {
    const papers = this.state.papers;
    if (this.selectedPaperId !== "all" && !papers.some((paper) => paper.id === this.selectedPaperId)) this.selectedPaperId = "all";
    if (!papers.some((paper) => paper.id === this.vaultPaperId)) this.vaultPaperId = this.selectedPaperId;
  }

  /** 同步顶栏右侧「开始复习」主按钮的题数、可用态与主次样式。 */
  private syncNavReviewButton(items?: ReviewSessionItem[]): void {
    const start = this.rootEl?.querySelector<HTMLButtonElement>("[data-home-primary]");
    if (!start) return;
    const inSession = this.loading || Boolean(this.reviewSession) || Boolean(this.reviewSummary);
    const hideOnHomeFilter = this.activeTab === "home" && (this.bankStatus === "mastered" || this.bankStatus === "archived");
    start.hidden = inSession || hideOnHomeFilter;
    const queue = items ?? buildReviewQueue(this.state);
    const startCount = queue.length;
    start.disabled = startCount === 0;
    const subtle = Boolean(this.pausedSession);
    start.classList.toggle("mn-subtle", subtle);
    start.classList.toggle("mn-primary", !subtle);
    const label = start.querySelector("span:last-child");
    if (label) label.textContent = startCount ? t("开始复习（{count} 题）", { count: startCount }) : t("开始复习");
  }

  private render(): void {
    if (!this.rootEl || !this.bodyEl) return;
    this.destroyAnalysisChart();
    if (!this.loading) this.lastRenderedDay = todayString();
    this.rootEl.classList.toggle("mn-is-busy", this.busy);
    this.rootEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
      const active = button.dataset.tab === this.activeTab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
      if (button.classList.contains("mn-nav-import")) {
        button.classList.toggle("mn-primary", !active);
        button.classList.toggle("mn-subtle", active);
      }
    });
    this.syncNavReviewButton();
    if (this.loading) {
      this.bodyEl.innerHTML = `<div class="mn-loading">${t("正在读取错题本数据…")}</div>`;
      return;
    }
    if (this.reviewSession) {
      this.renderReviewSession();
      this.hydrateIcons();
      return;
    }
    if (this.reviewSummary) {
      this.renderReviewSummary();
      this.hydrateIcons();
      return;
    }
    if (this.activeTab === "home") return this.renderHome();
    if (this.activeTab === "import") this.renderImport();
    if (this.activeTab === "notebook") this.renderLibrary();
    if (this.activeTab === "review") return this.renderAnalysis();
    if (this.activeTab === "vault") this.renderVault();
    this.hydrateIcons();
  }

  /** 渲染后统一把 data-icon 交给 Obsidian setIcon（lucide 图标集），并解析内联图片。 */
  private hydrateIcons(root = this.rootEl): void {
    if (!root) return;
    root.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => {
      const icon = element.dataset.icon;
      if (icon) setIcon(element, icon);
    });
    hydrateRichImages(root, this.app);
  }

  /** 开始今日复习；不传 items 时优先续播已暂停会话，否则启动全量待复习队列。 */
  startReviewSession(items?: ReviewSessionItem[]): void {
    if (!this.rootEl) return;
    if (this.loading) {
      new Notice(t("错题本正在读取数据，请稍候"));
      return;
    }
    if (this.reviewSession) {
      this.render();
      return;
    }
    if (items === undefined && this.pausedSession) {
      this.resumeReviewSession();
      return;
    }
    const queue = items ?? buildReviewQueue(this.state);
    if (!queue.length) {
      new Notice(t("当前没有待复习题"));
      return;
    }
    if (this.pausedSession) {
      this.confirmReplacePaused(queue);
      return;
    }
    this.beginReviewSession(queue);
  }

  /** 从单题、知识点或分组建入口开练；已有会话/暂停会话时先确认再切换，避免静默丢进度。 */
  private startReviewSubset(items: ReviewSessionItem[]): void {
    if (!this.rootEl) return;
    if (this.extraPracticeReturn) {
      new Notice(t("请先完成或返回当前临时加练"));
      return;
    }
    if (this.loading) {
      new Notice(t("错题本正在读取数据，请稍候"));
      return;
    }
    if (!items.length) {
      new Notice(t("当前没有可练的题"));
      return;
    }
    if (this.reviewSession) {
      new ConfirmActionModal(
        this.app,
        t("开始新练习？"),
        t("将结束当前复习，保留已提交的作答。"),
        t("开始练习"),
        () => {
          return this.run(async () => {
            await this.store.completeRound();
            this.reviewSession = null;
            this.extraPracticeReturn = null;
            this.pausedSession = null;
            this.reviewSummary = null;
            this.clearSessionStorage();
            this.beginReviewSession(items);
          }, "throw");
        },
      ).open();
      return;
    }
    if (this.pausedSession) {
      this.confirmReplacePaused(items);
      return;
    }
    this.beginReviewSession(items);
  }

  private startExtraPractice(item: ReviewSessionItem): void {
    if (!this.reviewSession?.submitted || this.extraPracticeReturn || this.loading || this.busy) return;
    if (!reviewItemForQuestion(this.state, item.qid, item.paperId)) {
      new Notice(t("这道题已不可开练，请重新打开学习卡"));
      return;
    }
    this.extraPracticeReturn = this.reviewSession;
    this.reviewSession = createReviewSession([item]);
    this.render();
    this.scrollReviewToTop();
  }

  private endExtraPractice(notice?: string): void {
    const original = this.extraPracticeReturn;
    if (!original) return;
    this.extraPracticeReturn = null;
    this.reviewSession = original;
    if (notice) new Notice(notice);
    this.render();
    this.scrollReviewToTop();
  }

  private beginReviewSession(items: ReviewSessionItem[]): void {
    this.practice?.cancelSwitch();
    this.reviewSession = createReviewSession(items);
    this.pausedSession = null;
    this.reviewSummary = null;
    this.activeTab = "home";
    this.persistActiveSession();
    this.render();
    this.scrollReviewToTop();
  }

  private confirmReplacePaused(items: ReviewSessionItem[]): void {
    this.practice?.cancelSwitch();
    new ConfirmActionModal(
      this.app,
      t("放弃上次复习并开始？"),
      t("上次未完成的进度会清空，已经提交的作答会保留。"),
      t("开始练习"),
      () => {
        return this.run(async () => {
          await this.store.completeRound();
          this.reviewSession = null;
          this.extraPracticeReturn = null;
          this.pausedSession = null;
          this.reviewSummary = null;
          this.clearSessionStorage();
          this.beginReviewSession(items);
        }, "throw");
      },
    ).open();
  }

  private resumeReviewSession(): void {
    if (!this.pausedSession) return;
    const restored = restoreReviewSession(this.state, toReviewSessionSnapshot(this.pausedSession));
    if (!restored) {
      this.pausedSession = null;
      this.clearSessionStorage();
      this.render();
      return;
    }
    this.practice?.cancelSwitch();
    this.reviewSession = restored;
    this.pausedSession = null;
    this.reviewSummary = null;
    this.activeTab = "home";
    this.persistActiveSession();
    this.render();
    this.scrollReviewToTop();
  }

  /** 暂停当前会话并回到指定页；显式暂停写入失败时保持当前会话不丢失。 */
  private pauseReviewSession(tab: MainTab, explicit: boolean): void {
    if (!this.reviewSession) return;
    const saved = this.persistActiveSession();
    if (explicit && !saved) {
      new Notice(t("本地存储不可用，当前进度无法暂停，请继续完成或直接结束本轮。"), 5000);
      return;
    }
    this.pausedSession = this.extraPracticeReturn ?? this.reviewSession;
    this.extraPracticeReturn = null;
    this.reviewSession = null;
    this.reviewSummary = null;
    this.activeTab = tab;
    if (tab === "import") this.importStep = 1;
    this.render();
  }

  private confirmDiscardPausedSession(): void {
    if (!this.pausedSession) return;
    new ConfirmActionModal(
      this.app,
      t("放弃上次复习？"),
      t("已经提交的作答会保留，未提交的进度会清空。"),
      t("放弃本轮"),
      () => {
        return this.run(async () => {
          await this.store.completeRound();
          this.pausedSession = null;
          this.clearSessionStorage();
        }, "throw");
      },
    ).open();
  }

  /** 插件设置页的数据文件入口：复用现有数据文件视图，不占主导航。 */
  openDataFiles(): void {
    this.requestTab("vault");
  }

  private currentReviewSessionItem(): ReviewSessionItem | undefined {
    if (!this.reviewSession) return undefined;
    return this.reviewSession.items[this.reviewSession.index];
  }

  /** 判分后的下次复习说明：用排程结果的 due_date 现算，已掌握时不再提示日期。 */
  private reviewScheduleLabel(card?: Card): string {
    if (!card) return t("已记录作答");
    if (card.status === "mastered") return t("已掌握，不再安排复习");
    const days = diffDays(card.schedule.due_date, todayString());
    const when = days <= 0 ? t("今天") : t("{days} 天后", { days });
    return t("下次复习：{when}（{date}）", { when, date: card.schedule.due_date });
  }

  /** 复习会话的键盘选择：只更新单选框与选中态，不整块重绘，滚动位置不跳。 */
  private applyReviewChoice(question: Question, choice: string): void {
    if (!this.reviewSession || this.reviewSession.submitted) return;
    this.reviewSession.drafts[question.qid] = choice;
    this.persistActiveSession();
    if (this.bodyEl) selectAnswerChoice(this.bodyEl, choice);
  }

  private submitDraftReviewAnswer(question: Question): void {
    if (!this.reviewSession || this.reviewSession.submitted || question.type === "subjective") return;
    const submittedAnswer = (this.reviewSession.drafts[question.qid] || "").trim();
    if (!submittedAnswer) {
      new Notice(t("请先作答"));
      return;
    }
    const result = gradeAnswer(question, submittedAnswer);
    void this.submitReviewAnswer(result.ok, submittedAnswer, "auto");
  }

  private confirmFinishReview(): void {
    new ConfirmActionModal(
      this.app,
      t("结束当前复习？"),
      t("将保留已提交的作答并显示本轮成绩。"),
      t("结束复习"),
      () => this.finishReviewSession("home", "throw"),
    ).open();
  }

  private scrollReviewToTop(): void {
    this.bodyEl?.closest<HTMLElement>(".mn-body")?.scrollTo({ top: 0 });
  }

  private scrollReviewActionsIntoView(): void {
    if (!this.reviewSession?.submitted) return;
    this.bodyEl?.querySelector<HTMLElement>(".mn-session-actions")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null;
    if (!element || !element.tagName) return false;
    const tag = element.tagName.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return Boolean(element.isContentEditable);
  }

  /** 视图作用域键盘：只在错题本视图聚焦且处于作答会话时生效，不注册全局 Enter 监听。 */
  private registerReviewShortcuts(): void {
    this.scope?.register(null, null, (evt) => this.handleReviewShortcut(evt));
  }

  private handleReviewShortcut(evt: KeyboardEvent): boolean | void {
    const session = this.reviewSession;
    if (!session || !this.rootEl || this.loading || this.busy) return true;
    if (evt.defaultPrevented || evt.isComposing || evt.metaKey || evt.ctrlKey || evt.altKey) return true;
    if (document.querySelector(".modal-container")) return true;
    if (this.bodyEl?.querySelector(".mn-dropdown.is-open")) return true;
    const item = this.currentReviewSessionItem();
    const question = item ? this.question(item.qid) : undefined;
    if (!item || !question) return true;
    const target = evt.target as HTMLElement | null;
    const fromAnswerField = Boolean(target?.closest?.(".mn-answer-field"));
    const fromTextAnswer = Boolean(target?.classList?.contains("mn-text-answer"));
    if (target?.closest?.("button,summary")) return true;
    if (!fromAnswerField && this.isEditableTarget(target)) return true;
    const key = evt.key;

    if (key === "Escape") {
      evt.preventDefault();
      if (this.extraPracticeReturn) this.endExtraPractice();
      else this.confirmFinishReview();
      return false;
    }
    if (session.submitted) {
      if (key === "Enter" || key === " " || key === "ArrowRight") {
        evt.preventDefault();
        if (this.extraPracticeReturn) this.endExtraPractice();
        else this.advanceReviewSession();
        return false;
      }
      return true;
    }
    if (question.type === "subjective") return true;
    if (fromTextAnswer) {
      if (key === "Enter") {
        evt.preventDefault();
        this.submitDraftReviewAnswer(question);
        return false;
      }
      return true;
    }
    const lower = key.toLowerCase();
    let choice = "";
    if (lower.length === 1 && "abcd".includes(lower)) choice = lower.toUpperCase();
    else if (["1", "2", "3", "4"].includes(key)) choice = ["A", "B", "C", "D"][Number(key) - 1];
    if (choice && question.type === "single_choice") {
      const exists = choiceOptions(question.options).some(option => option.key === choice);
      if (!exists) return true;
      evt.preventDefault();
      this.applyReviewChoice(question, choice);
      return false;
    }
    if (key === "Enter" || key === " ") {
      evt.preventDefault();
      this.submitDraftReviewAnswer(question);
      return false;
    }
    return true;
  }

  private renderReviewSession(): void {
    if (!this.bodyEl || !this.reviewSession) return;
    const item = this.currentReviewSessionItem();
    const question = item ? this.question(item.qid) : undefined;
    const card = item ? this.card(item.qid) : undefined;
    const source = item && this.state.paper_links.find(link => link.qid === item.qid && link.paper_id === item.paperId);
    if (!item || !question || !source) {
      if (this.extraPracticeReturn) {
        this.endExtraPractice(t("这道题已不可开练，已返回原题"));
        return;
      }
      this.reviewSession = null;
      this.pausedSession = null;
      this.reviewSummary = null;
      this.clearSessionStorage();
      this.renderHome();
      return;
    }
    this.reviewActionRevision = this.store.stateRevision;
    const answer = this.reviewSession.drafts[question.qid] || "";
    const submitted = this.reviewSession.submitted;
    const result = this.reviewSession.result;
    const submittedAnswer = this.reviewSession.submittedAnswer;
    const total = this.reviewSession.items.length;
    const current = this.reviewSession.index + 1;
    const progressPct = Math.round((current / total) * 100);
    const paper = this.state.papers.find((entry) => entry.id === item.paperId);
    const extra = this.extraPracticeReturn;
    const original = extra && this.question(extra.items[extra.index].qid);
    const isLast = this.reviewSession.index + 1 >= this.reviewSession.items.length;
    const returnLabel = original ? t("返回第 {no} 题", { no: original.question_no }) : t("返回原题");
    const nextLabel = extra ? returnLabel : isLast ? t("完成复习") : t("下一题");
    const choiceHint = question.type === "single_choice"
      ? `<span class="mn-session-hint-group"><kbd class="mn-kbd">A</kbd><span>–</span><kbd class="mn-kbd">D</kbd><span>${t("选择")}</span></span>`
      : "";
    const enterHint = question.type === "subjective" && !submitted ? "" : `<span class="mn-session-hint-group"><kbd class="mn-kbd">⏎</kbd><span>${submitted ? (extra ? t("返回") : isLast ? t("完成") : t("下一题")) : t("提交")}</span></span>`;
    const escHint = `<span class="mn-session-hint-group"><kbd class="mn-kbd">Esc</kbd><span>${extra ? t("返回") : t("结束")}</span></span>`;
    const subjective = question.type === "subjective";
    const revealed = subjective && this.reviewRevealedQid === question.qid;
    const revealControl = subjective
      ? actionButton({ label: revealed ? t("隐藏参考答案") : t("查看参考答案"), variant: "subtle", attrs: "data-session-reveal" })
      : "";
    const masteredControl = extra || !card || card.status === "mastered"
      ? ""
      : actionButton({ label: t("已掌握"), variant: "subtle", attrs: "data-session-master" });
    const actionButtons = submitted
      ? actionButton({ label: nextLabel, variant: "primary", attrs: extra ? "data-session-return" : "data-session-next" })
      : `${revealControl}${actionButton({ label: t("标记答对"), variant: "subtle", className: "mn-correct-button", attrs: 'data-session-judge="true"' })}${actionButton({ label: t("标记答错"), variant: "subtle", className: "mn-wrong-button", attrs: 'data-session-judge="false"' })}${actionButton({ label: t("跳过本题"), variant: "subtle", attrs: "data-session-skip" })}${masteredControl}${subjective ? "" : actionButton({ label: t("提交答案"), variant: "primary", attrs: "data-session-submit" })}`;
    const sessionActions = `<div class="mn-session-actions has-hint"><div class="mn-session-hint">${submitted ? "" : choiceHint}${enterHint}${escHint}</div><div class="mn-session-action-group">${actionButtons}</div></div>`;

    const attemptId = submitted && !result ? this.reviewSession.attemptId : undefined;
    const annotation = annotationRow(question, this.state.knowledge, attemptId, submitted);
    const recordedId = this.reviewSession.attemptId;
    const attempts = attemptsForQuestion(this.state.attempts, question.qid);
    const recordedIndex = submitted && recordedId ? attempts.findIndex(attempt => attempt.attempt_id === recordedId) : -1;
    const previous = this.reviewSession.previousAnswer;
    const earlier = recordedIndex > 0 ? attempts[recordedIndex - 1] : undefined;
    const previousManual = earlier && previous?.startsWith("[")
      ? earlier.student_answer === previous && earlier.judge_mode === "manual_mark"
      : undefined;
    const cardHtml = renderAnswerCard({
      question,
      groupName: this.reviewGroup,
      value: answer,
      reveal: revealed,
      header: {
        kind: "review",
        source: paper ? t("{title}　卷内第 {order} 题", { title: paper.title, order: source.order }) : "",
        annotationHtml: annotation,
      },
      result: submitted ? {
        answer: submittedAnswer,
        correct: result,
        manual: recordedIndex < 0 ? undefined : attempts[recordedIndex].judge_mode === "manual_mark",
        previous,
        previousManual,
        schedule: card ? this.reviewScheduleLabel(card) : undefined,
        calendar: card?.status !== "mastered",
      } : undefined,
      actionsHtml: sessionActions,
    });
    this.bodyEl.innerHTML = `
      <div class="mn-review-session">
        <div class="mn-session-top">
          ${actionButton({ label: t("暂停"), variant: "subtle", attrs: "data-session-pause" })}
          ${extra ? "" : `<div class="mn-session-progress" role="progressbar" aria-label="${escapeHtml(t("复习进度"))}" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${current}"><i style="width:${progressPct}%"></i></div>`}
          <span class="mn-session-count">${extra ? t("临时加练") : t("第 {current} / {total} 题", { current, total })}</span>
          ${extra ? "" : actionButton({ label: t("结束复习"), variant: "subtle", attrs: "data-session-finish" })}
        </div>
        ${cardHtml}
      </div>
    `;
    this.bindAnnotations();
    this.bindOne("[data-session-finish]", "click", () => this.finishReviewSession());
    this.bindOne("[data-session-pause]", "click", () => this.pauseReviewSession("home", true));
    this.bindOne("[data-session-history]", "click", () => {
      this.openHistory(question.qid);
    });
    bindAnswerCard(this.bodyEl, (qid, value) => {
      if (!this.reviewSession || this.reviewSession.submitted) return;
      this.reviewSession.drafts[qid] = value;
      if (this.draftTimer !== null) window.clearTimeout(this.draftTimer);
      this.draftTimer = window.setTimeout(() => this.persistActiveSession(), 180);
    }, () => this.submitDraftReviewAnswer(question));
    this.bindOne("[data-session-submit]", "click", () => this.submitDraftReviewAnswer(question));
    this.bindOne("[data-session-reveal]", "click", () => {
      this.reviewRevealedQid = this.reviewRevealedQid === question.qid ? "" : question.qid;
      this.renderReviewSession();
      this.hydrateIcons();
    });
    this.bind("[data-session-judge]", "click", (element) => {
      const isCorrect = element.dataset.sessionJudge === "true";
      const submittedAnswer = this.reviewSession?.drafts[question.qid] || (isCorrect ? "[独立勾对]" : "[独立勾错]");
      void this.submitReviewAnswer(isCorrect, submittedAnswer, "manual_mark");
    });
    this.bindOne("[data-session-skip]", "click", () => this.skipReviewSessionItem());
    this.bindOne("[data-session-master]", "click", () => this.confirmManualMastery());
    this.bindOne("[data-session-next]", "click", () => this.advanceReviewSession());
    this.bindOne("[data-session-return]", "click", () => this.endExtraPractice());
    this.renderScanError();
  }

  private submitReviewAnswer(isCorrect: boolean, answer: string, judgeMode: "auto" | "manual_mark"): Promise<void> {
    const session = this.reviewSession;
    const item = this.currentReviewSessionItem();
    if (!session || !item || session.submitted) return Promise.resolve();
    const previousAnswer = this.card(item.qid)?.last_student_answer || "";
    return this.run(async () => {
      const attempt = await this.store.judge(item.qid, item.paperId, isCorrect, answer, judgeMode, this.reviewActionRevision);
      session.attemptId = attempt.attempt_id;
      session.submitted = true;
      session.result = isCorrect;
      session.submittedAnswer = answer;
      session.previousAnswer = previousAnswer;
      session.outcomes[item.qid] = isCorrect ? "correct" : "wrong";
      delete session.drafts[item.qid];
      this.persistActiveSession();
      if (this.store.lastSaveReceipt?.status === "saved") {
        new Notice(t("已保存：{message}", { message: this.store.lastSaveMessage }), 5000);
      }
    }).finally(() => this.scrollReviewActionsIntoView());
  }

  private advanceReviewSession(): void {
    if (!this.reviewSession || !this.reviewSession.submitted) return;
    this.moveToNextReviewItem();
  }

  /** 推进到下一题；已是最后一题则完成本轮并进入汇总。 */
  private moveToNextReviewItem(): void {
    const session = this.reviewSession;
    if (!session) return;
    if (session.index + 1 >= session.items.length) {
      this.finishReviewSession();
      return;
    }
    session.index += 1;
    session.submitted = false;
    delete session.attemptId;
    session.result = null;
    session.submittedAnswer = "";
    session.previousAnswer = "";
    this.persistActiveSession();
    this.render();
    this.scrollReviewToTop();
  }

  /** 跳过本题：不判分、不写业务流水，只记本轮 skipped 并推进；题目仍留在今日复习。 */
  private skipReviewSessionItem(): void {
    const session = this.reviewSession;
    const item = this.currentReviewSessionItem();
    if (!session || !item || session.submitted) return;
    if (this.extraPracticeReturn) {
      this.endExtraPractice(t("已跳过临时加练，未写入作答"));
      return;
    }
    session.outcomes[item.qid] = "skipped";
    delete session.drafts[item.qid];
    this.persistActiveSession();
    this.moveToNextReviewItem();
  }

  /** 手动标记已掌握：确认后只改卡片状态并同步随卷错题本，不写 attempts / daily_log / rounds。 */
  private confirmManualMastery(): void {
    const session = this.reviewSession;
    const item = this.currentReviewSessionItem();
    if (!session || !item || session.submitted) return;
    new ConfirmActionModal(
      this.app,
      t("标记为已掌握？"),
      t("这道题将移出待复习列表，保留作答记录。"),
      t("标记已掌握"),
      () => {
        return this.run(async () => {
          const currentSession = this.reviewSession;
          const currentItem = this.currentReviewSessionItem();
          if (!currentSession || !currentItem || currentSession.submitted) return;
          await this.store.markMastered(currentItem.qid, this.reviewActionRevision);
          currentSession.outcomes[currentItem.qid] = "mastered";
          delete currentSession.drafts[currentItem.qid];
          this.persistActiveSession();
          if (this.store.lastSaveReceipt?.status === "saved") {
            new Notice(t("已保存：{message}", { message: this.store.lastSaveMessage }), 5000);
          }
          if (currentSession.index + 1 >= currentSession.items.length) {
            await this.commitFinishedSession(currentSession);
          } else {
            currentSession.index += 1;
            currentSession.submitted = false;
            currentSession.result = null;
            currentSession.submittedAnswer = "";
            currentSession.previousAnswer = "";
            this.persistActiveSession();
          }
        }, "throw");
      },
    ).open();
  }

  private async finishReviewSession(nextTab: MainTab = "home", errorMode: "notice" | "throw" = "notice"): Promise<void> {
    const session = this.reviewSession;
    if (!session) {
      this.activeTab = nextTab;
      this.render();
      return;
    }
    try {
      await this.run(async () => {
      await this.commitFinishedSession(session, nextTab);
      }, errorMode);
    } finally {
      this.scrollReviewToTop();
    }
  }

  /** 结束本轮的唯一落点：先出汇总、再按现有 completeRound 记录；未处理任何题时不进空汇总。 */
  private async commitFinishedSession(session: ReviewSessionState, nextTab: MainTab = "home"): Promise<void> {
    const summary = sessionSummary(session);
    const wrongItems = wrongRetryItems(this.state, session);
    this.reviewSession = null;
    this.extraPracticeReturn = null;
    this.pausedSession = null;
    this.clearSessionStorage();
    if (summary.processed > 0) {
      this.reviewSummary = { summary, wrongItems, session };
      this.activeTab = "home";
    } else {
      this.reviewSummary = null;
      this.activeTab = nextTab;
    }
    await this.store.completeRound();
  }

  private renderReviewSummary(): void {
    if (!this.bodyEl || !this.reviewSummary) return;
    const { summary, wrongItems, session } = this.reviewSummary;
    const lines = [
      { label: t("答对"), value: summary.correct },
      { label: t("答错"), value: summary.wrong },
      { label: t("跳过"), value: summary.skipped },
      { label: t("已掌握"), value: summary.mastered },
    ].filter((cell) => cell.value > 0).map((cell) => `<div class="mn-receipt-line"><span>${cell.label}</span><span class="mn-num">${t("{count} 题", { count: cell.value })}</span></div>`).join("");
    const note = summary.remaining > 0
      ? `<p class="mn-receipt-note">${t("本轮还有 {count} 题未完成。", { count: summary.remaining })}</p>`
      : "";
    const retryAttrs = wrongItems.length > 0 ? "data-summary-retry" : "data-summary-retry disabled";
    const actions = `${actionButton({ label: t("返回今日复习"), variant: "subtle", attrs: "data-summary-home" })}${actionButton({ label: t("错题再练一遍（{count} 题）", { count: wrongItems.length }), variant: "primary", attrs: retryAttrs })}`;
    const missed = receiptTopics(this.state, session);
    const missedVisible = this.summaryTopicsExpanded ? missed : missed.slice(0, 3);
    const missedBlock = missed.length
      ? `<section class="mn-receipt-topics" aria-label="${escapeHtml(t("本轮错过的知识点"))}">
          <h3 class="mn-receipt-topics-title">${t("本轮错过的知识点")}</h3>
          <ul class="mn-receipt-topic-list">${missedVisible.map((item) => `<li>${actionButton({
            label: escapeHtml(item.tag),
            size: "sm",
            attrs: `data-summary-topic="${escapeHtml(item.tag)}" aria-label="${escapeHtml(t("学习{tag}，本轮答错 {count} 题", { tag: item.tag, count: item.wrongCount }))}"`,
          })}<small>${t("{count} 题", { count: item.wrongCount })}</small></li>`).join("")}</ul>
          ${missed.length > 3 ? actionButton({
            label: this.summaryTopicsExpanded ? t("收起") : t("展开其余 {count} 项", { count: missed.length - 3 }),
            size: "sm",
            attrs: "data-summary-topics-more aria-expanded=" + this.summaryTopicsExpanded,
          }) : ""}
        </section>`
      : "";
    this.bodyEl.innerHTML = `
      <div class="mn-review-summary">
        <div class="mn-receipt-wrap">
          <section class="mn-receipt" aria-label="${escapeHtml(t("本轮成绩"))}">
            <h2 class="mn-receipt-title">${t("本轮复习")}</h2>
            <div class="mn-receipt-lines">${lines}</div>
            <div class="mn-receipt-total"><span>${t("本轮共练")}</span><span class="mn-num">${t("{count} 题", { count: summary.processed })}</span></div>
          </section>
          ${note}
          <div class="mn-receipt-actions">${actions}</div>
          ${missedBlock}
        </div>
      </div>
    `;
    this.bindOne("[data-summary-retry]", "click", () => this.startReviewSubset(wrongItems));
    this.bindOne("[data-summary-home]", "click", () => {
      this.reviewSummary = null;
      this.activeTab = "home";
      this.render();
    });
    this.bind("[data-summary-topic]", "click", (button) => {
      const tag = button.dataset.summaryTopic || "";
      const anchorQuestion = missed.find((item) => item.tag === tag)?.question;
      this.openLearning({
        source: "receipt",
        tag,
        session,
        question: anchorQuestion,
        exclude: processedQids(session),
      });
    });
    this.bindOne("[data-summary-topics-more]", "click", () => {
      this.summaryTopicsExpanded = !this.summaryTopicsExpanded;
      this.renderReviewSummary();
      this.hydrateIcons();
    });
    this.renderScanError();
  }

  /** 今日复习：操作行开始复习 + 下划线状态页签 + 筛选弹层（知识点树与题干搜索）+ 待复习列表。 */
  private renderHome(): void {
    if (!this.bodyEl) return;
    const index = queueIndex(this.state);
    const counts = queueCounts(this.state, index);
    const rawTabs: Array<{ key: QueueFilter; label: MessageKey; count: number }> = [
      { key: "review", label: "待复习", count: counts.review },
      { key: "scheduled", label: "巩固中", count: counts.scheduled },
      { key: "leech", label: "多次答错", count: counts.leech },
      { key: "mastered", label: "已掌握", count: counts.mastered },
      { key: "archived", label: "已归档", count: counts.archived },
    ];
    const statusTabs = rawTabs.map(tab => ({ ...tab, label: t(tab.label) }));
    const activeTab = statusTabs.find(tab => tab.key === this.bankStatus) || statusTabs[0];
    const queueQuestions = index.rows.map(row => row.question);
    const sortLocale = getLocale() === "en" ? "en" : getLocale() === "ko" ? "ko" : "zh-CN";
    const tagList = [...new Set(queueQuestions.flatMap(question => topics(question.tags)))].sort((a, b) => a.localeCompare(b, sortLocale));
    const hasUnclassified = queueQuestions.some(question => !topics(question.tags).length);
    if (this.bankTag !== "all" && this.bankTag !== UNCLASSIFIED && !tagList.includes(this.bankTag)) this.bankTag = "all";
    if (this.bankTag === UNCLASSIFIED && !hasUnclassified) this.bankTag = "all";
    const pendingCount = openPendingReviews(this.state).length;
    const paused = this.pausedSession;
    const pausedSummary = paused ? sessionSummary(paused) : null;
    const resumeCard = paused && pausedSummary
      ? collapsibleCard({
          id: "home-resume",
          title: t("继续上次复习"),
          collapsed: this.collapsedCards.has("home-resume"),
          className: "mn-resume-card",
          body: `<div class="mn-resume-body"><p class="mn-resume-copy">${t("答对 {correct} 题，答错 {wrong} 题，跳过 {skipped} 题", { correct: pausedSummary.correct, wrong: pausedSummary.wrong, skipped: pausedSummary.skipped })}</p><div class="mn-resume-actions">${actionButton({ label: t("继续复习（第 {current} / {total} 题）", { current: paused.index + 1, total: paused.items.length }), variant: "primary", attrs: "data-home-resume" })}${actionButton({ label: t("放弃本轮"), variant: "subtle", attrs: "data-home-discard" })}</div></div>`,
        })
      : "";
    const initialTags = (this.bankTag !== "all" ? 1 : 0) + (this.bankQuery.trim() ? 1 : 0);

    this.bodyEl.innerHTML = `
      <div class="mn-home">
        ${pendingCount ? actionButton({ label: t("待评 {count} 题", { count: pendingCount }), variant: "subtle", className: "mn-pending-entry", attrs: "data-home-pending" }) : ""}
        ${resumeCard}
        <div class="mn-filter-bar">
          <div class="mn-text-seg" role="group" aria-label="${escapeHtml(t("按状态筛选"))}">
            ${statusTabs.map(tab => `<button class="mn-text-seg-btn${tab.key === this.bankStatus ? " is-active" : ""}" type="button" aria-pressed="${tab.key === this.bankStatus}" data-bank-tab="${tab.key}">${tab.label}<span class="mn-text-seg-count">${tab.count}</span></button>`).join("")}
          </div>
          ${filterPopover({
            id: "mn-home-filter",
            placeholder: t("输入搜知识点…"),
            searchLabel: t("搜索知识点"),
            queryLabel: t("搜题目"),
            queryPlaceholder: t("搜题干、选项、答案、解析、错因、卷子名…"),
            queryAriaLabel: t("搜索题目"),
            queryValue: this.bankQuery,
            count: initialTags,
          })}
        </div>
        <div class="mn-applied-tags" data-home-applied></div>
        ${collapsibleCard({
          id: "home-bank",
          title: `${activeTab.label}<span class="mn-home-count" data-home-count></span>`,
          collapsed: this.collapsedCards.has("home-bank"),
          className: "mn-bank-list-card",
          body: `<div class="mn-bank-list mn-task-list"></div>`,
        })}
      </div>
    `;
    this.bindOne("[data-home-pending]", "click", () => this.openPendingReviewModal());
    this.bindOne("[data-home-resume]", "click", () => this.resumeReviewSession());
    this.bindOne("[data-home-discard]", "click", () => this.confirmDiscardPausedSession());
    this.bind("[data-bank-tab]", "click", (element) => {
      this.bankStatus = (element.dataset.bankTab || "review") as QueueFilter;
      this.homePager.page = 0;
      this.renderHome();
    });

    const anchor = this.bodyEl.querySelector<HTMLElement>('[data-filter-anchor="mn-home-filter"]');
    const pop = anchor?.querySelector<HTMLElement>("[data-filter-pop]");
    const toggle = anchor?.querySelector<HTMLButtonElement>("[data-filter-toggle]");
    const popSearch = anchor?.querySelector<HTMLInputElement>("[data-filter-search]");
    const popList = anchor?.querySelector<HTMLElement>("[data-filter-list]");
    const queryInput = anchor?.querySelector<HTMLInputElement>("[data-query]");
    const appliedEl = this.bodyEl.querySelector<HTMLElement>("[data-home-applied]");
    const list = this.bodyEl.querySelector<HTMLElement>(".mn-bank-list");
    const headCount = this.bodyEl.querySelector<HTMLElement>("[data-home-count]");
    if (!anchor || !pop || !toggle || !popSearch || !popList || !queryInput || !appliedEl || !list) return;

    const pointMatches = (question: Question) => this.bankTag === "all"
      || (this.bankTag === UNCLASSIFIED ? !topics(question.tags).length : question.tags.some(tag => belongsTo(tag, this.bankTag)));
    const currentTags = () => {
      const tags: Array<{ kind: string; label: string }> = [];
      if (this.bankTag !== "all") tags.push({ kind: "point", label: this.bankTag === UNCLASSIFIED ? t("未分类") : this.bankTag.split("/").join(" / ") });
      if (this.bankQuery.trim()) tags.push({ kind: "search", label: t("搜：{query}", { query: this.bankQuery.trim() }) });
      return tags;
    };
    const renderApplied = () => {
      const tags = currentTags();
      const countEl = toggle.querySelector<HTMLElement>("[data-filter-count]");
      if (countEl) countEl.textContent = tags.length ? ` ${tags.length}` : "";
      toggle.classList.toggle("has-count", tags.length > 0);
      appliedEl.innerHTML = appliedFilterTags(tags, "data-home-clear");
      this.hydrateIcons(appliedEl);
    };
    const baseRows = () => filterQueueRows(this.state, this.bankStatus, "all", this.bankQuery, index);
    const drawPointList = () => {
      const keyword = this.bankPopQuery.trim().toLowerCase();
      const rows = baseRows();
      const nodes = [...tagList, ...(hasUnclassified ? [UNCLASSIFIED] : [])];
      const visible = nodes.filter(node => !keyword || node.toLowerCase().includes(keyword)
        || (node === UNCLASSIFIED && t("未分类").toLowerCase().includes(keyword))
        || nodes.some(other => other !== node && belongsTo(other, node) && other.toLowerCase().includes(keyword)));
      const allTopicsLabel = t("全部知识点");
      let html = "";
      if (!keyword || allTopicsLabel.toLowerCase().includes(keyword)) {
        const on = this.bankTag === "all";
        html += `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-home-point="" aria-pressed="${on}"><span class="mn-pop-name">${escapeHtml(allTopicsLabel)}</span><span class="mn-pop-count">${rows.length}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
      }
      html += visible.map(node => {
        const on = this.bankTag === node;
        const depth = node === UNCLASSIFIED ? 1 : node.split("/").length;
        const leaf = node === UNCLASSIFIED ? t("未分类") : node.split("/").pop() || node;
        const fullPath = node === UNCLASSIFIED ? t("未分类") : node.split("/").join(" / ");
        const count = rows.filter(({ question }) => node === UNCLASSIFIED ? !topics(question.tags).length : question.tags.some(tag => belongsTo(tag, node))).length;
        return `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-home-point="${escapeHtml(node)}" aria-pressed="${on}" style="padding-left:${10 + (depth - 1) * 18}px" title="${escapeHtml(t("完整路径：{path}", { path: fullPath }))}"><span class="mn-pop-name">${escapeHtml(leaf)}</span><span class="mn-pop-count">${count}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
      }).join("");
      popList.innerHTML = html || `<div class="mn-pop-empty">${t("没有这个知识点")}</div>`;
      this.hydrateIcons(popList);
    };
    const setPopOpen = (open: boolean) => {
      pop.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (!open) return;
      popSearch.value = this.bankPopQuery;
      drawPointList();
      window.setTimeout(() => popSearch.focus(), 30);
    };
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      setPopOpen(pop.hidden);
    });
    popSearch.addEventListener("input", event => {
      if (!(event as InputEvent).isComposing) {
        this.bankPopQuery = popSearch.value;
        drawPointList();
      }
    });
    popSearch.addEventListener("compositionend", () => {
      this.bankPopQuery = popSearch.value;
      drawPointList();
    });
    popList.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("[data-home-point]");
      if (!button) return;
      this.bankTag = button.dataset.homePoint || "all";
      this.homePager.page = 0;
      setPopOpen(false);
      this.renderHome();
    });
    appliedEl.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("[data-home-clear]");
      if (!button) return;
      if (button.dataset.homeClear === "point") this.bankTag = "all";
      else this.bankQuery = "";
      this.homePager.page = 0;
      this.renderHome();
    });
    queryInput.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        setPopOpen(false);
      }
    });

    const updateList = () => {
      this.bankQuery = queryInput.value;
      const rows = baseRows().filter(({ question }) => pointMatches(question));
      this.homeQueueItems = this.bankStatus === "mastered" || this.bankStatus === "archived" ? [] : itemsForRows(this.state, rows, index);
      this.syncNavReviewButton(this.homeQueueItems);
      if (headCount) headCount.textContent = t("{count} 题", { count: rows.length });
      renderApplied();
      const narrowed = Boolean(this.bankQuery.trim()) || this.bankTag !== "all";
      const listEmpty = narrowed
        ? emptyState(t("没有匹配的错题"), "", actionButton({ label: t("清空筛选"), variant: "subtle", size: "sm", attrs: "data-home-search-clear" }))
        : `<div class="mn-side-empty mn-padded">${this.bankStatus === "mastered" ? t("还没有已掌握的题。") : this.bankStatus === "archived" ? t("还没有已归档的题。") : t("没有符合条件的题目。")}</div>`;
      const slice = paginate(rows, this.homePager);
      list.innerHTML = rows.length ? slice.items.map(({ card, question }) => {
        const links = index.links.get(card.qid) || [];
        const link = links[0];
        const paper = index.papers.get(link?.paper_id);
        const source = [...topics(question.tags), paper?.title || t("暂无关联卷子")].join(listSep());
        return taskRow({
          className: "mn-bank-row",
          leading: `<span class="mn-task-index">${question.question_no}</span>`,
          title: `<button class="mn-question-link" type="button" data-question-detail="${card.qid}" data-question-link-count="${links.length}">${escapeHtml(questionDisplayTitle(question.stem))}</button>`,
          actions: `${iconButton({ icon: "history", label: t("作答记录"), size: "sm", attrs: `data-history="${card.qid}"` })}${iconButton({ icon: "notebook-pen", label: t("去错题本"), size: "sm", attrs: `data-go-notebook="${link?.paper_id || ""}|${card.qid}"` })}${iconButton({ icon: card.status === "archived" ? "archive-restore" : "archive", label: card.status === "archived" ? t("恢复复习卡") : t("归档复习卡"), size: "sm", attrs: card.status === "archived" ? `data-card-restore="${card.qid}"` : `data-card-archive="${card.qid}"` })}`,
          meta: escapeHtml(source),
        });
      }).join("") + pagerHtml("data-home-page", slice) : listEmpty;
      this.bind("[data-home-page]", "click", (_element, event) => {
        if (!applyPagerClick(event, "data-home-page", this.homePager)) return;
        updateList();
      });
      this.bind("[data-home-search-clear]", "click", () => {
        this.bankTag = "all";
        this.bankQuery = "";
        this.homePager.page = 0;
        this.renderHome();
      });
      this.bind("[data-question-detail]", "click", (element) => {
        this.openQuestionDetail(element.dataset.questionDetail || "");
      });
      this.bind("[data-go-notebook]", "click", (element) => {
        const [paperId, qid] = (element.dataset.goNotebook || "").split("|");
        if (paperId) this.jumpToNotebook(paperId, qid);
      });
      this.bind("[data-history]", "click", (element) => {
        const qid = element.dataset.history || "";
        this.openHistory(qid);
      });
      this.bind("[data-card-archive]", "click", (element) => {
        void this.setCardArchived(element.dataset.cardArchive || "", true);
      });
      this.bind("[data-card-restore]", "click", (element) => {
        void this.setCardArchived(element.dataset.cardRestore || "", false);
      });
      this.hydrateIcons(list);
    };
    queryInput.addEventListener("input", event => {
      if ((event as InputEvent).isComposing) return;
      this.homePager.page = 0;
      updateList();
    });
    queryInput.addEventListener("compositionend", () => {
      this.homePager.page = 0;
      updateList();
    });
    updateList();
    this.hydrateIcons(this.bodyEl.querySelector<HTMLElement>(".mn-home-head"));
    this.hydrateIcons(anchor);
    this.hydrateIcons(this.bodyEl.querySelector<HTMLElement>(".mn-bank-list-card .mn-card-head"));
    this.hydrateIcons(this.bodyEl.querySelector<HTMLElement>(".mn-resume-card"));
    this.renderScanError();
  }

  private jumpFromCard(paperId: string, questionId: string, closeLearning?: () => void): void {
    const session = this.reviewSession;
    const proceed = () => {
      if (session !== this.reviewSession) return;
      if (this.reviewSession) {
        this.pauseReviewSession("notebook", true);
        if (this.reviewSession) return;
        new Notice(t("复习已暂停，进度已保留。可到「今日复习」继续。"), 5000);
      }
      closeLearning?.();
      this.jumpToNotebook(paperId, questionId);
    };
    if (this.extraPracticeReturn && session && !session.submitted && Object.values(session.drafts).some(value => value.trim())) {
      new ConfirmActionModal(this.app, t("放弃临时加练草稿？"),
        t("离开会清除本题未提交的作答，原复习进度会保留。"), t("放弃草稿并离开"), proceed, true).open();
      return;
    }
    proceed();
  }

  private openHistory(qid: string): void {
    new QuestionHistoryModal(this.app, this.state, qid,
      (paperId, questionId) => this.jumpFromCard(paperId, questionId),
      attemptId => this.editTopics(qid, attemptId)).open();
  }

  private openPendingReviewModal(): void {
    new PendingReviewModal(
      this.app,
      () => this.state,
      (attemptId, isCorrect, seenVersion) => this.run(async () => { await this.store.gradePending(attemptId, isCorrect, seenVersion); }, "throw"),
      qid => this.openHistory(qid),
    ).open();
  }

  private async setCardArchived(qid: string, archived: boolean): Promise<void> {
    if (!qid) return;
    const revision = this.store.stateRevision;
    await this.run(async () => {
      await this.store.setCardArchived(qid, archived, revision);
      const statusText = archived ? t("已归档，可在「已归档」恢复") : t("已恢复复习卡");
      const message = this.store.lastSaveReceipt?.status === "saved"
        ? t("{status}；已保存：{message}", { status: statusText, message: this.store.lastSaveMessage })
        : statusText;
      new Notice(message, 6000);
    });
  }

  private knowledgeSaver() {
    const folder = this.store.dataFolder;
    return async (change: KnowledgeChange) => {
      if (folder !== this.store.dataFolder || !this.rootEl) throw new Error(t("当前题库已切换，请重新打开"));
      await this.store.updateKnowledge(change);
      this.render();
      void this.refreshDataFingerprint();
    };
  }

  private editTopics(qid: string, attemptId?: string): void {
    const question = this.question(qid);
    if (question) new TopicEditor(this.app, this.state, question, this.knowledgeSaver(), attemptId).open();
  }

  private bindAnnotations(): void {
    this.bind("[data-edit-topic]", "click", button => this.editTopics(button.dataset.editTopic, button.dataset.attempt));
    // 学习入口只在已提交的反馈区渲染；打开学习卡不改变底层题目、提交态与队列。
    this.bind("[data-learn-topic]", "click", (button, event) => {
      event.stopPropagation();
      if (!this.reviewSession?.submitted) return;
      const item = this.currentReviewSessionItem();
      const question = item ? this.question(item.qid) : undefined;
      if (!question) return;
      const attemptId = this.reviewSession.attemptId;
      const attempt = attemptId ? this.state.attempts.find((entry) => entry.attempt_id === attemptId) ?? null : null;
      const session = this.reviewSession;
      // 对照题排除本轮尚未完成的题和已跳过的题；本轮已答过的题仍可作为对照。
      const pending = pendingReviewQuestions(this.extraPracticeReturn ?? session);
      this.openLearning({
        source: "review",
        tag: button.dataset.learnTopic || "",
        question,
        attempt,
        exclude: pending,
      });
    });
  }

  /** 题目详情统一入口：既可从详情返回原卷，也可直接练这一题。 */
  private openQuestionDetail(qid: string, paperId?: string, closeLearning?: () => void): void {
    if (!qid) return;
    new QuestionDetailModal(this.app, this.state, {
      questionId: qid,
      onEdit: id => this.editTopics(id),
      onLearn: (tag) => {
        const question = this.question(qid);
        const attempts = attemptsForQuestion(this.state.attempts, qid);
        const attempt = attempts[attempts.length - 1] ?? null;
        if (question) this.openLearning({ source: "detail", tag, question, attempt });
      },
      onOpenPaper: (paperId, questionId) => this.jumpFromCard(paperId, questionId, closeLearning),
      onOpenOriginal: (paperId, questionId) => {
        closeLearning?.();
        openOriginalQuestion(this.app, this.state, paperId, questionId, message => this.confirmOriginal(message))
          .catch(error => new Notice(error instanceof Error ? error.message : String(error), 7000));
      },
      onStartPractice: (questionId) => {
        const item = reviewItemForQuestion(this.state, questionId, paperId);
        if (item) {
          closeLearning?.();
          this.startReviewSubset([item]);
        }
      },
      onToggleArchive: (questionId, archived) => {
        void this.setCardArchived(questionId, archived);
      },
    }).open();
  }

  /** 知识点学习卡统一入口：四个来处只提供上下文，内容与动作都在共享弹窗里。 */
  private openLearning(entry: Omit<LearningEntry, "state" | "readTopicNote" | "createNote" | "adoptNote" | "appendTopicGuide" | "resolveTopicNote" | "onPractice" | "onDetail" | "isStale">): void {
    const folder = this.store.dataFolder;
    const revision = this.store.stateRevision;
    const session = this.reviewSession;
    const snapshot = this.state;
    const extraPractice = entry.source === "review" && Boolean(this.extraPracticeReturn);
    const learning = new KnowledgeLearningModal(this.app, {
      ...entry,
      state: snapshot,
      readTopicNote: path => this.store.readTopicNote(path),
      createNote: (path, content) => this.store.createTopicNote(path, content),
      adoptNote: (path, filePath, snapshot) => this.store.adoptTopicNote(path, filePath, snapshot),
      appendTopicGuide: (snapshot, guide, date) => this.store.appendTopicGuide(snapshot, guide, date),
      resolveTopicNote: snapshot => this.store.resolveTopicNote(snapshot),
      isStale: () => folder !== this.store.dataFolder || revision !== this.store.stateRevision,
      onPractice: extraPractice ? undefined : (item) => {
        if (session && session !== this.reviewSession) return;
        if (entry.source === "review") this.startExtraPractice(item);
        else this.startReviewSubset([item]);
      },
      onDetail: (qid) => this.openQuestionDetail(qid, undefined, () => learning.close()),
    });
    learning.open();
  }

  private mountLearning(tag: string, host: HTMLElement, returnToManager: () => void, closeManager: () => void): KnowledgeLearningView {
    const folder = this.store.dataFolder;
    const revision = this.store.stateRevision;
    const snapshot = this.state;
    const view = new KnowledgeLearningView(this.app, {
      source: "topic",
      tag,
      state: snapshot,
      readTopicNote: path => this.store.readTopicNote(path),
      createNote: (path, content) => this.store.createTopicNote(path, content),
      adoptNote: (path, filePath, snapshot) => this.store.adoptTopicNote(path, filePath, snapshot),
      appendTopicGuide: (snapshot, guide, date) => this.store.appendTopicGuide(snapshot, guide, date),
      resolveTopicNote: snapshot => this.store.resolveTopicNote(snapshot),
      isStale: () => folder !== this.store.dataFolder || revision !== this.store.stateRevision,
      onPractice: (item) => {
        closeManager();
        this.startReviewSubset([item]);
      },
      onDetail: (qid) => this.openQuestionDetail(qid, undefined, closeManager),
      onReturn: returnToManager,
    }, { onClose: returnToManager, onDetail: (qid) => this.openQuestionDetail(qid, undefined, closeManager), closeLabel: t("返回知识点管理"), returnLabel: t("返回知识点管理") });
    view.mount(host);
    return view;
  }

  private setImportStep(step: 1 | 2 | 3): void {
    const parsed = parseBatchInput(this.importText);
    if (step > 1 && (!parsed.items.length || Boolean(parsed.error))) return;
    if (step === 3 && parsed.items.some((item) => !item.answer.trim())) return;
    if (step === 3 && planImport(this.state.questions, applyTypeChoices(parsed.items, this.importTypeChoices)).unresolved) return;
    this.importStep = step;
    this.renderImport();
  }

  private async loadMarkdownFile(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      this.replaceImportDraft(content, file.basename, "text", file.path);
      const parsed = parseBatchInput(content);
      if (!parsed.items.length) new Notice(t("未在 {path} 中找到题目，请检查标题格式（如 ## Q1）", { path: file.path }), 6000);
    } catch (error) {
      new Notice(t("读取 Markdown 失败：{message}", { message: error instanceof Error ? error.message : String(error) }), 7000);
    }
  }

  private async loadCurrentMarkdown(): Promise<void> {
    const activeFile = this.app.workspace.getActiveFile();
    const sourceFile = this.importSourcePath
      ? this.app.vault.getAbstractFileByPath(this.importSourcePath)
      : null;
    const file = activeFile?.extension === "md"
      ? activeFile
      : sourceFile instanceof TFile
        ? sourceFile
        : activeFile;
    if (!file || file.extension !== "md") {
      new Notice(t("请先在库里选中要导入的 Markdown 卷子，再点击读取选中的文件"), 6000);
      return;
    }
    await this.loadMarkdownFile(file);
  }

  private async createPaperDraftFromTemplate(): Promise<void> {
    await this.run(async () => {
      const title = this.importTitle.trim() || t("新建卷-{date}", { date: todayString() });
      const file = await this.store.createPaperDraft(title);
      this.importTitle = file.basename;
      this.importText = "";
      this.importSourcePath = file.path;
      this.importSourceText = undefined;
      this.importDirty = false;
      this.importStep = 1;
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(file);
      new Notice(t("已按原卷模板创建 {path}。填写题目后回到错题本，点击“读取选中的文件”继续导入。", { path: file.path }), 7000);
    });
  }

  private async run(operation: () => Promise<void>, errorMode: "notice" | "throw" = "notice"): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.rootEl?.classList.add("mn-is-busy");
    this.rootEl?.setAttribute("aria-busy", "true");
    try {
      await operation();
    } catch (error) {
      if (errorMode === "throw") throw error;
      new Notice(error instanceof Error ? error.message : String(error), 7000);
    } finally {
      this.busy = false;
      this.rootEl?.setAttribute("aria-busy", "false");
      this.render();
      void this.refreshDataFingerprint();
    }
  }

  private bind(selector: string, event: string, handler: (element: HTMLElement, event: Event) => void): void {
    this.bodyEl?.querySelectorAll<HTMLElement>(selector).forEach((element) => {
      element.addEventListener(event, (domEvent) => handler(element, domEvent));
    });
  }

  private bindOne(selector: string, event: string, handler: (element: HTMLElement, event: Event) => void): void {
    const element = this.bodyEl?.querySelector<HTMLElement>(selector);
    element?.addEventListener(event, (domEvent) => handler(element, domEvent));
  }

  private question(qid: string): Question | undefined {
    return this.state.questions.find((question) => question.qid === qid);
  }

  private card(qid: string): Card | undefined {
    return this.state.cards.find((card) => card.qid === qid);
  }

  private linksForPaper(paperId: string): PaperLink[] {
    return this.state.paper_links
      .filter((link) => link.paper_id === paperId)
      .sort((left, right) => left.order - right.order);
  }

  private currentPaper(): Paper | undefined {
    if (!this.selectedPaperId || this.selectedPaperId === "all") return undefined;
    return this.state.papers.find((paper) => paper.id === this.selectedPaperId);
  }

  private async openMarkdown(path: string, heading = ""): Promise<void> {
    try {
      if (!(this.app.vault.getAbstractFileByPath(path) instanceof TFile)) {
        new Notice(t("找不到笔记，请核对路径或等待同步后刷新：{path}", { path }));
        return;
      }
      await this.app.workspace.openLinkText(`${withoutMd(path)}${heading ? `#${heading}` : ""}`, "", false);
    } catch (error) {
      new Notice(t("打开笔记失败：{message}", { message: error instanceof Error ? error.message : String(error) }));
    }
  }

  private confirmOriginal(message: string): Promise<boolean> {
    return new Promise(resolve => {
      const modal = new ConfirmActionModal(this.app, t("核对原卷"), message, t("确认并打开"), () => resolve(true));
      // 模态会先等待确认回调再关闭，这里的关闭兜底只在用户取消时生效。
      const originalClose = modal.onClose.bind(modal);
      modal.onClose = () => { originalClose(); resolve(false); };
      modal.open();
    });
  }

  private jumpToNotebook(paperId: string, qid = ""): void {
    const library = this.library;
    const jump = () => {
      if (this.rootEl && this.library === library) this.showPaper(paperId, qid);
    };
    if (this.practice?.answering) this.practice.confirmLeave(jump);
    else library.beforeLeave(this.app, jump);
  }

  private showPaper(paperId: string, qid: string): void {
    if (paperId && !this.state.papers.some(item => item.id === paperId)) {
      new Notice(t("原卷登记已失效，请核对来源"));
      return;
    }
    if (qid && (!this.question(qid) || !this.state.paper_links.some(link => link.paper_id === paperId && link.qid === qid))) {
      new Notice(t("原题关联已失效，请重新核对"));
      return;
    }
    this.selectedPaperId = paperId;
    this.practice?.visitPaper();
    this.collapsedCards.delete("lib-list");
    this.library.scopeId = paperId;
    this.library.view = "list";
    this.vaultPaperId = paperId || this.vaultPaperId;
    this.library.open(qid, this.state, paperId);
    this.activeTab = "notebook";
    this.render();
  }

  private importPreviewHtml(rows: ReturnType<typeof planImport>["rows"], source: ParsedQuestion[]): string {
    return `
      <div class="mn-stack">
      ${dataTable({
        columns: [
          { key: "order", label: TABLE_LABELS.order, width: "44px", mono: true, align: "right" },
          { key: "type", label: TABLE_LABELS.type, width: "84px" },
          { key: "stem", label: TABLE_LABELS.stem, cellClass: "mn-stem-cell", titleKey: "stemTitle" },
          { key: "topics", label: TABLE_LABELS.topics, width: "142px" },
          { key: "answer", label: TABLE_LABELS.answer, width: "96px", mono: true },
          { key: "responded", label: TABLE_LABELS.responded, width: "96px", mono: true, cellClass: "mn-accent-text" },
          { key: "result", label: TABLE_LABELS.result, width: "92px" },
          { key: "pool", label: TABLE_LABELS.pool, width: "104px" },
        ],
        rows: rows.map((row, index) => {
          const { item, existing, result, skipped, pending, labels, unresolved } = row;
          return {
            order: String(item.order),
            type: unresolved
              ? `<span class="mn-pill">—</span>`
              : `<span class="mn-pill">${typeLabel(existing?.type ?? item.type)}</span>`,
            stem: escapeHtml(item.stem),
            stemTitle: escapeHtml(item.stem),
            topics: skipped ? "—" : escapeHtml(topics(existing?.tags ?? labels).join(enumSep()) || t("未分类")),
            answer: escapeHtml(existing?.answer || item.answer || "—"),
            responded: escapeHtml(item.student_answer || "—"),
            result: unresolved ? `<span class="mn-pill">${t("待选题型")}</span>` : skipped ? "—" : pending ? `<span class="mn-pill">${t("待评")}</span>` : !result ? `<span class="mn-pill">${t("未作答")}</span>` : resultStatus(result.ok),
            pool: skipped ? t("重复，跳过") : existing ? `<span class="mn-pill" title="${escapeHtml(t("沿用题库中的答案和复习记录"))}">${t("使用已有题目")}</span>` : `<span class="mn-pill">${t("新增")}</span>`,
          };
        }),
        empty: t("暂无可导入的题目"),
      })}
      ${this.importTypeChooserHtml(rows, source)}
      </div>
    `;
  }

  private importTypeChooserHtml(rows: ReturnType<typeof planImport>["rows"], source: ParsedQuestion[]): string {
    const parts = rows.map((row, index) => {
      const { item, existing, skipped } = row;
      if (!(source[index]?.type_unresolved && !existing && !skipped)) return "";
      const choice = this.importTypeChoices.get(row.qkey);
      const buttons = (["fill_blank", "spelling", "subjective"] as QuestionType[])
        .map(
          (value) =>
            actionButton({
              label: typeLabel(value),
              size: "sm",
              variant: choice === value ? "primary" : "subtle",
              attrs: `data-import-type="${index}" data-type-value="${value}" aria-pressed="${choice === value}"`,
            }),
        )
        .join("");
      return `<div class="mn-button-row"><span>${t("第 {order} 题", { order: item.order })} ${escapeHtml(item.stem)}</span>${buttons}</div>`;
    });
    if (!parts.some(Boolean)) return "";
    return `<div class="mn-stack">${parts.join("")}</div>`;
  }

  private renderImport(): void {
    if (!this.bodyEl) return;
    const source = parseBatchInput(this.importText);
    const parsed = { ...source, items: applyTypeChoices(source.items, this.importTypeChoices) };
    const plan = planImport(this.state.questions, parsed.items, this.pendingDeletions);
    const classified = plan.accepted.filter(row => topics(row.existing?.tags ?? row.labels).length).length;
    const missing = plan.accepted.length - classified;
    const coverage = missing ? `<p class="mn-topic-hint">${t("{count} 题未分类，可在题库补充知识点。", { count: missing })}</p>` : "";
    const warnings = [...parsed.warnings, ...plan.warnings];
    const warningHtml = warnings.length ? '<div class="mn-import-notice">' + escapeHtml(warnings.join(semiSep())) + "</div>" : "";
    const missingAnswerCount = parsed.items.filter((item) => !item.answer.trim()).length;
    const hasValidItems = parsed.items.length > 0 && !parsed.error;
    const importStatus = (result: ReturnType<typeof parseBatchInput>) => {
      if (result.error) return `<div class="mn-inline-error">${escapeHtml(result.error)}</div>`;
      const count = result.items.length ? `<strong>${t("已识别 {count} 题", { count: result.items.length })}</strong>` : "";
      const issues = result.warnings.length ? `<em>${escapeHtml(result.warnings.join(semiSep()))}</em>` : "";
      const format = result.format === "MARKDOWN" && count ? "<span>Markdown</span>" : "";
      return format + count + issues;
    };
    const stepLabels = [t("准备内容"), t("核对题目"), t("确认导入")];
    const stepper = stepLabels.map((label, index) => {
      const step = index + 1;
      const state = step === this.importStep ? "is-current" : step < this.importStep ? "is-complete" : "";
      const disabled = (step > 1 && !hasValidItems) || (step === 3 && (missingAnswerCount > 0 || plan.unresolved > 0));
      return `<button class="mn-import-step ${state}" type="button" data-import-step="${step}" ${disabled ? "disabled" : ""}><span>${step}</span><strong>${label}</strong></button>`;
    }).join('<span class="mn-import-step-divider" aria-hidden="true"></span>');
    const isJsonFormat = this.importFormat === "json";
    const formatHint = isJsonFormat
      ? t("题目字段 stem、type、options、answer、student_answer、explain、tags")
      : t("题干 | 选项（; 分隔） | 标准答案 | 学生作答 | 解析 | 标签");
    const inputPlaceholder = isJsonFormat
      ? t('粘贴 JSON 数组，例如 [{ "stem": "…", "options": ["A. …"], "answer": "…" }]')
      : t("每行粘贴一道题");
    const prepareContent = `
      <div class="mn-import-editor-bar">
        <div class="mn-import-editor-left">
          <div class="mn-format-switch" role="group" aria-label="${escapeHtml(t("输入格式"))}">
            <button class="mn-format-option${isJsonFormat ? "" : " is-active"}" type="button" aria-pressed="${isJsonFormat ? "false" : "true"}" data-import-format="text">${t("纯文本")}</button>
            <button class="mn-format-option${isJsonFormat ? " is-active" : ""}" type="button" aria-pressed="${isJsonFormat ? "true" : "false"}" data-import-format="json">JSON</button>
          </div>
          <label class="mn-import-format-hint" for="mn-import-raw">${escapeHtml(formatHint)}</label>
        </div>
        <div class="mn-button-row">
          ${actionButton({ label: t("复制分类提示词"), size: "sm", attrs: `id="mn-copy-prompt" title="${escapeHtml(t("包含格式要求和已有知识点目录"))}"` })}
          ${actionButton({ label: t("填入示例"), variant: "subtle", size: "sm", attrs: 'id="mn-sample-fill"' })}
          ${actionButton({ label: t("清空内容"), variant: "subtle", size: "sm", attrs: 'id="mn-import-clear"' })}
        </div>
      </div>
      <textarea id="mn-import-raw" class="mn-import-input" rows="8" spellcheck="false" placeholder="${escapeHtml(inputPlaceholder)}">${escapeHtml(this.importText)}</textarea>
      <div id="mn-import-live-status" class="mn-import-live-status" role="status">${importStatus(parsed)}</div>
      <div class="mn-import-actions">${actionButton({ label: t("核对题目"), variant: "primary", attrs: `id="mn-import-check"${!hasValidItems ? " disabled" : ""}` })}</div>
    `;
    const previewContent = `
      ${coverage}
      <div id="mn-import-preview">${this.importPreviewHtml(plan.rows, source.items)}</div>
      ${warningHtml}
      ${missingAnswerCount ? `<div class="mn-import-notice mn-import-notice-warning">${t("有 {count} 题缺少标准答案，补齐后才能导入。", { count: missingAnswerCount })}</div>` : ""}
      ${plan.unresolved > 0 ? `<div class="mn-import-notice mn-import-notice-warning">${t("有 {count} 题需要选择题型后才能导入。", { count: plan.unresolved })}</div>` : ""}
      <div class="mn-import-actions">${actionButton({ label: t("返回修改"), variant: "subtle", attrs: 'id="mn-import-edit"' })}${actionButton({ label: t("下一步"), variant: "primary", attrs: `id="mn-import-confirm"${missingAnswerCount || plan.unresolved > 0 ? " disabled" : ""}` })}</div>
    `;
    const confirmContent = `
      ${coverage}
      <div class="mn-import-confirm-card">
        <div class="mn-import-confirm-title"><strong>${escapeHtml(this.importTitle.trim() || t("未命名卷子"))}</strong></div>
        <div class="mn-import-confirm-grid">
          <div><span>${t("导入题数")}</span><strong>${plan.accepted.length}</strong></div>
          <div><span>${t("新增题目")}</span><strong>${plan.added}</strong></div>
          <div><span>${t("答错题数")}</span><strong>${plan.wrong}</strong></div>
          ${plan.pending > 0 ? `<div><span>${t("待评题数")}</span><strong>${plan.pending}</strong></div>` : ""}
        </div>
      </div>
      ${warningHtml}
      <div class="mn-import-actions">${actionButton({ label: t("上一步"), variant: "subtle", attrs: 'id="mn-import-review"' })}${actionButton({ label: t("导入卷子"), variant: "primary", attrs: `id="mn-import-commit"${!hasValidItems || missingAnswerCount || plan.unresolved > 0 ? " disabled" : ""}` })}</div>
    `;
    const stepContent = this.importStep === 1 ? prepareContent : this.importStep === 2 ? previewContent : confirmContent;
    const importControls = this.importStep === 1 ? `
            <div class="mn-card-toolbar">
              <label class="mn-title-field"><span>${t("卷子标题")}</span><input id="mn-import-title" type="text" value="${escapeHtml(this.importTitle)}" maxlength="100" /></label>
            </div>
            <div class="mn-import-markdown-source">
              <div class="mn-import-source-actions">
                ${actionButton({ label: t("从原卷模板新建"), variant: "subtle", attrs: 'id="mn-import-create-paper"' })}
                ${actionButton({ label: t("在库中选卷"), variant: "subtle", icon: "search", attrs: 'id="mn-import-pick"' })}
                ${actionButton({ label: t("读取选中的文件"), variant: "subtle", attrs: 'id="mn-import-current"' })}
              </div>
            </div>` : "";
    this.bodyEl.innerHTML = `
      <div class="mn-import-layout">
        <div class="mn-stack">
          ${collapsibleCard({
            id: "import-card",
            title: t("导入卷子"),
            collapsed: this.collapsedCards.has("import-card"),
            className: "mn-import-card",
            body: `<div class="mn-import-stepper" aria-label="${escapeHtml(t("导入进度"))}">${stepper}</div>${importControls}<div class="mn-import-step-content">${stepContent}</div>`,
          })}
        </div>
        <aside class="mn-stack">
          ${this.importUndoHtml()}
          ${collapsibleCard({
            id: "import-papers",
            title: t("已导入卷子"),
            collapsed: this.collapsedCards.has("import-papers"),
            className: "mn-side-card",
            body: `<div class="mn-paper-list">${this.state.papers.length ? [...this.state.papers].reverse().map((paper) => {
              const count = this.linksForPaper(paper.id).filter((link) => this.card(link.qid)?.in_notebook).length;
              return paperListItem(paper, this.linksForPaper(paper.id).length, count);
            }).join("") : `<div class="mn-side-empty">${t("暂无已导入的卷子")}</div>`}</div>`,
          })}
        </aside>
      </div>
    `;
    this.bindOne("#mn-import-title", "input", (element) => {
      this.importTitle = (element as HTMLInputElement).value;
      this.importDirty = true;
    });
    this.bindOne("#mn-import-raw", "input", (element) => {
      this.importText = (element as HTMLTextAreaElement).value;
      if (this.importSourceText === undefined) this.importSourcePath = "";
      this.importDirty = true;
      if (this.importTimer !== null) window.clearTimeout(this.importTimer);
      this.importTimer = window.setTimeout(() => {
        const latest = parseBatchInput(this.importText);
        const status = this.bodyEl?.querySelector("#mn-import-live-status");
        if (status) status.innerHTML = importStatus(latest);
        const check = this.bodyEl?.querySelector<HTMLButtonElement>("#mn-import-check");
        if (check) check.disabled = !latest.items.length || Boolean(latest.error);
      }, 100);
    });
    this.bind("[data-import-step]", "click", (element) => this.setImportStep(Number(element.dataset.importStep) as 1 | 2 | 3));
    this.bindOne("#mn-import-check", "click", () => this.setImportStep(2));
    this.bindOne("#mn-import-edit", "click", () => this.setImportStep(1));
    this.bindOne("#mn-import-confirm", "click", () => this.setImportStep(3));
    this.bindOne("#mn-import-review", "click", () => this.setImportStep(2));
    this.bindOne("#mn-import-create-paper", "click", () => this.confirmDraftChange(() => void this.createPaperDraftFromTemplate()));
    this.bindOne("#mn-import-pick", "click", () => {
      new PaperPicker(this.app, file => void this.loadMarkdownFile(file)).open();
    });
    this.bindOne("#mn-import-current", "click", () => void this.loadCurrentMarkdown());
    this.bind("[data-import-format]", "click", (element) => {
      const next = element.dataset.importFormat === "json" ? "json" : "text";
      if (next === this.importFormat) return;
      this.importFormat = next;
      this.renderImport();
    });
    this.bindOne("#mn-copy-prompt", "click", () => {
      void navigator.clipboard.writeText(importPrompt(this.state, this.importFormat)).then(
        () => new Notice(t("已复制整理提示词和知识点目录，请与试卷一起发给 AI")),
        () => new Notice(t("复制失败，请检查剪贴板权限")),
      );
    });
    this.bindOne("#mn-sample-fill", "click", () => {
      if (this.importFormat === "json") {
        this.replaceImportDraft(SAMPLE_JSON, t("示例题集-{date}", { date: todayString() }), "json");
      } else {
        this.replaceImportDraft(SAMPLE_PIPE, t("示例卷-{date}", { date: todayString() }), "text");
      }
    });
    this.bind("[data-import-type]", "click", (element) => {
      const item = source.items[Number(element.dataset.importType)];
      if (!item) return;
      const key = questionKey(item.stem, item.options);
      this.importTypeChoices.set(key, element.dataset.typeValue as QuestionType);
      this.renderImport();
    });
    this.bindOne("#mn-import-clear", "click", () => this.clearImportDraft());
    this.bindOne("#mn-import-commit", "click", () => {
      const latest = parseBatchInput(this.importText);
      if (!latest.items.length || latest.error) return;
      this.library.beforeLeave(this.app, () => void this.run(async () => {
        const result = await this.store.importPaper(this.importTitle, applyTypeChoices(latest.items, this.importTypeChoices), this.importSourcePath,
          this.importSourcePath ? this.importSourceText : undefined, this.pluginVersion);
        const undo = (await this.store.listImportUndos()).at(-1);
        this.importUndo = undo || null;
        this.practice?.reset();
        this.library.scopeId = result.paper.id;
        this.library.view = "list";
        this.library.open();
        void this.topicAnalysis.start(result.paper.id);
        this.selectedPaperId = result.paper.id;
        this.vaultPaperId = result.paper.id;
        this.importTypeChoices.clear();
        this.importText = "";
        this.importSourcePath = "";
        this.importSourceText = undefined;
        this.importFormat = "text";
        this.importDirty = false;
        this.activeTab = "notebook";
        const details = [
          t("新增 {count} 题", { count: result.added }),
          ...(result.reused ? [t("已有 {count} 题", { count: result.reused })] : []),
          ...(result.skipped ? [t("跳过 {count} 道重复题", { count: result.skipped })] : []),
          ...(result.pending ? [t("待评 {count} 题", { count: result.pending })] : []),
        ].join(listSep());
        new Notice(t("导入完成：{details}；可在导入页撤销登记，作答历史保留", { details }));
      }));
    });
    this.bindOne("#mn-import-undo", "click", () => {
      const record = this.importUndo;
      if (!record) return;
      const plan = record.plan;
      new ConfirmActionModal(
        this.app,
        t("撤销「{title}」导入？", { title: record.paper.title }),
        t("将移除 {links} 条关联、{questions} 道新增题，回退 {cards} 条复习计划和 {causes} 条错因。保留 {attempts} 条作答；作答历史只增不覆写。不覆盖导入后已变化的文件。", { links: plan.links, questions: plan.questions, cards: plan.cards, causes: plan.causes, attempts: plan.attempts_kept }) + (record.pending_ids?.length ? " " + t("同时删除 {count} 条本次导入的待评作答。", { count: record.pending_ids.length }) : ""),
        t("撤销导入"),
        () => this.store.undoImport(record).then(async () => {
          this.importUndo = null;
          new Notice(t("已撤销导入登记；作答历史保留"));
          await this.reload();
        }),
        true,
      ).open();
    });
    this.bind("[data-open-paper]", "click", (element) => this.jumpToNotebook(element.dataset.openPaper || ""));
    this.renderScanError();
  }

  private manageTopics(): void {
    const manager = new TopicManager(this.app, this.state, this.knowledgeSaver(), () => this.state, () => this.store.stateRevision,
      (tag, host, returnToManager) => this.mountLearning(tag, host, returnToManager, () => manager.close()),
      () => this.store.knowledgeNotePaths(),
      () => this.store.knowledgeNoteScan());
    manager.open();
  }

  private renderLibrary(): void {
    const folder = this.store.dataFolder;
    this.library.render(this.app, this.bodyEl, this.state, this.currentPaper(), {
      analysis: this.topicAnalysis,
      render: () => this.render(),
      hydrate: root => this.hydrateIcons(root),
      choosePaper: id => {
        if (id && !this.state.papers.some(paper => paper.id === id)) {
          new Notice(t("原卷登记已失效，请重新选卷"));
          return false;
        }
        this.selectedPaperId = id;
        return true;
      },
      manage: () => this.manageTopics(),
      save: this.knowledgeSaver(),
      detail: (id, paperId) => this.openQuestionDetail(id, paperId),
      toggleArchive: (id, archived) => { void this.setCardArchived(id, archived); },
      practice: items => this.startReviewSubset(items),
      createPracticePack: (scope, items) => this.store.createPracticePackage(scope, items, folder),
      session: this.practice,
      viewPaper: (id, qid) => this.jumpToNotebook(id, qid),
      inspectPacks: () => this.store.inspectPracticePackages(),
      removePack: (id) => this.store.removePracticePackage(id),
      reconcile: () => {
        this.vaultMode = "reconcile";
        this.requestTab("vault");
      },
      collapsed: this.collapsedCards,
      history: qid => this.openHistory(qid),
      learn: (question, attempt, tag) => this.openLearning({ source: "detail", inlineFeedback: true, question, attempt, tag }),
      answer: async (question, paperId, answer) => {
        if (folder !== this.store.dataFolder || !this.rootEl || this.question(question.qid) !== question) throw new Error(t("题库已更新，请重新打开"));
        const result = gradeAnswer(question, answer);
        if (result.skipped) throw new Error(t("先填写答案再提交"));
        const attempt = await this.store.judge(question.qid, paperId, result.ok, answer, "auto");
        void this.refreshDataFingerprint();
        return attempt;
      },
      judge: async (question, paperId, correct, answer) => {
        if (folder !== this.store.dataFolder || !this.rootEl || this.question(question.qid) !== question) throw new Error(t("题库已更新，请重新打开"));
        const recorded = answer || (correct ? "[独立勾对]" : "[独立勾错]");
        const attempt = await this.store.judge(question.qid, paperId, correct, recorded, "manual_mark");
        void this.refreshDataFingerprint();
        return attempt;
      },
      edit: question => new QuestionEditor(this.app, async input => {
        if (folder !== this.store.dataFolder || !this.rootEl) throw new Error(t("当前题库已切换，请重新打开"));
        await this.store.saveQuestion(input, question);
        if (!question) this.library.open();
        this.render();
        void this.refreshDataFingerprint();
      }, question).open(),
    });
    if (this.library.view !== "notebook") this.renderScanError();
  }

  private overviewCard(stats: RangeStats): string {
    const emptyOverlay = stats.total
      ? ""
      : `<div class="mn-chart-empty"><p>${t("近 {days} 天还没有作答记录", { days: stats.days })}</p>${this.state.questions.length ? actionButton({ label: t("去今日复习"), variant: "subtle", attrs: "data-analysis-home" }) : actionButton({ label: t("去导入卷子"), variant: "subtle", attrs: "data-analysis-import" })}</div>`;
    const metrics: Array<{ key: TrendMetric; label: string }> = [
      { key: "total", label: t("作答次数") },
      { key: "wrong", label: t("答错次数") },
      { key: "accuracy", label: t("正确率") },
    ];
    const metricTabs = `<div class="mn-text-seg mn-overview-metrics" role="group" aria-label="${escapeHtml(t("作答统计指标"))}">${metrics.map((item) => `<button type="button" class="mn-text-seg-btn ${this.trendMetric === item.key ? "is-active" : ""}" data-trend="${item.key}" aria-pressed="${this.trendMetric === item.key}">${item.label}</button>`).join("")}</div>`;
    const rangeTabs = `<div class="mn-text-seg mn-overview-ranges" role="group" aria-label="${escapeHtml(t("作答统计时间范围"))}">${[7, 30, 90].map((days) => `<button type="button" class="mn-text-seg-btn ${this.analysisRange === days ? "is-active" : ""}" data-analysis-range="${days}" aria-pressed="${this.analysisRange === days}">${t("近 {days} 天", { days })}</button>`).join("")}</div>`;
    const activeMetricLabel = metrics.find((item) => item.key === this.trendMetric)?.label || t("作答次数");
    const body = stats.total ? `
      <p class="mn-visually-hidden" id="mn-trend-description">${trendDescription(stats, this.trendMetric)}${this.analysisRange <= 30 ? t("可点击折线日期点查看当天薄弱知识点。") : ""}</p>
      <div class="mn-chart-wrap">
        <div class="mn-chart-stage">
          <canvas class="mn-analysis-canvas" id="mn-analysis-chart" role="img" aria-label="${escapeHtml(t("{metric}趋势折线图", { metric: activeMetricLabel }))}" aria-describedby="mn-trend-description"></canvas>
        </div>
      </div>` : `<div class="mn-chart-stage">${emptyOverlay}</div>`;
    return collapsibleCard({
      id: "analysis-overview",
      headLead: metricTabs,
      collapsed: this.collapsedCards.has("analysis-overview"),
      className: "mn-overview-card",
      actions: rangeTabs,
      body,
    });
  }

  private destroyAnalysisChart(): void {
    this.analysisChart?.destroy();
    this.analysisChart = null;
  }

  private mountAnalysisChart(series: DayPoint[], stats: RangeStats, animate: boolean): void {
    const canvas = this.bodyEl?.querySelector<HTMLCanvasElement>(".mn-analysis-canvas");
    if (!canvas || !this.rootEl || !stats.total) return;
    try {
      const pickable = this.analysisRange <= 30;
      this.analysisChart = mountAnswerTrendChart(canvas, this.rootEl, series, stats, animate, this.trendMetric, {
        selectedDay: pickable ? this.selectedDay : null,
        pickable,
        onPick: (date) => {
          if (!pickable) return;
          this.selectedDay = this.selectedDay === date ? null : date;
          this.analysisCards.resetTagPage();
          this.renderAnalysis(false);
        },
      });
    } catch (error) {
      console.error("[mistake-notebook] 作答统计图表挂载失败", error);
    }
  }

  private renderAnalysis(animate = true): void {
    if (!this.bodyEl) return;
    this.destroyAnalysisChart();
    const today = todayString();
    const series = dailySeries(this.state, today, this.analysisRange);
    const previous = previousSeries(this.state, today, this.analysisRange);
    const stats = rangeStats(series, previous);
    this.bodyEl.innerHTML = `${this.overviewCard(stats)}<div class="mn-analysis-cards"></div>`;
    this.mountAnalysisChart(series, stats, animate);
    const cards = this.bodyEl.querySelector<HTMLElement>(".mn-analysis-cards");
    this.analysisCards.mount(cards, {
      state: this.state,
      today,
      days: this.analysisRange,
      selectedDay: this.analysisRange <= 30 ? this.selectedDay : null,
      collapsed: this.collapsedCards,
      practice: items => this.startReviewSubset(items),
      clearDay: () => {
        this.selectedDay = null;
        this.analysisCards.resetTagPage();
        this.renderAnalysis(false);
      },
    });
    this.bind("[data-trend]", "click", (element) => {
      this.trendMetric = element.dataset.trend as TrendMetric;
      this.selectedDay = null;
      this.analysisCards.resetTagPage();
      this.renderAnalysis(false);
    });
    this.bind("[data-analysis-range]", "click", (element) => {
      this.analysisRange = Number(element.dataset.analysisRange) as 7 | 30 | 90;
      this.selectedDay = null;
      this.analysisCards.resetTagPage();
      this.renderAnalysis(true);
    });
    this.bind("[data-analysis-home]", "click", () => this.requestTab("home"));
    this.bind("[data-analysis-import]", "click", () => this.requestTab("import"));
    this.renderScanError();
  }

  private async vaultContent(): Promise<{ path: string; body: string; markdownPath?: string }> {
    const paper = this.state.papers.find((item) => item.id === this.vaultPaperId) || this.state.papers[0];
    if ((this.vaultMode === "paper" || this.vaultMode === "notebook") && paper) {
      try {
        const preview = await this.store.previewMarkdown(paper.id, this.vaultMode);
        return { ...preview, markdownPath: preview.path };
      } catch (error) {
        const path = this.vaultMode === "paper" ? paper.path : paper.nb_path;
        return { path, body: error instanceof Error ? error.message : t("文件暂时无法读取，请核对路径或等待同步完成。") };
      }
    }
    if (this.vaultMode === "attempts") return { path: this.store.path("attempts.jsonl"), body: this.state.attempts.map((item) => JSON.stringify(item)).join("\n") };
    if (this.vaultMode === "rounds") return { path: this.store.path("rounds.jsonl"), body: this.state.rounds.map((item) => JSON.stringify(item)).join("\n") };
    const fileMap: Record<string, { file: string; value: unknown }> = {
      papers: { file: "papers.json", value: this.state.papers },
      knowledge: { file: "knowledge.json", value: this.state.knowledge },
      questions: { file: "questions.json", value: this.state.questions },
      paper_links: { file: "paper_links.json", value: this.state.paper_links },
      cards: { file: "cards.json", value: this.state.cards },
      daily_log: { file: "daily_log.json", value: this.state.daily_log },
      config: { file: "config.json", value: this.state.config },
    };
    const selected = fileMap[this.vaultMode] || fileMap.paper_links;
    return { path: this.store.path(selected.file), body: JSON.stringify(selected.value, null, 2) };
  }

  private importUndoHtml(): string {
    const record = this.importUndo;
    if (!record) return "";
    const plan = record.plan;
    const sourceLabel = plan.source.action === "restore"
      ? t("恢复导入前原卷")
      : plan.source.action === "remove"
        ? t("删除插件新建原卷")
        : t("保留原卷");
    const notebookLabel = plan.notebook.action === "remove" ? t("删除插件生成错题本") : t("保留错题本文件");
    return collapsibleCard({
      id: "import-undo",
      title: t("最近导入撤销"),
      className: "mn-side-card",
      body: `<div class="mn-import-notice">
          <strong>${escapeHtml(record.paper.title)}</strong><br>
          ${escapeHtml(t("导入于 {time}", { time: formatTime(record.created_at) }))}<br>
          ${escapeHtml(t("将移除 {links} 条关联、{questions} 道新增题，回退 {cards} 条复习计划和 {causes} 条错因。", { links: plan.links, questions: plan.questions, cards: plan.cards, causes: plan.causes }))}<br>
          ${escapeHtml(t("保留 {attempts} 条导入作答；{source}；{notebook}。", { attempts: plan.attempts_kept, source: sourceLabel, notebook: notebookLabel }))}
        </div>
        <div class="mn-import-actions">${actionButton({
          label: t("撤销本次导入"),
          variant: "subtle",
          size: "sm",
          attrs: `id="mn-import-undo"${plan.valid ? "" : " disabled"}`,
        })}</div>`,
    });
  }

  private importUndoRecordsHtml(records: Array<ImportUndoRecord & { plan: ImportUndoPlan }>, error: string): string {
    if (error) {
      return `<div class="mn-reconcile-issue"><strong>${t("登记读取失败")}</strong><p>${escapeHtml(error)}</p>${actionButton({ label: t("重新读取"), size: "sm", attrs: 'id="mn-import-retry"' })}</div>`;
    }
    const rows = [...records].reverse().map((record) => {
      const plan = record.plan;
      const sourceLabel = plan.source.action === "restore" ? t("恢复原卷") : plan.source.action === "remove" ? t("删除新建原卷") : t("保留原卷");
      const notebookLabel = plan.notebook.action === "remove" ? t("删除错题本") : t("保留错题本");
      const scope = t("移除 {links} 条关联、{questions} 道新增题，回退 {cards} 条复习计划和 {causes} 条错因；保留 {attempts} 条作答；{source}；{notebook}", {
        links: plan.links,
        questions: plan.questions,
        cards: plan.cards,
        causes: plan.causes,
        attempts: plan.attempts_kept,
        source: sourceLabel,
        notebook: notebookLabel,
      });
      const metaParts = [
        t("导入于 {time}", { time: formatTime(record.created_at) }),
        ...(record.source_version ? [t("插件 {version}", { version: record.source_version })] : []),
        scope,
      ].join(semiSep());
      return `<div class="mn-deletion-item"><strong>${escapeHtml(record.paper.title)}</strong><span>${escapeHtml(record.paper.path)}</span><small>${escapeHtml(metaParts)}</small>${plan.valid ? actionButton({ label: t("撤销导入"), size: "sm", attrs: `data-import-undo="${escapeHtml(record.import_id)}|${escapeHtml(record.created_at)}"` }) : `<small>${escapeHtml(record.plan.error)}</small>`}</div>`;
    });
    return `<div class="mn-deletion-list">${rows.join("") || `<div class="mn-reconcile-ok">${t("没有可撤销的导入记录。")}</div>`}</div>`;
  }

  private reconciliationHtml(report: ReconciliationReport): string {
    const counts = report.counts.map(({ key, label, value, expected }) => `
      <div class="mn-reconcile-count" data-count="${escapeHtml(key)}">
        <span>${escapeHtml(label)}</span>
        <strong>${value}</strong>
        ${expected === undefined ? "" : `<small>${t("有效 {count}", { count: expected })}</small>`}
      </div>`).join("");
    const issueHtml = report.issues.length
      ? report.issues.map(item => `
        <div class="mn-reconcile-issue">
          <strong>${escapeHtml(t("{label}：{count}", { label: item.label, count: item.count }))}</strong>
          <p>${escapeHtml(item.detail.join(semiSep()))}</p>
        </div>`).join("")
      : `<div class="mn-reconcile-ok">${t("各项对账一致。")}</div>`;
    return `
      <div class="mn-reconcile" role="status" aria-live="polite">
        <div class="mn-reconcile-head">
          <span class="mn-plain-status">${report.healthy ? t("对账一致") : t("需要检查")}</span>
          <span>${escapeHtml(t("对账时间：{time}；结果纯现算，不落库。", { time: formatTime(report.generatedAt) }))}</span>
          ${actionButton({ label: t("重新对账"), size: "sm", attrs: 'id="mn-vault-reconcile"' })}
        </div>
        ${report.pendingSave ? `<div class="mn-reconcile-issue"><strong>${t("存在未完成保存")}</strong><p>${t("请先刷新完成 pending-save.json，再解读其他差额。")}</p></div>` : ""}
        <div class="mn-reconcile-counts">${counts}</div>
        <div class="mn-reconcile-summary">
          <span>${escapeHtml(report.practice.items > 0 && report.practice.items === report.practice.readOnly
            ? t("无可自动判分题")
            : t("重练卷：{packs} 份 / {items} 题；已提交 {recorded}，未提交 {pending}，失效 {invalid}，只读 {readOnly}。", { packs: report.practice.packs, items: report.practice.items, recorded: report.practice.recorded, pending: report.practice.pending, invalid: report.practice.invalid, readOnly: report.practice.readOnly }))}</span>
          <span>${escapeHtml(t("知识点笔记：登记 {registered}，扫描 {scanned}，已关联 {linked}，冲突 {conflicts}。", { registered: report.knowledge.registeredNotes, scanned: report.knowledge.scannedNotes, linked: report.knowledge.linkedNotes, conflicts: report.knowledge.conflicts }))}</span>
        </div>
        ${issueHtml}
      </div>
    `;
  }

  private deletedRecoveryHtml(records: Array<DeletedPaperRecord & { plan: DeletedPaperRestorePlan }>, error: string): string {
    if (error) {
      return `<div class="mn-reconcile-issue"><strong>${t("登记读取失败")}</strong><p>${escapeHtml(error)}</p>${actionButton({ label: t("重新读取"), size: "sm", attrs: 'id="mn-deletion-retry"' })}</div>`;
    }
    const rows = records.map((record) => {
      const scope = [
        record.plan.paper.added ? t("新增 {count} 份卷子", { count: record.plan.paper.added }) : t("卷子保持当前"),
        record.plan.questions.added ? t("新增 {count} 道题", { count: record.plan.questions.added }) : t("{count} 道题保持当前", { count: record.questions.length }),
        record.plan.paper_links.added ? t("新增 {count} 条关联", { count: record.plan.paper_links.added }) : t("{count} 条关联保持当前", { count: record.paper_links.length }),
        record.plan.cards.added ? t("新增 {count} 张复习卡", { count: record.plan.cards.added }) : t("{count} 张复习卡保持当前", { count: record.cards.length }),
      ].join(listSep());
      const metaParts = [
        t("删除于 {time}", { time: formatTime(record.deleted_at) }),
        ...(record.source_version ? [t("插件 {version}", { version: record.source_version })] : []),
        ...(record.restored_at ? [] : [scope]),
      ].join(semiSep());
      const restoreButton = () => actionButton({
        label: record.plan.valid ? t("恢复卷子") : t("核对后恢复"),
        size: "sm",
        attrs: `data-deleted-restore="${escapeHtml(record.paper.id)}|${escapeHtml(record.deleted_at)}"`,
      });
      const status = record.restored_at
        ? `<small>${escapeHtml(t("已恢复于 {time}，未采用的版本保存在 deletion_registry.json", { time: formatTime(record.restored_at) }))}</small>`
        : record.plan.messages.length ? `<small>${escapeHtml(record.plan.error)}</small>` : restoreButton();
      return `<div class="mn-deletion-item"><strong>${escapeHtml(record.paper.title)}</strong><span>${escapeHtml(record.paper.path)}</span><small>${escapeHtml(metaParts)}</small>${status}</div>`;
    });
    return `<div class="mn-deletion-list">${rows.join("") || `<div class="mn-reconcile-ok">${t("没有已登记的删除记录。")}</div>`}</div>`;
  }

  private renderVault(): void {
    if (!this.bodyEl) return;
    this.ensurePaperSelection();
    const token = ++this.vaultRenderToken;
    this.bodyEl.innerHTML = `<div class="mn-loading">${t("正在读取 Markdown 预览…")}</div>`;
    void this.renderVaultContent(token);
  }

  private async renderVaultContent(token: number): Promise<void> {
    if (!this.bodyEl) return;
    const modes: Array<[VaultMode, MessageKey]> = [["reconcile", "对账"], ["backup", "备份"], ["deleted", "删除恢复"], ["imported", "导入撤销"], ["paper_links", "卷子与题目"], ["questions", "题目"], ["knowledge", "知识点与错因"], ["cards", "复习计划"], ["attempts", "作答记录"], ["daily_log", "每日统计"], ["papers", "卷子"], ["config", "复习设置"], ["rounds", "复习记录"], ["notebook", "错题本 .md"], ["paper", "原卷 .md"]];
    let report: ReconciliationReport | null = null;
    if (this.vaultMode === "reconcile") {
      try {
        report = await this.store.reconcile();
      } catch (error) {
        if (!this.bodyEl || token !== this.vaultRenderToken || this.activeTab !== "vault") return;
        this.bodyEl.innerHTML = `<div class="mn-empty"><strong>${t("对账失败")}</strong><p>${escapeHtml(error instanceof Error ? error.message : String(error))}</p>${actionButton({ label: t("重试"), attrs: 'id="mn-vault-reconcile"' })}</div>`;
        this.bindOne("#mn-vault-reconcile", "click", () => this.renderVault());
        return;
      }
    }
    if (!this.bodyEl || token !== this.vaultRenderToken || this.activeTab !== "vault") return;
    const deletedFolder = this.store.dataFolder;
    let deletedPapers: Array<DeletedPaperRecord & { plan: DeletedPaperRestorePlan }> = [];
    let deletedError = "";
    if (this.vaultMode === "deleted") {
      try {
        deletedPapers = await this.store.listDeletedPapers();
      } catch (error) {
        deletedError = error instanceof Error ? error.message : String(error);
      }
    }
    let importUndos: Array<ImportUndoRecord & { plan: ImportUndoPlan }> = [];
    let importUndoError = "";
    if (this.vaultMode === "imported") {
      try {
        importUndos = await this.store.listImportUndos();
      } catch (error) {
        importUndoError = error instanceof Error ? error.message : String(error);
      }
    }
    if (!this.bodyEl || token !== this.vaultRenderToken || this.activeTab !== "vault") return;
    const content = report
      ? { path: t("纯现算，不落库"), body: "" }
      : this.vaultMode === "backup"
        ? { path: t("本地导出 JSON，不写云端"), body: "" }
        : this.vaultMode === "deleted"
          ? {
              path: this.store.path("deletion_registry.json"),
              body: deletedError || JSON.stringify({ format_version: 1, records: deletedPapers.map(({ plan, ...record }) => record) }, null, 2),
            }
        : this.vaultMode === "imported"
          ? {
              path: this.store.path("import_registry.json"),
              body: importUndoError || JSON.stringify({ format_version: 1, records: importUndos.map(({ plan, ...record }) => record) }, null, 2),
            }
          : await this.vaultContent();
    if (!this.bodyEl || token !== this.vaultRenderToken || this.activeTab !== "vault") return;
    const paper = this.state.papers.find((item) => item.id === this.vaultPaperId) || this.state.papers[0];
    const needsPaper = this.vaultMode === "paper" || this.vaultMode === "notebook";
    const questionQids = new Set(this.state.questions.map((question) => question.qid));
    const orphanAttempts = this.state.attempts.filter((attempt) => !questionQids.has(attempt.qid)).length;
    const backupScope = (() => {
      switch (this.vaultMode) {
        case "paper_links": return t("{papers} 份卷子，{links} 条卷题关联", { papers: this.state.papers.length, links: this.state.paper_links.length });
        case "questions": return t("{count} 道题目", { count: this.state.questions.length });
        case "knowledge": return t("{topics} 个知识点，{notes} 篇笔记，{causes} 次错因", { topics: (this.state.knowledge.topics ?? []).length, notes: (this.state.knowledge.notes ?? []).length, causes: Object.keys(this.state.knowledge.causes).length });
        case "cards": return t("{count} 条复习计划", { count: this.state.cards.length });
        case "attempts": return t("{total} 条作答，{orphans} 条已无对应题目", { total: this.state.attempts.length, orphans: orphanAttempts });
        case "daily_log": return t("{count} 天统计", { count: Object.keys(this.state.daily_log).length });
        case "papers": return t("{count} 份卷子", { count: this.state.papers.length });
        case "config": return t("1 份复习设置");
        case "rounds": return t("{count} 轮复习", { count: this.state.rounds.length });
        case "notebook": return paper ? t("「{title}」随卷错题本，{count} 道关联题", { title: paper.title, count: this.state.paper_links.filter(link => link.paper_id === paper.id).length }) : t("随卷错题本预览");
        case "paper": return paper ? t("「{title}」原卷，{count} 道关联题", { title: paper.title, count: this.state.paper_links.filter(link => link.paper_id === paper.id).length }) : t("原卷预览");
        case "reconcile": return report ? t("只读对账，{count} 类差异", { count: report.issues.length }) : t("只读对账");
        case "backup": return t("{papers} 份卷子，{questions} 道题目，{attempts} 条作答", { papers: this.state.papers.length, questions: this.state.questions.length, attempts: this.state.attempts.length });
        case "deleted": return t("{papers} 份删除登记，{questions} 道题", { papers: deletedPapers.length, questions: deletedPapers.reduce((total, item) => total + item.questions.length, 0) });
        case "imported": return t("{imports} 份导入登记，{attempts} 条保留作答", { imports: importUndos.length, attempts: importUndos.reduce((total, item) => total + item.attempt_ids.length, 0) });
      }
    })();
    const backupRange = (() => {
      const dateRange = (values: string[]) => {
        if (!values.length) return "—";
        const sorted = [...values].sort();
        return t("{start} 至 {end}", { start: sorted[0], end: sorted[sorted.length - 1] });
      };
      switch (this.vaultMode) {
        case "attempts": return dateRange(this.state.attempts.map(item => formatTime(item.timestamp)));
        case "rounds": return dateRange(this.state.rounds.map(item => formatTime(item.timestamp)));
        case "daily_log": return dateRange(Object.keys(this.state.daily_log).sort());
        case "papers": return dateRange(this.state.papers.map(item => item.created_at));
        case "cards": return dateRange(this.state.cards.map(item => item.schedule.last_attempt_at).filter((item): item is string => Boolean(item)).map(item => formatTime(item)));
        case "knowledge": return dateRange((this.state.knowledge.topics ?? []).map(item => item.created_at));
        case "notebook":
        case "paper": return paper ? dateRange([paper.created_at]) : "—";
        case "reconcile": return report ? formatTime(report.generatedAt) : "—";
        case "backup": return t("导出时现算，导入显示备份时间");
        case "deleted": return deletedPapers.length ? dateRange(deletedPapers.map(item => item.deleted_at)) : "—";
        case "imported": return importUndos.length ? dateRange(importUndos.map(item => item.created_at)) : "—";
        case "questions":
        case "paper_links":
        case "config": return t("当前快照，无记录时间");
      }
    })();
    this.bodyEl.innerHTML = collapsibleCard({
      id: "vault-card",
      title: t("数据文件"),
      collapsed: this.collapsedCards.has("vault-card"),
      className: "mn-vault-card",
      body: `<div class="mn-vault-toolbar"><div class="mn-vault-modes">${modes.map(([mode, label]) => actionButton({ label: t(label), variant: this.vaultMode === mode ? "primary" : "subtle", attrs: `data-vault-mode="${mode}"` })).join("")}</div>${needsPaper && this.state.papers.length ? this.dropdownHtml({
        id: "mn-vault-paper",
        label: t("选择卷子"),
        value: this.vaultPaperId,
        options: this.state.papers.map((paper) => ({ value: paper.id, label: paper.title })),
        className: "mn-vault-paper-dropdown",
        searchable: true,
        align: "right",
      }) : ""}</div><p class="mn-vault-summary" role="status" data-vault-summary><strong>${t("备份范围：")}</strong>${escapeHtml(backupScope)}<br><strong>${t("时间范围：")}</strong>${escapeHtml(backupRange)}</p>${report ? this.reconciliationHtml(report) : this.vaultMode === "backup" ? '<div data-backup-panel></div>' : this.vaultMode === "deleted" ? this.deletedRecoveryHtml(deletedPapers, deletedError) : this.vaultMode === "imported" ? this.importUndoRecordsHtml(importUndos, importUndoError) : `<div class="mn-code-path"><code>${escapeHtml(content.path)}</code><div class="mn-button-row">${content.markdownPath ? linkButton({ label: t("在 Obsidian 打开"), attrs: 'id="mn-vault-open"' }) : ""}${linkButton({ label: t("复制备份"), attrs: 'id="mn-vault-copy"' })}</div></div><pre class="mn-code"><code>${escapeHtml(content.body || t("（空文件）"))}</code></pre>`}`,
    });
    this.bind("[data-vault-mode]", "click", (element) => {
      this.vaultMode = element.dataset.vaultMode as VaultMode;
      this.renderVault();
    });
    this.bindDropdown("mn-vault-paper", (value) => {
      this.vaultPaperId = value;
      this.renderVault();
    });
    this.bindOne("#mn-vault-reconcile", "click", () => this.renderVault());
    this.bindOne("#mn-deletion-retry", "click", () => this.renderVault());
    this.bindOne("#mn-import-retry", "click", () => this.renderVault());
    this.bind("[data-import-undo]", "click", (element) => {
      const [importId, createdAt] = (element.dataset.importUndo || "").split("|");
      const record = importUndos.find(item => item.import_id === importId && item.created_at === createdAt);
      if (!record) {
        new Notice(t("导入登记已变化，请重新读取"));
        return;
      }
      const plan = record.plan;
      new ConfirmActionModal(
        this.app,
        t("撤销「{title}」导入？", { title: record.paper.title }),
        t("将移除 {links} 条关联、{questions} 道新增题，回退 {cards} 条复习计划和 {causes} 条错因。保留 {attempts} 条作答；作答历史只增不覆写。不覆盖导入后已变化的文件。", { links: plan.links, questions: plan.questions, cards: plan.cards, causes: plan.causes, attempts: plan.attempts_kept }) + (record.pending_ids?.length ? " " + t("同时删除 {count} 条本次导入的待评作答。", { count: record.pending_ids.length }) : ""),
        t("撤销导入"),
        () => this.store.undoImport(record).then(async (result) => {
          new Notice(t("已撤销 {papers} 份卷子、{links} 条关联、{questions} 道新增题；保留 {attempts} 条作答", { papers: result.papers, links: result.paper_links, questions: result.questions, attempts: result.attempts_kept }));
          await this.reload();
        }),
        true,
      ).open();
    });
    this.bind("[data-deleted-restore]", "click", (element) => {
      const [paperId, deletedAt] = (element.dataset.deletedRestore || "").split("|");
      const record = deletedPapers.find(item => item.paper.id === paperId && item.deleted_at === deletedAt);
      if (!record) {
        new Notice(t("删除登记已变化，请重新读取"));
        return;
      }
      const restore = (choice?: RestoreChoice) => this.store.restoreDeletedPaper(record, deletedFolder, choice).then(async (result) => {
        const restored = t("已恢复 {paper} 份卷子、{questions} 道题、{links} 条关联、{cards} 张复习卡；{unchanged} 条保持不变", { paper: result.paper, questions: result.questions, links: result.paper_links, cards: result.cards, unchanged: result.unchanged });
        const replaced = result.replacedCards ? t("{count} 张复习卡换回删除前的进度", { count: result.replacedCards }) : "";
        new Notice([restored, replaced].filter(Boolean).join(semiSep()));
        await this.reload();
      }).catch((error: unknown) => {
        this.renderVault();
        throw error;
      });
      if (!record.plan.valid) {
        openRestoreReview(this.app, record, [...record.questions, ...this.state.questions], restore);
        return;
      }
      const unchanged = record.plan.paper.unchanged + record.plan.questions.unchanged
        + record.plan.paper_links.unchanged + record.plan.cards.unchanged;
      new ConfirmActionModal(
        this.app,
        t("恢复「{title}」？", { title: record.paper.title }),
        t("将新增 {paper} 份卷子、{questions} 道题、{links} 条关联、{cards} 张复习卡；{unchanged} 条已有数据保持不变。只写题库登记和恢复登记，不覆盖任何冲突内容，也不修改或重建原卷。", { paper: record.plan.paper.added, questions: record.plan.questions.added, links: record.plan.paper_links.added, cards: record.plan.cards.added, unchanged }),
        t("恢复卷子"),
        () => restore(),
        true,
      ).open();
    });
    if (this.vaultMode === "backup") this.backupPanel.renderTo(this.bodyEl);
    this.bindOne("#mn-vault-open", "click", () => {
      if (content.markdownPath) void this.openMarkdown(content.markdownPath);
    });
    this.bindOne("#mn-vault-copy", "click", () => {
      void navigator.clipboard.writeText(content.body).then(
        () => new Notice(t("已复制备份：{scope}", { scope: backupScope })),
        () => new Notice(t("复制失败，请选中内容后手动复制")),
      );
    });
    this.hydrateIcons();
    this.renderScanError();
  }
}
