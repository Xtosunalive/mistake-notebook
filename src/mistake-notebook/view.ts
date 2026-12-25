import { ItemView, Notice, Scope, TAbstractFile, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import {
  TABLE_LABELS,
  actionButton,
  bindCollapsibleCards,
  collapsibleCard, iconButton, linkButton, searchBox, taskRow,
  dataTable,
  emptyState,
  paperListItem,
  resultStatus,
  statusPill,
} from "./ui/components";
import { ConfirmActionModal, QuestionDetailModal, QuestionHistoryModal } from "./ui/modals";
import { MistakeNotebookStore } from "./adapters/store";
import {
  coverOptions,
  coverUrl,
  fileToCoverDataUrl,
  loadCoverState,
  saveCoverState,
} from "./ui/cover";
import type { ReviewCoverState } from "./ui/cover";
import { displayAnswer, questionHeading } from "./adapters/markdown";
import { gradeAnswer } from "./domain/grading";
import { parseBatchInput } from "./domain/parser";
import { attemptsForQuestion, tagStats } from "./domain/review";
import {
  dailySeries,
  previousSeries,
  rangeStats,
} from "./domain/analysis";
import type { DayPoint, RangeStats } from "./domain/analysis";
import { liveStatus } from "./domain/scheduler";
import {
  buildReviewQueue,
  filterQueueRows,
  itemsForRows,
  priorityQueueItems,
  queueCounts,
  reviewItemForQuestion,
  tagQueueItems,
} from "./domain/review-queue";
import type { PriorityBucket, QueueFilter, ReviewSessionItem } from "./domain/review-queue";
import {
  REVIEW_SESSION_STORAGE_KEY,
  createReviewSession,
  restoreReviewSession,
  sessionSummary,
  toReviewSessionSnapshot,
  wrongRetryItems,
} from "./domain/review-session";
import type { ReviewSessionState, SessionSummary } from "./domain/review-session";
import { SAMPLE_JSON, SAMPLE_PIPE, VIEW_TYPE_MISTAKE_NOTEBOOK } from "./settings";
import type {
  Card,
  MainTab,
  NotebookState,
  Paper,
  PaperLink,
  ParseResult,
  Question,
} from "./types";
import {
  addDays,
  diffDays,
  escapeHtml,
  questionDisplayTitle,
  stemKey,
  todayString,
  typeLabel,
  withoutMd,
} from "./utils";

type VaultMode =
  | "papers"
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
}

const TABS: Array<{ id: MainTab; label: string }> = [
  { id: "home", label: "今日复习" },
  { id: "notebook", label: "卷子" },
  { id: "review", label: "学习分析" },
];

export class MistakeNotebookView extends ItemView {
  private store: MistakeNotebookStore;
  private rootEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private activeTab: MainTab = "home";
  private loading = true;
  private busy = false;
  private selectedPaperId = "";
  private vaultPaperId = "";
  private importTitle = `新建卷-${todayString()}`;
  private importText = "";
  private importSourcePath = "";
  private importDirty = false;
  private importTimer: number | null = null;
  private importFormat: "text" | "json" = "text";
  private importStep: 1 | 2 | 3 = 1;
  private scanError = "";
  private draftAnswers = new Map<string, string>();
  private pulseQid = "";
  private bankStatus: QueueFilter = "review";
  private bankTag = "all";
  private bankQuery = "";
  private answerOpenQids = new Set<string>();
  private collapsedCards = new Set<string>(["notebook-cleared"]);
  private vaultMode: VaultMode = "paper_links";
  private analysisRange: 7 | 30 | 90 = 7;
  private analysisPriorityTab: "leech" | "returned" = "leech";
  private analysisTagQuery = "";
  private analysisTagPage = 0;
  private scanningDue = false;
  private reviewSession: ReviewSessionState | null = null;
  private pausedSession: ReviewSessionState | null = null;
  private reviewSummary: ReviewSummaryState | null = null;
  private reviewCover: ReviewCoverState = loadCoverState();
  private vaultRenderToken = 0;
  private dataReloadTimer: number | null = null;
  private dayRolloverTimer: number | null = null;
  private lastRenderedDay = "";

  constructor(leaf: WorkspaceLeaf, store: MistakeNotebookStore) {
    super(leaf);
    this.store = store;
  }

  getViewType(): string {
    return VIEW_TYPE_MISTAKE_NOTEBOOK;
  }

  getDisplayText(): string {
    return "错题本";
  }

  getIcon(): string {
    return "book-open-check";
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("mistake-notebook-container");
    this.contentEl.empty();
    this.rootEl = this.contentEl.createDiv({ cls: "mn-root" });
    this.loadCollapsedCards();
    this.buildShell();
    this.scope = new Scope(this.app.scope);
    this.registerReviewShortcuts();
    await this.reload();
    this.registerDataFolderEvents();
    this.registerInterval(window.setInterval(() => void this.scanDueInBackground(), 30 * 60 * 1000));
    // Obsidian 不索引点目录（.mistake-notebook）里的文件，vault 事件不会触发；用轻量 stat 轮询兜底外部修改。
    this.registerInterval(window.setInterval(() => void this.pollDataChanges(), 3000));
    this.registerDomEvent(window, "focus", () => void this.scanDueInBackground());
    this.scheduleDayRollover();
  }

  async onClose(): Promise<void> {
    if (this.reviewSession) this.persistActiveSession();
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
    try {
      const raw = window.localStorage.getItem("mistake-notebook:collapsed-cards");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) this.collapsedCards = new Set(parsed.filter((id) => typeof id === "string"));
    } catch {
      // 本地存储不可用或无历史状态时保留默认折叠。
    }
  }

  private saveCollapsedCards(): void {
    try {
      window.localStorage.setItem("mistake-notebook:collapsed-cards", JSON.stringify([...this.collapsedCards]));
    } catch {
      // 忽略隐私模式或存储配额限制，折叠本身仍生效。
    }
  }

  /** 持久化当前活动会话；返回 false 表示本地存储不可用，内存会话仍可继续。 */
  private persistActiveSession(): boolean {
    const session = this.reviewSession;
    if (!session) return true;
    try {
      window.localStorage.setItem(REVIEW_SESSION_STORAGE_KEY, JSON.stringify(toReviewSessionSnapshot(session)));
      return true;
    } catch {
      return false;
    }
  }

  private clearSessionStorage(): void {
    try {
      window.localStorage.removeItem(REVIEW_SESSION_STORAGE_KEY);
    } catch {
      // 存储不可用时无需额外处理。
    }
  }

  /** 从本地快照恢复未完成会话；数据变化导致失效时自动清理。 */
  private loadPausedSession(): void {
    if (this.reviewSession || this.reviewSummary) return;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(REVIEW_SESSION_STORAGE_KEY);
    } catch {
      raw = null;
    }
    if (!raw) {
      this.pausedSession = null;
      return;
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    const restored = restoreReviewSession(this.state, parsed);
    if (!restored) {
      this.pausedSession = null;
      this.clearSessionStorage();
      return;
    }
    this.pausedSession = restored;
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
    const names = ["questions.json", "paper_links.json", "cards.json", "papers.json", "config.json", "daily_log.json", "attempts.jsonl", "rounds.jsonl"];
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
    const paperParts = await Promise.all(
      this.state.papers.map(async (paper) => {
        try {
          const exists = await this.app.vault.adapter.exists(paper.path);
          return `${paper.id}:${exists ? "present" : "missing"}`;
        } catch {
          return `${paper.id}:missing`;
        }
      }),
    );
    return [...parts, ...paperParts].join("|");
  }

  private async refreshDataFingerprint(): Promise<void> {
    this.dataFingerprint = await this.dataFolderFingerprint();
  }

  /** 轮询数据文件指纹：外部修改后静默重读，保证页面始终是磁盘上的最新真源。 */
  private async pollDataChanges(): Promise<void> {
    if (!this.rootEl || this.loading || this.busy || this.scanningDue) return;
    const fingerprint = await this.dataFolderFingerprint();
    if (!fingerprint) return;
    if (!this.dataFingerprint) {
      this.dataFingerprint = fingerprint;
      return;
    }
    if (fingerprint === this.dataFingerprint) return;
    if (this.loading || this.busy) return;
    this.dataFingerprint = fingerprint;
    await this.reload(false, true);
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
          <nav class="mn-nav" aria-label="错题本主流程">
            ${TABS.map((tab) => `
              <button class="mn-tab" type="button" data-tab="${tab.id}">
                <span>${tab.label}</span>
              </button>
            `).join("")}
          </nav>
          <div class="mn-header-actions">
            ${actionButton({ label: "导入卷子", variant: "primary", icon: "plus", className: "mn-nav-import", attrs: 'data-tab="import"' })}
          </div>
        </div>
      </header>
      <main class="mn-body"><div class="mn-body-inner"><div class="mn-loading">正在读取错题本数据…</div></div></main>
    `;
    this.bodyEl = this.rootEl.querySelector(".mn-body-inner");
    bindCollapsibleCards(this.bodyEl, this.collapsedCards, () => this.saveCollapsedCards());
    this.rootEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((button) => {
      button.addEventListener("click", () => this.requestTab(button.dataset.tab as MainTab));
    });
    this.registerDomEvent(document, "pointerdown", (event) => {
      const target = event.target as Node | null;
      this.bodyEl?.querySelectorAll<HTMLElement>(".mn-dropdown.is-open").forEach((root) => {
        if (target && root.contains(target)) return;
        this.setDropdownOpen(root, false);
      });
    });
    this.registerDomEvent(document, "keydown", (event) => {
      if ((event as KeyboardEvent).key === "Escape") this.closeDropdowns();
    });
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
        <span class="mn-dropdown-chevron" data-icon="chevron-down" aria-hidden="true"></span>
      </button>
      <div class="mn-dropdown-panel${config.searchable ? " has-search" : ""}" role="listbox" aria-label="${escapeHtml(config.label)}" hidden>
        ${config.searchable ? `<div class="mn-dropdown-header">${searchBox({ attrs: "data-dropdown-search", placeholder: `搜索${config.label}`, ariaLabel: `搜索${config.label}` })}</div>` : ""}
        <div class="mn-dropdown-list">
          ${config.options.map((option) => {
            const active = option.value === config.value;
            return `<button class="mn-dropdown-option${active ? " is-active" : ""}" type="button" role="option" aria-selected="${active}" data-dropdown-value="${escapeHtml(option.value)}"><span class="mn-dropdown-option-label">${escapeHtml(option.label)}</span><span class="mn-dropdown-check" data-icon="check" aria-hidden="true"></span></button>`;
          }).join("")}
          ${config.searchable ? '<div class="mn-dropdown-empty" hidden>没有匹配的选项</div>' : ""}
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
      const optionsList = Array.from(panel.querySelectorAll<HTMLElement>("[data-dropdown-value]"));
      const current = optionsList.indexOf(document.activeElement as HTMLElement);
      if (key === "Escape") {
        event.preventDefault();
        this.setDropdownOpen(root, false);
        toggle.focus();
        return;
      }
      if (key !== "ArrowDown" && key !== "ArrowUp") return;
      event.preventDefault();
      const next = key === "ArrowDown" ? Math.min(optionsList.length - 1, current + 1) : Math.max(0, current - 1);
      optionsList[next]?.focus();
    });
  }

  private requestTab(tab: MainTab): void {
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
        "离开导入页？",
        "未导入的草稿会保留在本次会话中，返回后可继续编辑。",
        "保留草稿并离开",
        activate,
      ).open();
      return;
    }
    activate();
  }

  private replaceImportDraft(text: string, title: string, format: "text" | "json"): void {
    const replace = () => {
      this.importText = text;
      this.importTitle = title;
      this.importSourcePath = "";
      this.importFormat = format;
      this.importDirty = true;
      this.importStep = 1;
      this.renderImport();
    };
    if (this.importDirty) {
      new ConfirmActionModal(
        this.app,
        "替换当前草稿？",
        "当前导入内容将被示例覆盖，此操作无法撤销。",
        "替换草稿",
        replace,
        true,
      ).open();
      return;
    }
    replace();
  }

  private clearImportDraft(): void {
    const clear = () => {
      this.importText = "";
      this.importSourcePath = "";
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
      "清空导入草稿？",
      "当前导入内容将被删除，此操作无法撤销。",
      "清空草稿",
      clear,
      true,
    ).open();
  }

  async reload(showNotice = false, quiet = false): Promise<void> {
    if (!quiet) {
      this.loading = true;
      this.render();
    }
    try {
      await this.store.load();
      const prunedCount = this.store.prunedPaperIdsLastLoad.length;
      const dueCount = await this.store.scanDue();
      this.ensurePaperSelection();
      this.loadPausedSession();
      this.loading = false;
      this.render();
      await this.refreshDataFingerprint();
      if (showNotice) new Notice(dueCount ? `已刷新，${dueCount} 道题到期重现` : "错题本已刷新");
      else if (prunedCount) new Notice(`原卷已删除，同步清理了 ${prunedCount} 份卷子及其题目`);
    } catch (error) {
      this.loading = false;
      const message = error instanceof Error ? error.message : String(error);
      if (quiet) {
        this.scanError = message;
        this.renderScanError();
        return;
      }
      if (this.bodyEl) {
        this.bodyEl.innerHTML = `<div class="mn-empty mn-error"><strong>读取失败</strong><p>${escapeHtml(message)}</p>${actionButton({ label: "重试", variant: "subtle", attrs: 'id="mn-retry-load"' })}</div>`;
        this.bodyEl.querySelector("#mn-retry-load")?.addEventListener("click", () => void this.reload(true));
      }
      new Notice(`错题本读取失败：${message}`, 8000);
    }
  }

  private async scanDueInBackground(): Promise<void> {
    if (this.loading || this.busy || this.scanningDue) return;
    this.scanningDue = true;
    try {
      const dayChanged = this.lastRenderedDay !== todayString();
      const count = await this.store.scanDue();
      this.scanError = "";
      this.bodyEl?.querySelector(".mn-operation-notice")?.remove();
      if (count > 0) await this.refreshDataFingerprint();
      if (count > 0 || dayChanged) {
        this.render();
        if (count > 0) new Notice(`${count} 道题已到期并回到随卷错题本`);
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
    this.bodyEl.querySelector(".mn-operation-notice")?.remove();
    const notice = document.createElement("div");
    notice.className = "mn-operation-notice";
    notice.innerHTML = `<span>到期扫描失败：${escapeHtml(this.scanError)}</span>${actionButton({ label: "重试", variant: "subtle", attrs: 'data-retry-scan="1"' })}`;
    notice.querySelector("button")?.addEventListener("click", () => void this.scanDueInBackground());
    this.bodyEl.prepend(notice);
  }

  private ensurePaperSelection(): void {
    const papers = this.state.papers;
    if (!papers.some((paper) => paper.id === this.selectedPaperId)) this.selectedPaperId = papers[0]?.id || "";
    if (!papers.some((paper) => paper.id === this.vaultPaperId)) this.vaultPaperId = this.selectedPaperId;
  }

  private render(): void {
    if (!this.rootEl || !this.bodyEl) return;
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
    if (this.loading) {
      this.bodyEl.innerHTML = '<div class="mn-loading">正在读取错题本数据…</div>';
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
    if (this.activeTab === "home") this.renderHome();
    if (this.activeTab === "import") this.renderImport();
    if (this.activeTab === "notebook") this.renderNotebook();
    if (this.activeTab === "review") this.renderAnalysis();
    if (this.activeTab === "vault") this.renderVault();
    this.hydrateIcons();
  }

  /** 渲染后统一把 data-icon 交给 Obsidian setIcon（lucide 图标集）。 */
  private hydrateIcons(): void {
    if (!this.rootEl) return;
    this.rootEl.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => {
      const icon = element.dataset.icon;
      if (icon) setIcon(element, icon);
    });
  }

  /** 开始今日复习；不传 items 时优先续播已暂停会话，否则启动全量待复习队列。 */
  startReviewSession(items?: ReviewSessionItem[]): void {
    if (!this.rootEl) return;
    if (this.loading) {
      new Notice("错题本正在读取数据，请稍候");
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
      new Notice("当前没有待复习题");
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
    if (this.loading) {
      new Notice("错题本正在读取数据，请稍候");
      return;
    }
    if (!items.length) {
      new Notice("当前没有可练的题");
      return;
    }
    if (this.reviewSession) {
      new ConfirmActionModal(
        this.app,
        "结束当前复习并开始？",
        "当前复习进度会结束，已经提交的作答会保留。",
        "开始练习",
        () => {
          void this.run(async () => {
            await this.store.completeRound();
            this.reviewSession = null;
            this.pausedSession = null;
            this.reviewSummary = null;
            this.clearSessionStorage();
            this.beginReviewSession(items);
          });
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

  private beginReviewSession(items: ReviewSessionItem[]): void {
    this.reviewSession = createReviewSession(items);
    this.pausedSession = null;
    this.reviewSummary = null;
    this.activeTab = "home";
    this.persistActiveSession();
    this.render();
    this.scrollReviewToTop();
  }

  private confirmReplacePaused(items: ReviewSessionItem[]): void {
    new ConfirmActionModal(
      this.app,
      "放弃上次复习并开始？",
      "上次未完成的进度会清空，已经提交的作答会保留。",
      "开始练习",
      () => {
        void this.run(async () => {
          await this.store.completeRound();
          this.reviewSession = null;
          this.pausedSession = null;
          this.reviewSummary = null;
          this.clearSessionStorage();
          this.beginReviewSession(items);
        });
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
      new Notice("本地存储不可用，当前进度无法暂停，请继续完成或直接结束本轮。", 5000);
      return;
    }
    this.pausedSession = this.reviewSession;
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
      "放弃上次复习？",
      "已经提交的作答会保留，未提交的进度会清空。",
      "放弃本轮",
      () => {
        void this.run(async () => {
          await this.store.completeRound();
          this.pausedSession = null;
          this.clearSessionStorage();
        });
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

  /** 把单选项或文本题的答案补成完整选项文本，反馈区不再只剩一个字母。 */
  private answerDisplay(question: Question, answer: string): string {
    const raw = (answer || "").trim();
    if (!raw || raw.startsWith("[")) return raw;
    if (question.type === "single_choice") {
      const key = raw.charAt(0).toUpperCase();
      const option = question.options.find((entry) => entry.trim().charAt(0).toUpperCase() === key);
      if (option) return option;
    }
    return displayAnswer(raw);
  }

  /** 判分后的下次复习说明：用排程结果的 due_date 现算，已掌握时不再提示日期。 */
  private reviewScheduleLabel(card: Card): string {
    if (card.status === "mastered") return "已掌握，不再安排复习";
    const days = diffDays(card.schedule.due_date, todayString());
    const when = days <= 0 ? "今天" : `${days} 天后`;
    return `下次复习：${when}（${card.schedule.due_date}）`;
  }

  /** 复习会话的键盘选择：只更新单选框与选中态，不整块重绘，滚动位置不跳。 */
  private applyReviewChoice(question: Question, choice: string): void {
    if (!this.reviewSession || this.reviewSession.submitted) return;
    this.reviewSession.drafts[question.qid] = choice;
    this.persistActiveSession();
    this.bodyEl?.querySelectorAll<HTMLInputElement>(`input[name="mn-session-answer-${question.qid}"]`).forEach((radio) => {
      radio.checked = radio.value === choice;
      radio.closest(".mn-option")?.classList.toggle("is-selected", radio.checked);
    });
  }

  private submitDraftReviewAnswer(question: Question): void {
    if (!this.reviewSession || this.reviewSession.submitted) return;
    const submittedAnswer = (this.reviewSession.drafts[question.qid] || "").trim();
    if (!submittedAnswer) {
      new Notice("请先作答");
      return;
    }
    const result = gradeAnswer(question, submittedAnswer);
    void this.submitReviewAnswer(result.ok, submittedAnswer, "auto");
  }

  private confirmFinishReview(): void {
    new ConfirmActionModal(
      this.app,
      "结束当前复习？",
      "当前复习会结束并生成本轮汇总；已经提交的作答会保留。",
      "结束复习",
      () => this.finishReviewSession(),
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
    if (evt.metaKey || evt.ctrlKey || evt.altKey) return true;
    if (document.querySelector(".modal-container")) return true;
    if (this.bodyEl?.querySelector(".mn-dropdown.is-open")) return true;
    const item = this.currentReviewSessionItem();
    const question = item ? this.question(item.qid) : undefined;
    if (!item || !question) return true;
    const target = evt.target as HTMLElement | null;
    const fromAnswerField = Boolean(target?.closest?.(".mn-answer-field"));
    const fromTextAnswer = Boolean(target?.classList?.contains("mn-text-answer"));
    if (target?.closest?.("button")) return true;
    if (!fromAnswerField && this.isEditableTarget(target)) return true;
    const key = evt.key;

    if (key === "Escape") {
      evt.preventDefault();
      this.confirmFinishReview();
      return false;
    }
    if (session.submitted) {
      if (key === "Enter" || key === " " || key === "ArrowRight") {
        evt.preventDefault();
        this.advanceReviewSession();
        return false;
      }
      return true;
    }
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
      const exists = question.options.some((option) => option.trim().charAt(0).toUpperCase() === choice);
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
    if (!item || !question || !card) {
      this.reviewSession = null;
      this.pausedSession = null;
      this.reviewSummary = null;
      this.clearSessionStorage();
      this.renderHome();
      return;
    }
    const answer = this.reviewSession.drafts[question.qid] || "";
    const submitted = this.reviewSession.submitted;
    const result = this.reviewSession.result;
    const submittedAnswer = this.reviewSession.submittedAnswer;
    const userChoice = submitted && !submittedAnswer.startsWith("[") ? submittedAnswer.trim().charAt(0).toUpperCase() : answer;
    const correctChoice = question.answer.trim().charAt(0).toUpperCase();
    const answerField = question.type === "single_choice"
      ? `<div class="mn-options${submitted ? " is-disabled" : ""}">${question.options.map((option) => {
          const choice = option.trim().charAt(0).toUpperCase();
          const optionText = option.replace(/^[A-Z][.、)]\s*/i, "");
          let stateClass = "";
          let mark = "";
          if (submitted) {
            if (choice === correctChoice) { stateClass = "is-correct"; mark = "正确答案"; }
            else if (choice === userChoice) { stateClass = "is-wrong"; mark = "你的作答"; }
            else stateClass = "is-dimmed";
          } else if (answer === choice) {
            stateClass = "is-selected";
          }
          return `<label class="mn-option${stateClass ? ` ${stateClass}` : ""}"><input type="radio" name="mn-session-answer-${question.qid}" value="${escapeHtml(choice)}" data-session-answer="${question.qid}" ${answer === choice ? "checked" : ""} ${submitted ? "disabled" : ""}><span class="mn-option-letter">${choice}</span><span class="mn-option-copy">${escapeHtml(optionText)}</span>${mark ? `<span class="mn-option-mark">${mark}</span>` : ""}</label>`;
        }).join("")}</div>`
      : `<input class="mn-text-answer" type="text" data-session-answer="${question.qid}" value="${escapeHtml(submitted ? (submittedAnswer.startsWith("[") ? "" : submittedAnswer) : answer)}" placeholder="${question.type === "spelling" ? "输入正确拼写" : "在这里输入答案"}" autocomplete="off" ${submitted ? "disabled" : ""}>`;
    const status = card.schedule.phase === "wrong_review" ? "错题重做" : "答对巩固";
    const total = this.reviewSession.items.length;
    const current = this.reviewSession.index + 1;
    const progressPct = Math.round((current / total) * 100);
    const paper = this.state.papers.find((entry) => entry.id === item.paperId);
    const yourAnswer = submittedAnswer.startsWith("[") ? "独立勾判" : this.answerDisplay(question, submittedAnswer);
    const previousAnswer = this.reviewSession.previousAnswer;
    const previousNote = previousAnswer
      ? `<span class="mn-feedback-prev">上次作答 ${escapeHtml(this.answerDisplay(question, previousAnswer))}</span>`
      : "";
    const verdictText = result ? "答对了，已移出错题本" : "答错了，已保留在错题本";
    const scheduleIcon = card.status === "mastered" ? "" : '<span data-icon="calendar" aria-hidden="true"></span>';
    const feedback = submitted
      ? `<div class="mn-session-feedback ${result ? "is-correct" : "is-wrong"}"><div class="mn-feedback-verdict"><strong>${verdictText}</strong></div><div class="mn-feedback-compare"><div class="mn-feedback-block"><span class="mn-feedback-label">你的作答</span><strong>${escapeHtml(yourAnswer)}</strong>${previousNote}</div><div class="mn-feedback-block"><span class="mn-feedback-label">正确答案</span><strong>${escapeHtml(this.answerDisplay(question, question.answer))}</strong></div></div><div class="mn-feedback-explanation"><span class="mn-feedback-label">解析</span><p>${escapeHtml(question.explain || "暂无解析")}</p></div><div class="mn-feedback-schedule">${scheduleIcon}<span>${escapeHtml(this.reviewScheduleLabel(card))}</span></div></div>`
      : "";
    const nextLabel = this.reviewSession.index + 1 >= this.reviewSession.items.length ? "完成复习" : "下一题";
    const choiceHint = question.type === "single_choice"
      ? `<span class="mn-session-hint-group"><kbd class="mn-kbd">A</kbd><span>–</span><kbd class="mn-kbd">D</kbd><span>选择</span></span>`
      : "";
    const enterHint = `<span class="mn-session-hint-group"><kbd class="mn-kbd">⏎</kbd><span>${submitted ? (nextLabel === "完成复习" ? "完成" : "下一题") : "提交"}</span></span>`;
    const escHint = `<span class="mn-session-hint-group"><kbd class="mn-kbd">Esc</kbd><span>结束</span></span>`;
    const masteredControl = card.status === "mastered"
      ? ""
      : actionButton({ label: "已掌握", variant: "subtle", attrs: "data-session-master" });
    const actionButtons = submitted
      ? actionButton({ label: nextLabel, variant: "primary", attrs: "data-session-next" })
      : `${actionButton({ label: "标记答对", variant: "subtle", className: "mn-correct-button", attrs: 'data-session-judge="true"' })}${actionButton({ label: "标记答错", variant: "subtle", className: "mn-wrong-button", attrs: 'data-session-judge="false"' })}${actionButton({ label: "跳过本题", variant: "subtle", attrs: "data-session-skip" })}${masteredControl}${actionButton({ label: "提交答案", variant: "primary", attrs: "data-session-submit" })}`;
    const sessionActions = `<div class="mn-session-actions has-hint"><div class="mn-session-hint">${submitted ? "" : choiceHint}${enterHint}${escHint}</div><div class="mn-session-action-group">${actionButtons}</div></div>`;

    const tags = question.tags.map((tag) => `<span class="mn-tag">${escapeHtml(tag)}</span>`).join("");
    this.bodyEl.innerHTML = `
      <div class="mn-review-session">
        <section class="mn-review-cover" id="mn-review-cover" aria-label="今日复习封面">
          <div class="mn-cover-top">
            <div class="mn-cover-eyebrow"><span>今日复习</span><span class="mn-cover-chip">${status}</span></div>
            <div class="mn-cover-controls">
              <button class="mn-cover-btn mn-cover-icon-btn" type="button" data-cover-next title="切换下一张封面" aria-label="切换下一张封面"><span data-icon="image" aria-hidden="true"></span></button>
              <label class="mn-cover-btn mn-cover-icon-btn mn-cover-upload" title="上传自定义照片"><span data-icon="upload" aria-hidden="true"></span><input type="file" accept="image/*" data-cover-upload></label>
              <button class="mn-cover-btn" type="button" data-session-pause>暂停</button>
              <button class="mn-cover-btn" type="button" data-session-finish>结束复习</button>
            </div>
          </div>
          <div class="mn-cover-bottom">
            <h2 class="mn-cover-title">第 ${current} / ${total} 题</h2>
          </div>
          <div class="mn-cover-progress" role="progressbar" aria-label="复习进度" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${current}"><i style="width:${progressPct}%"></i></div>
        </section>
        <article class="mn-question-card mn-review-session-card${submitted ? " is-submitted" : ""}">
          <div class="mn-question-head"><div class="mn-question-heading"><span class="mn-qid">第 ${question.question_no} 题</span><span class="mn-question-type">${typeLabel(question.type)}</span>${paper ? `<span class="mn-session-source">${escapeHtml(paper.title)}</span>` : ""}</div>${iconButton({ icon: "history", label: "作答记录", attrs: "data-session-history" })}</div>
          <div class="mn-question-body">
            <p class="mn-stem-text">${escapeHtml(question.stem)}</p>
            ${tags ? `<div class="mn-tag-row">${tags}</div>` : ""}
          </div>
          <div class="mn-answer-field">${answerField}</div>
          ${feedback}
          ${sessionActions}
        </article>
      </div>
    `;
    this.applyReviewCover();
    this.bindOne("[data-session-finish]", "click", () => this.finishReviewSession());
    this.bindOne("[data-session-pause]", "click", () => this.pauseReviewSession("home", true));
    this.bind("[data-cover-next]", "click", () => this.cycleReviewCover());
    this.bind("[data-cover-upload]", "change", (element) => {
      const input = element as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      void fileToCoverDataUrl(file).then((url) => {
        this.reviewCover = { selected: "custom", custom: url };
        saveCoverState(this.reviewCover);
        this.renderReviewSession();
        this.hydrateIcons();
      }).catch((error: unknown) => {
        new Notice(error instanceof Error ? error.message : "上传封面失败");
      });
    });
    this.bindOne("[data-session-history]", "click", () => {
      new QuestionHistoryModal(this.app, this.state, question.qid, (paperId, questionId) => this.jumpToNotebook(paperId, questionId)).open();
    });
    this.bind("[data-session-answer]", "input", (element) => {
      const input = element as HTMLInputElement;
      if (input.type === "radio" && !input.checked) return;
      if (!this.reviewSession) return;
      this.reviewSession.drafts[input.dataset.sessionAnswer || ""] = input.value;
      this.persistActiveSession();
      if (input.type === "radio") {
        this.bodyEl?.querySelectorAll(`input[name="${input.name}"]`).forEach((radio) => {
          radio.closest(".mn-option")?.classList.toggle("is-selected", (radio as HTMLInputElement).checked);
        });
      }
    });
    this.bind("[data-session-answer]", "keydown", (element, event) => {
      const input = element as HTMLInputElement;
      if (input.type === "radio" || (event as KeyboardEvent).key !== "Enter") return;
      event.preventDefault();
      this.submitDraftReviewAnswer(question);
    });
    this.bindOne("[data-session-submit]", "click", () => this.submitDraftReviewAnswer(question));
    this.bind("[data-session-judge]", "click", (element) => {
      const isCorrect = element.dataset.sessionJudge === "true";
      const submittedAnswer = this.reviewSession?.drafts[question.qid] || (isCorrect ? "[独立勾对]" : "[独立勾错]");
      void this.submitReviewAnswer(isCorrect, submittedAnswer, "manual_mark");
    });
    this.bindOne("[data-session-skip]", "click", () => this.skipReviewSessionItem());
    this.bindOne("[data-session-master]", "click", () => this.confirmManualMastery());
    this.bindOne("[data-session-next]", "click", () => this.advanceReviewSession());
    this.renderScanError();
  }

  private applyReviewCover(): void {
    const coverEl = this.bodyEl?.querySelector<HTMLElement>("#mn-review-cover");
    if (!coverEl) return;
    coverEl.style.backgroundImage = `url("${coverUrl(this.reviewCover).replace(/"/g, "%22")}")`;
  }

  private setReviewCover(id: string): void {
    if (!id) return;
    const available = coverOptions(this.reviewCover);
    if (!available.some((option) => option.id === id)) return;
    this.reviewCover = { ...this.reviewCover, selected: id };
    saveCoverState(this.reviewCover);
    this.applyReviewCover();
  }

  private cycleReviewCover(): void {
    const available = coverOptions(this.reviewCover);
    if (!available.length) return;
    const index = available.findIndex((option) => option.id === this.reviewCover.selected);
    this.setReviewCover(available[(index + 1) % available.length].id);
  }

  private submitReviewAnswer(isCorrect: boolean, answer: string, judgeMode: "auto" | "manual_mark"): Promise<void> {
    const session = this.reviewSession;
    const item = this.currentReviewSessionItem();
    if (!session || !item || session.submitted) return Promise.resolve();
    const previousAnswer = this.card(item.qid)?.last_student_answer || "";
    return this.run(async () => {
      await this.store.judge(item.qid, item.paperId, isCorrect, answer, judgeMode);
      session.submitted = true;
      session.result = isCorrect;
      session.submittedAnswer = answer;
      session.previousAnswer = previousAnswer;
      session.outcomes[item.qid] = isCorrect ? "correct" : "wrong";
      delete session.drafts[item.qid];
      this.persistActiveSession();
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
      "标记为已掌握？",
      "这道题会移出错题本且不再安排复习；已经提交的作答记录会保留。",
      "标记已掌握",
      () => {
        void this.run(async () => {
          const currentSession = this.reviewSession;
          const currentItem = this.currentReviewSessionItem();
          if (!currentSession || !currentItem || currentSession.submitted) return;
          await this.store.markMastered(currentItem.qid);
          currentSession.outcomes[currentItem.qid] = "mastered";
          delete currentSession.drafts[currentItem.qid];
          this.persistActiveSession();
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
        });
      },
    ).open();
  }

  private finishReviewSession(nextTab: MainTab = "home"): void {
    const session = this.reviewSession;
    if (!session) {
      this.activeTab = nextTab;
      this.render();
      return;
    }
    void this.run(async () => {
      await this.commitFinishedSession(session, nextTab);
    }).finally(() => this.scrollReviewToTop());
  }

  /** 结束本轮的唯一落点：先出汇总、再按现有 completeRound 记录；未处理任何题时不进空汇总。 */
  private async commitFinishedSession(session: ReviewSessionState, nextTab: MainTab = "home"): Promise<void> {
    const summary = sessionSummary(session);
    const wrongItems = wrongRetryItems(this.state, session);
    this.reviewSession = null;
    this.pausedSession = null;
    this.clearSessionStorage();
    if (summary.processed > 0) {
      this.reviewSummary = { summary, wrongItems };
      this.activeTab = "home";
    } else {
      this.reviewSummary = null;
      this.activeTab = nextTab;
    }
    const round = await this.store.completeRound();
    if (round) new Notice(`本轮已记录：${round.answered} 题，答对 ${round.correct}`);
  }

  private renderReviewSummary(): void {
    if (!this.bodyEl || !this.reviewSummary) return;
    const { summary, wrongItems } = this.reviewSummary;
    const cells = [
      { label: "答对", value: summary.correct },
      { label: "答错", value: summary.wrong },
      { label: "跳过", value: summary.skipped },
      { label: "已掌握", value: summary.mastered },
    ].map((cell) => `<div class="mn-summary-cell"><strong>${cell.value}</strong><span>${cell.label}</span></div>`).join("");
    const note = summary.remaining > 0
      ? `<p class="mn-summary-note">还有 ${summary.remaining} 题未处理，仍在今日复习里。</p>`
      : `<p class="mn-summary-note">本轮题目已全部处理。</p>`;
    const actions = wrongItems.length > 0
      ? `${actionButton({ label: `错题再练一遍（${wrongItems.length} 题）`, variant: "primary", attrs: "data-summary-retry" })}${actionButton({ label: "返回今日复习", variant: "subtle", attrs: "data-summary-home" })}`
      : actionButton({ label: "返回今日复习", variant: "primary", attrs: "data-summary-home" });
    this.bodyEl.innerHTML = `
      <div class="mn-review-summary">
        ${collapsibleCard({
          id: "review-summary",
          title: "本轮完成",
          collapsed: this.collapsedCards.has("review-summary"),
          className: "mn-summary-card",
          body: `<div class="mn-summary-grid">${cells}</div>${note}<div class="mn-summary-actions">${actions}</div>`,
        })}
      </div>
    `;
    this.bindOne("[data-summary-retry]", "click", () => this.startReviewSubset(wrongItems));
    this.bindOne("[data-summary-home]", "click", () => {
      this.reviewSummary = null;
      this.activeTab = "home";
      this.render();
    });
    this.renderScanError();
  }

  /** 今日复习：4 张状态筛选卡 + 题干搜索 + 标签筛选 + 开始复习 + 待复习列表。 */
  private renderHome(): void {
    if (!this.bodyEl) return;
    const today = todayString();
    const counts = queueCounts(this.state);
    const tags = [...new Set(this.state.questions.flatMap((question) => question.tags))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const rows = filterQueueRows(this.state, this.bankStatus, this.bankTag, this.bankQuery);
    const queueItems = itemsForRows(this.state, rows);
    const startCount = this.bankStatus === "mastered" ? 0 : queueItems.length;
    const canStart = startCount > 0;
    const startAttrs = canStart ? "data-home-primary" : "data-home-primary disabled";
    const listEmpty = this.bankQuery.trim()
      ? emptyState("没有匹配的错题", "换个关键词，或清空搜索查看当前列表。", actionButton({ label: "清空搜索", variant: "subtle", size: "sm", attrs: "data-home-search-clear" }))
      : `<div class="mn-side-empty mn-padded">${this.bankStatus === "mastered" ? "还没有已掌握的题。" : "当前筛选下没有待复习题。"}</div>`;
    const paused = this.pausedSession;
    const pausedSummary = paused ? sessionSummary(paused) : null;
    const resumeCard = paused && pausedSummary
      ? collapsibleCard({
          id: "home-resume",
          title: "继续上次复习",
          collapsed: this.collapsedCards.has("home-resume"),
          className: "mn-resume-card",
          body: `<div class="mn-resume-body"><p class="mn-resume-copy">第 ${paused.index + 1} / ${paused.items.length} 题，已答对 ${pausedSummary.correct} 题，答错 ${pausedSummary.wrong} 题，跳过 ${pausedSummary.skipped} 题</p><div class="mn-resume-actions">${actionButton({ label: `继续复习（第 ${paused.index + 1} / ${paused.items.length} 题）`, variant: "primary", attrs: "data-home-resume" })}${actionButton({ label: "放弃本轮", variant: "subtle", attrs: "data-home-discard" })}</div></div>`,
        })
      : "";

    this.bodyEl.innerHTML = `
      <div class="mn-home">
        <div class="mn-stat-grid">
          <button class="mn-stat-btn ${this.bankStatus === "review" ? "is-active" : ""}" type="button" data-bank-card="review"><span class="mn-stat-content"><strong>${counts.review}</strong><span class="mn-stat-label">待复习</span></span></button>
          <button class="mn-stat-btn ${this.bankStatus === "scheduled" ? "is-active" : ""}" type="button" data-bank-card="scheduled"><span class="mn-stat-content"><strong>${counts.scheduled}</strong><span class="mn-stat-label">巩固中</span></span></button>
          <button class="mn-stat-btn ${this.bankStatus === "leech" ? "is-active" : ""}" type="button" data-bank-card="leech"><span class="mn-stat-content"><strong>${counts.leech}</strong><span class="mn-stat-label">反复错</span></span></button>
          <button class="mn-stat-btn ${this.bankStatus === "mastered" ? "is-active" : ""}" type="button" data-bank-card="mastered"><span class="mn-stat-content"><strong>${counts.mastered}</strong><span class="mn-stat-label">已掌握</span></span></button>
        </div>
        ${resumeCard}
        ${collapsibleCard({
          id: "home-bank",
          title: "待复习列表",
          collapsed: this.collapsedCards.has("home-bank"),
          className: "mn-bank-list-card",
          actions: `${this.dropdownHtml({
            id: "mn-bank-tag",
            label: "按标签筛选",
            value: this.bankTag,
            options: [{ value: "all", label: "全部标签" }, ...tags.map((tag) => ({ value: tag, label: tag }))],
            className: "mn-tag-dropdown",
            align: "right",
            searchable: true,
          })}${actionButton({ label: `开始复习（${startCount} 题）`, variant: this.pausedSession ? "subtle" : "primary", size: "sm", icon: "play", attrs: startAttrs })}`,
          body: `<div class="mn-bank-search-row">${searchBox({
            attrs: "data-home-search",
            value: this.bankQuery,
            placeholder: "搜索题干",
            ariaLabel: "搜索待复习题目",
            className: "mn-bank-search",
          })}</div><div class="mn-bank-list mn-task-list">${rows.length ? rows.map(({ card, question }) => {
            const links = this.linksForQuestion(card.qid);
            const link = links[0];
            const paper = this.state.papers.find((item) => item.id === link?.paper_id);
            const overdue = card.in_notebook ? Math.max(0, diffDays(today, card.schedule.due_date)) : 0;
            return taskRow({
              className: "mn-bank-row",
              leading: `<span class="mn-task-index">${question.question_no}</span>`,
              title: `<button class="mn-question-link" type="button" data-question-detail="${card.qid}" data-question-link-count="${links.length}">${escapeHtml(questionDisplayTitle(question.stem))}</button>`,
              pills: overdue ? `<span class="mn-task-due is-overdue">逾期 ${overdue} 天</span>` : "",
              actions: `${iconButton({ icon: "history", label: "作答记录", size: "sm", attrs: `data-history="${card.qid}"` })}${iconButton({ icon: "notebook-pen", label: "去错题本", size: "sm", attrs: `data-go-notebook="${link?.paper_id || ""}|${card.qid}"` })}`,
              meta: `${escapeHtml(paper?.title || "暂无关联卷子")}，到期 ${escapeHtml(card.schedule.due_date)}`,
            });
          }).join("") : listEmpty}</div>`,
        })}
      </div>
    `;
    this.bindOne("[data-home-resume]", "click", () => this.resumeReviewSession());
    this.bindOne("[data-home-discard]", "click", () => this.confirmDiscardPausedSession());
    this.bindOne("[data-home-primary]", "click", () => {
      if (!canStart) return;
      this.startReviewSession(queueItems);
    });
    this.bind("[data-bank-card]", "click", (element) => {
      this.bankStatus = (element.dataset.bankCard || "review") as QueueFilter;
      this.renderHome();
    });
    this.bindDropdown("mn-bank-tag", (value) => {
      this.bankTag = value;
      this.renderHome();
    });
    this.bind("[data-home-search]", "input", (element) => {
      const input = element as HTMLInputElement;
      const caret = input.selectionStart;
      this.bankQuery = input.value;
      this.renderHome();
      const next = this.bodyEl?.querySelector<HTMLInputElement>("[data-home-search]");
      if (next) {
        next.focus();
        const position = caret ?? next.value.length;
        next.setSelectionRange(position, position);
      }
    });
    this.bind("[data-home-search-clear]", "click", () => {
      this.bankQuery = "";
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
      new QuestionHistoryModal(this.app, this.state, qid, (paperId, questionId) => this.jumpToNotebook(paperId, questionId)).open();
    });
    this.renderScanError();
  }

  /** 题目详情统一入口：既可从详情返回原卷，也可直接练这一题。 */
  private openQuestionDetail(qid: string): void {
    if (!qid) return;
    new QuestionDetailModal(this.app, this.state, {
      questionId: qid,
      onOpenPaper: (paperId, questionId) => this.jumpToNotebook(paperId, questionId),
      onStartPractice: (questionId) => {
        const item = reviewItemForQuestion(this.state, questionId);
        if (item) this.startReviewSubset([item]);
      },
    }).open();
  }

  private setImportStep(step: 1 | 2 | 3): void {
    const parsed = parseBatchInput(this.importText);
    if (step > 1 && (!parsed.items.length || Boolean(parsed.error))) return;
    if (step === 3 && parsed.items.some((item) => !item.answer.trim())) return;
    this.importStep = step;
    this.renderImport();
  }

  private async loadMarkdownFile(file: TFile): Promise<void> {
    try {
      const content = await this.app.vault.read(file);
      this.importText = content;
      this.importTitle = file.basename;
      this.importSourcePath = file.path;
      this.importFormat = "text";
      this.importDirty = true;
      this.importStep = 1;
      this.renderImport();
      const parsed = parseBatchInput(content);
      if (!parsed.items.length) new Notice(`未在 ${file.path} 中找到可导入的 Q1 题目结构`, 6000);
    } catch (error) {
      new Notice(`读取 Markdown 失败：${error instanceof Error ? error.message : String(error)}`, 7000);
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
      new Notice("请先在库里选中要导入的 Markdown 卷子，再点击读取选中的文件", 6000);
      return;
    }
    await this.loadMarkdownFile(file);
  }

  private async createPaperDraftFromTemplate(): Promise<void> {
    await this.run(async () => {
      const title = this.importTitle.trim() || `新建卷-${todayString()}`;
      const file = await this.store.createPaperDraft(title);
      this.importTitle = file.basename;
      this.importText = "";
      this.importSourcePath = file.path;
      this.importDirty = false;
      this.importStep = 1;
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.openFile(file);
      new Notice(`已按原卷模板创建 ${file.path}。填写题目后回到错题本，点击“读取选中的文件”继续导入。`, 7000);
    });
  }

  private async run(operation: () => Promise<void>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.rootEl?.classList.add("mn-is-busy");
    try {
      await operation();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : String(error), 7000);
    } finally {
      this.busy = false;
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

  private linksForQuestion(qid: string): PaperLink[] {
    return this.state.paper_links.filter((link) => link.qid === qid);
  }

  private currentPaper(): Paper | undefined {
    return this.state.papers.find((paper) => paper.id === this.selectedPaperId) || this.state.papers[0];
  }

  private selectedEntries(): Array<{ link: PaperLink; question: Question; card: Card }> {
    const paper = this.currentPaper();
    if (!paper) return [];
    return this.linksForPaper(paper.id).flatMap((link) => {
      const question = this.question(link.qid);
      const card = this.card(link.qid);
      return question && card ? [{ link, question, card }] : [];
    });
  }

  private async openMarkdown(path: string, heading = ""): Promise<void> {
    try {
      await this.app.workspace.openLinkText(`${withoutMd(path)}${heading ? `#${heading}` : ""}`, "", false);
    } catch (error) {
      new Notice(`打开笔记失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private jumpToNotebook(paperId: string, qid = ""): void {
    this.selectedPaperId = paperId;
    this.vaultPaperId = paperId || this.vaultPaperId;
    this.pulseQid = qid;
    // 已消除 / 巩固中的题在折叠区里，跳转时先展开，才能滚动定位到它。
    if (qid && this.state.cards.some((entry) => entry.qid === qid && !entry.in_notebook)) {
      this.collapsedCards.delete("notebook-cleared");
      this.saveCollapsedCards();
    }
    this.activeTab = "notebook";
    this.render();
    if (qid) {
      window.setTimeout(() => {
        const target = Array.from(this.bodyEl?.querySelectorAll<HTMLElement>("[data-notebook-qid]") || [])
          .find((element) => element.dataset.notebookQid === qid);
        target?.scrollIntoView({ behavior: "smooth", block: "center" });
        window.setTimeout(() => {
          this.pulseQid = "";
          target?.classList.remove("mn-pulse");
        }, 1500);
      }, 50);
    }
  }

  private importRows(parsed: ParseResult): Array<{
    item: ParseResult["items"][number];
    existing: Question | null;
    result: ReturnType<typeof gradeAnswer> | null;
  }> {
    const seen = new Map<string, Question>();
    return parsed.items.map((item) => {
      const key = stemKey(item.stem);
      const existing = this.state.questions.find((question) => question.stem_key === key) || seen.get(key) || null;
      if (!existing) {
        seen.set(key, {
          qid: "new",
          question_no: 0,
          title: "",
          type: item.type,
          stem: item.stem,
          stem_key: key,
          options: item.options,
          answer: item.answer,
          explain: item.explain,
          tags: item.tags,
        });
      }
      return {
        item,
        existing,
        result: item.student_answer ? gradeAnswer(item, item.student_answer) : null,
      };
    });
  }

  private importPreviewHtml(parsed: ParseResult): string {
    const rows = this.importRows(parsed);
    return `
      ${dataTable({
        columns: [
          { key: "order", label: TABLE_LABELS.order, width: "44px", mono: true, align: "right" },
          { key: "type", label: TABLE_LABELS.type, width: "84px" },
          { key: "stem", label: TABLE_LABELS.stem, cellClass: "mn-stem-cell", titleKey: "stemTitle" },
          { key: "answer", label: TABLE_LABELS.answer, width: "96px", mono: true },
          { key: "responded", label: TABLE_LABELS.responded, width: "96px", mono: true, cellClass: "mn-accent-text" },
          { key: "result", label: TABLE_LABELS.result, width: "92px" },
          { key: "pool", label: TABLE_LABELS.pool, width: "104px" },
        ],
        rows: rows.map(({ item, existing, result }) => ({
          order: String(item.order),
          type: `<span class="mn-pill">${typeLabel(item.type)}</span>`,
          stem: escapeHtml(item.stem),
          stemTitle: escapeHtml(item.stem),
          answer: escapeHtml(item.answer || "—"),
          responded: escapeHtml(item.student_answer || "—"),
          result: !result ? '<span class="mn-pill">暂存</span>' : resultStatus(result.ok),
          pool: existing ? `<span class="mn-pill" title="沿用已有题目的错题状态">${existing.qid === "new" ? "复用本批" : "复用已有"}</span>` : '<span class="mn-pill">新题</span>',
        })),
        empty: "粘贴内容后在此实时预览",
      })}
    `;
  }

  private renderImport(): void {
    if (!this.bodyEl) return;
    const parsed = parseBatchInput(this.importText);
    const rows = this.importRows(parsed);
    const newCount = rows.filter((row) => !row.existing).length;
    const wrongCount = rows.filter((row) => row.result && !row.result.ok).length;
    const missingAnswerCount = parsed.items.filter((item) => !item.answer.trim()).length;
    const hasValidItems = parsed.items.length > 0 && !parsed.error;
    const formatLabel = parsed.format === "JSON" ? "JSON" : parsed.format === "PIPE" ? "逐行文本" : parsed.format === "MARKDOWN" ? "Markdown" : "等待输入";
    const stepLabels = ["准备内容", "检查解析", "确认导入"];
    const stepper = stepLabels.map((label, index) => {
      const step = index + 1;
      const state = step === this.importStep ? "is-current" : step < this.importStep ? "is-complete" : "";
      const disabled = (step > 1 && !hasValidItems) || (step === 3 && missingAnswerCount > 0);
      return `<button class="mn-import-step ${state}" type="button" data-import-step="${step}" ${disabled ? "disabled" : ""}><span>${step}</span><strong>${label}</strong></button>`;
    }).join('<span class="mn-import-step-divider" aria-hidden="true"></span>');
    const isJsonFormat = this.importFormat === "json";
    const formatHint = isJsonFormat
      ? "JSON：题目数组，字段 stem、options、answer、student_answer、explain、tags"
      : "纯文本：每行一题，题干 | 选项（; 分隔） | 标答 | 学生作答 | 解析 | 标签";
    const inputPlaceholder = isJsonFormat
      ? '粘贴 JSON 数组，例如 [{ "stem": "…", "options": ["A. …"], "answer": "…" }]'
      : "每行一题，各列用 | 分隔";
    const prepareContent = `
      <div class="mn-import-editor-bar">
        <div class="mn-import-editor-left">
          <div class="mn-format-switch" role="group" aria-label="输入格式">
            <button class="mn-format-option${isJsonFormat ? "" : " is-active"}" type="button" aria-pressed="${isJsonFormat ? "false" : "true"}" data-import-format="text">纯文本</button>
            <button class="mn-format-option${isJsonFormat ? " is-active" : ""}" type="button" aria-pressed="${isJsonFormat ? "true" : "false"}" data-import-format="json">JSON</button>
          </div>
          <label class="mn-import-format-hint" for="mn-import-raw">${escapeHtml(formatHint)}</label>
        </div>
        <div class="mn-button-row">
          ${actionButton({ label: "填入示例", variant: "subtle", size: "sm", attrs: 'id="mn-sample-fill"' })}
          ${actionButton({ label: "清空内容", variant: "subtle", size: "sm", attrs: 'id="mn-import-clear"' })}
        </div>
      </div>
      <textarea id="mn-import-raw" class="mn-import-input" rows="8" spellcheck="false" placeholder="${escapeHtml(inputPlaceholder)}">${escapeHtml(this.importText)}</textarea>
      ${parsed.error ? `<div class="mn-inline-error">${escapeHtml(parsed.error)}</div>` : ""}
      <div id="mn-import-live-status" class="mn-import-live-status${parsed.items.length || parsed.warnings.length ? "" : " is-empty"}"><span>${formatLabel}</span><strong>${parsed.items.length ? `已识别 ${parsed.items.length} 题` : ""}</strong>${parsed.warnings.length ? `<em>${escapeHtml(parsed.warnings.join("；"))}</em>` : ""}</div>
      <div class="mn-import-actions">${actionButton({ label: "检查解析", variant: "primary", attrs: `id="mn-import-check"${!hasValidItems ? " disabled" : ""}` })}</div>
    `;
    const previewContent = `
      <div class="mn-import-step-heading"><div><h2>检查解析结果</h2></div></div>
      <div id="mn-import-preview">${this.importPreviewHtml(parsed)}</div>
      ${missingAnswerCount ? `<div class="mn-import-notice mn-import-notice-warning">有 ${missingAnswerCount} 题缺少标准答案，补齐后才能导入。</div>` : ""}
      <div class="mn-import-actions">${actionButton({ label: "返回修改", variant: "subtle", attrs: 'id="mn-import-edit"' })}${actionButton({ label: "进入确认", variant: "primary", attrs: `id="mn-import-confirm"${missingAnswerCount ? " disabled" : ""}` })}</div>
    `;
    const confirmContent = `
      <div class="mn-import-step-heading"><div><h2>确认导入</h2></div></div>
      <div class="mn-import-confirm-card">
        <div class="mn-import-confirm-title"><strong>${escapeHtml(this.importTitle.trim() || "未命名卷子")}</strong></div>
        <div class="mn-import-confirm-grid">
          <div><span>题目总数</span><strong>${rows.length}</strong></div>
          <div><span>新增题目</span><strong>${newCount}</strong></div>
          <div><span>首做错题</span><strong>${wrongCount}</strong></div>
        </div>
      </div>
      ${parsed.warnings.length ? `<div class="mn-import-notice">解析提示：${escapeHtml(parsed.warnings.join("；"))}</div>` : ""}
      <div class="mn-import-actions">${actionButton({ label: "返回检查解析", variant: "subtle", attrs: 'id="mn-import-review"' })}${actionButton({ label: "导入卷子", variant: "primary", attrs: `id="mn-import-commit"${!hasValidItems || missingAnswerCount ? " disabled" : ""}` })}</div>
    `;
    const stepContent = this.importStep === 1 ? prepareContent : this.importStep === 2 ? previewContent : confirmContent;
    const importControls = this.importStep === 1 ? `
            <div class="mn-card-toolbar">
              <label class="mn-title-field"><span>卷子标题</span><input id="mn-import-title" type="text" value="${escapeHtml(this.importTitle)}" maxlength="100" /></label>
            </div>
            <div class="mn-import-markdown-source">
              <div class="mn-import-source-actions">
                ${actionButton({ label: "从原卷模板新建", variant: "subtle", attrs: 'id="mn-import-create-paper"' })}
                ${actionButton({ label: "读取选中的文件", variant: "subtle", attrs: 'id="mn-import-current"' })}
              </div>
            </div>` : "";
    this.bodyEl.innerHTML = `
      <div class="mn-import-layout">
        <div class="mn-stack">
          ${collapsibleCard({
            id: "import-card",
            title: "导入卷子",
            collapsed: this.collapsedCards.has("import-card"),
            className: "mn-import-card",
            body: `<div class="mn-import-stepper" aria-label="导入进度">${stepper}</div>${importControls}<div class="mn-import-step-content">${stepContent}</div>`,
          })}
        </div>
        <aside class="mn-stack">
          ${collapsibleCard({
            id: "import-papers",
            title: "已导入卷子",
            collapsed: this.collapsedCards.has("import-papers"),
            className: "mn-side-card",
            body: `<div class="mn-paper-list">${this.state.papers.length ? [...this.state.papers].reverse().map((paper) => {
              const count = this.linksForPaper(paper.id).filter((link) => this.card(link.qid)?.in_notebook).length;
              return paperListItem(paper, this.linksForPaper(paper.id).length, count);
            }).join("") : '<div class="mn-side-empty">还没有卷子，从左侧导入第一份。</div>'}</div>`,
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
      this.importDirty = true;
      if (this.importTimer !== null) window.clearTimeout(this.importTimer);
      this.importTimer = window.setTimeout(() => {
        const latest = parseBatchInput(this.importText);
        const status = this.bodyEl?.querySelector("#mn-import-live-status");
        if (status) {
          const latestFormat = latest.format === "JSON" ? "JSON" : latest.format === "PIPE" ? "逐行文本" : latest.format === "MARKDOWN" ? "Markdown" : "等待输入";
          status.className = `mn-import-live-status${latest.items.length || latest.warnings.length ? "" : " is-empty"}`;
        status.innerHTML = `<span>${latestFormat}</span><strong>${latest.items.length ? `已识别 ${latest.items.length} 题` : ""}</strong>${latest.warnings.length ? `<em>${escapeHtml(latest.warnings.join("；"))}</em>` : ""}`;
        }
        const check = this.bodyEl?.querySelector<HTMLButtonElement>("#mn-import-check");
        if (check) check.disabled = !latest.items.length || Boolean(latest.error);
      }, 100);
    });
    this.bind("[data-import-step]", "click", (element) => this.setImportStep(Number(element.dataset.importStep) as 1 | 2 | 3));
    this.bindOne("#mn-import-check", "click", () => this.setImportStep(2));
    this.bindOne("#mn-import-edit", "click", () => this.setImportStep(1));
    this.bindOne("#mn-import-confirm", "click", () => this.setImportStep(3));
    this.bindOne("#mn-import-review", "click", () => this.setImportStep(2));
    this.bindOne("#mn-import-create-paper", "click", () => void this.createPaperDraftFromTemplate());
    this.bindOne("#mn-import-current", "click", () => void this.loadCurrentMarkdown());
    this.bind("[data-import-format]", "click", (element) => {
      const next = element.dataset.importFormat === "json" ? "json" : "text";
      if (next === this.importFormat) return;
      this.importFormat = next;
      this.renderImport();
    });
    this.bindOne("#mn-sample-fill", "click", () => {
      if (this.importFormat === "json") {
        this.replaceImportDraft(SAMPLE_JSON, `示例题集-${todayString()}`, "json");
      } else {
        this.replaceImportDraft(SAMPLE_PIPE, `示例卷-${todayString()}`, "text");
      }
    });
    this.bindOne("#mn-import-clear", "click", () => this.clearImportDraft());
    this.bindOne("#mn-import-commit", "click", () => {
      const latest = parseBatchInput(this.importText);
      if (!latest.items.length || latest.error) return;
      void this.run(async () => {
        const result = await this.store.importPaper(this.importTitle, latest.items, this.importSourcePath);
        this.selectedPaperId = result.paper.id;
        this.vaultPaperId = result.paper.id;
        this.importText = "";
        this.importSourcePath = "";
        this.importFormat = "text";
        this.importDirty = false;
        this.activeTab = "notebook";
        new Notice(`导入完成：新题 ${result.added}，复用 ${result.reused}，首做错题 ${result.wrong}${result.skipped ? `，同批重复跳过 ${result.skipped}` : ""}`);
      });
    });
    this.bind("[data-open-paper]", "click", (element) => this.jumpToNotebook(element.dataset.openPaper || ""));
    this.renderScanError();
  }

  private notebookCardHtml(entry: { link: PaperLink; question: Question; card: Card }, _paper: Paper): string {
    const { link, question, card } = entry;
    const answer = this.draftAnswers.get(question.qid) || "";
    const open = this.answerOpenQids.has(question.qid);
    const answerField = question.type === "single_choice"
      ? `<div class="mn-options">${question.options.map((option) => {
          const choice = option.trim().charAt(0).toUpperCase();
          const optionText = option.replace(/^[A-Z][.、)]\s*/i, "");
          return `<label class="mn-option ${answer === choice ? "is-selected" : ""}"><input type="radio" name="mn-answer-${question.qid}" value="${escapeHtml(choice)}" data-answer="${question.qid}" ${answer === choice ? "checked" : ""}><span class="mn-option-letter">${choice}</span><span class="mn-option-copy">${escapeHtml(optionText)}</span></label>`;
        }).join("")}</div>`
      : `<input class="mn-text-answer" type="text" data-answer="${question.qid}" value="${escapeHtml(answer)}" placeholder="${question.type === "spelling" ? "输入正确拼写" : "在这里输入答案"}" autocomplete="off">`;
    const tags = [
      ...question.tags.map((tag) => `<span class="mn-tag">${escapeHtml(tag)}</span>`),
      card.last_student_answer ? `<span class="mn-tag">上次作答 ${escapeHtml(displayAnswer(card.last_student_answer))}</span>` : "",
    ].filter(Boolean).join("");
    return `
      <article class="mn-question-card ${open ? "is-answer-open" : ""} ${this.pulseQid === question.qid ? "mn-pulse" : ""}" data-notebook-qid="${question.qid}">
        <div class="mn-question-head">
          <div class="mn-question-heading"><span class="mn-qid">第 ${link.order} 题</span><span class="mn-question-type">${typeLabel(question.type)}</span></div>
          <div class="mn-button-row">${iconButton({ icon: "file-text", label: "查看原卷", title: `打开原卷并定位到第 ${link.order} 题`, attrs: `data-source-heading="${escapeHtml(questionHeading(link.order, question))}"` })}${iconButton({ icon: "history", label: "作答记录", attrs: `data-history="${question.qid}"` })}</div>
        </div>
        <div class="mn-question-body">
          <p class="mn-stem-text">${escapeHtml(question.stem)}</p>
          ${tags ? `<div class="mn-tag-row">${tags}</div>` : ""}
        </div>
        <div class="mn-answer-field">${answerField}</div>
        <div class="mn-answer-panel">
          <div class="mn-answer-head"><span class="mn-answer-badge">正确答案：${escapeHtml(displayAnswer(question.answer))}</span></div>
          <p>${escapeHtml(question.explain || "暂无解析")}</p>
        </div>
        <div class="mn-judge-row">
          ${linkButton({ label: open ? "收起标答" : "查看标答", icon: open ? "eye-off" : "eye", className: "mn-answer-toggle", attrs: `data-answer-toggle="${question.qid}" aria-expanded="${open ? "true" : "false"}"` })}
          <div class="mn-judge-actions">${actionButton({ label: "标记答对", variant: "subtle", className: "mn-correct-button", attrs: `data-manual-judge="${question.qid}|true"` })}${actionButton({ label: "标记答错", variant: "subtle", className: "mn-wrong-button", attrs: `data-manual-judge="${question.qid}|false"` })}${actionButton({ label: "提交答案", variant: "primary", attrs: `data-auto-judge="${question.qid}"` })}</div>
        </div>
      </article>
    `;
  }

  private renderNotebook(): void {
    if (!this.bodyEl) return;
    const paper = this.currentPaper();
    if (!paper) {
      this.bodyEl.innerHTML = emptyState("还没有卷子", "", actionButton({ label: "去导入卷子", variant: "primary", attrs: "data-go-import" }));
      this.bindOne("[data-go-import]", "click", () => this.requestTab("import"));
      this.renderScanError();
      return;
    }
    this.selectedPaperId = paper.id;
    const entries = this.selectedEntries();
    const active = entries.filter((entry) => entry.card.in_notebook);
    const cleared = entries.filter((entry) => !entry.card.in_notebook);
    const clearedCollapsed = this.collapsedCards.has("notebook-cleared");
    this.bodyEl.innerHTML = `
      <div class="mn-notebook-head">
        <div class="mn-notebook-title-group">
          <button class="mn-back-button" type="button" id="mn-go-bank" aria-label="返回今日复习" title="返回今日复习"><span data-icon="arrow-left" aria-hidden="true"></span></button>
          ${this.dropdownHtml({
            id: "mn-notebook-paper",
            label: "选择卷子",
            value: paper.id,
            options: this.state.papers.map((item) => ({ value: item.id, label: `${item.title} 错题本` })),
            className: "mn-paper-dropdown",
            triggerClass: "mn-paper-trigger",
          })}
          <span class="mn-page-meta">共 ${entries.length} 题，剩 ${active.length} 题待消除</span>
        </div>
        <div class="mn-notebook-actions">
          ${iconButton({ icon: "file-text", label: "原卷", title: "打开原卷 Markdown", attrs: 'id="mn-open-source"' })}
          ${iconButton({ icon: "notebook-pen", label: "错题本笔记", title: "打开随卷错题本 Markdown", attrs: 'id="mn-open-notebook-md"' })}
        </div>
      </div>
      <div class="mn-notebook-list">${active.length ? active.map((entry) => this.notebookCardHtml(entry, paper)).join("") : emptyState("本卷没有待做错题", "")}</div>
      ${cleared.length ? collapsibleCard({
        id: "notebook-cleared",
        title: `已消除 / 巩固中<span class="mn-tag">${cleared.length}</span>`,
        collapsed: clearedCollapsed,
        className: "mn-cleared",
        body: cleared.map(({ link, question, card }) => `<div class="mn-cleared-row ${this.pulseQid === question.qid ? "mn-pulse" : ""}" data-notebook-qid="${question.qid}"><div class="mn-cleared-info"><div class="mn-cleared-line"><span class="mn-cleared-name">${escapeHtml(questionDisplayTitle(question.stem))}</span>${statusPill(liveStatus(card, todayString()))}</div><div class="mn-cleared-meta"><span class="mn-mono">${card.status === "mastered" ? "已掌握" : `到期 ${escapeHtml(card.schedule.due_date)}`}</span></div></div><div class="mn-button-row">${iconButton({ icon: "file-text", label: "查看原卷", title: `打开原卷并定位到第 ${link.order} 题`, attrs: `data-source-heading="${escapeHtml(questionHeading(link.order, question))}"` })}${iconButton({ icon: "history", label: "作答记录", attrs: `data-history="${question.qid}"` })}</div></div>`).join(""),
      }) : ""}
    `;
    this.bindDropdown("mn-notebook-paper", (value) => {
      this.selectedPaperId = value;
      this.vaultPaperId = value;
      this.render();
    });
    this.bindOne("#mn-open-source", "click", () => void this.openMarkdown(paper.path));
    this.bindOne("#mn-open-notebook-md", "click", () => void this.openMarkdown(paper.nb_path));
    this.bindOne("#mn-go-bank", "click", () => this.requestTab("home"));
    this.bind("[data-answer-toggle]", "click", (element) => {
      const qid = element.dataset.answerToggle || "";
      const open = !this.answerOpenQids.has(qid);
      if (open) this.answerOpenQids.add(qid);
      else this.answerOpenQids.delete(qid);
      element.closest<HTMLElement>(".mn-question-card")?.classList.toggle("is-answer-open", open);
      element.setAttribute("aria-expanded", String(open));
      element.innerHTML = `<span data-icon="${open ? "eye-off" : "eye"}" aria-hidden="true"></span><span>${open ? "收起标答" : "查看标答"}</span>`;
      this.hydrateIcons();
    });
    this.bind("[data-source-heading]", "click", (element) => void this.openMarkdown(paper.path, element.dataset.sourceHeading || ""));
    this.bind("[data-history]", "click", (element) => {
      const qid = element.dataset.history || "";
      new QuestionHistoryModal(this.app, this.state, qid, (paperId, questionId) => this.jumpToNotebook(paperId, questionId)).open();
    });
    this.bind("[data-answer]", "input", (element) => {
      const input = element as HTMLInputElement;
      if (input.type === "radio" && !input.checked) return;
      this.draftAnswers.set(input.dataset.answer || "", input.value);
      if (input.type === "radio") {
        this.bodyEl?.querySelectorAll(`input[name="${input.name}"]`).forEach((radio) => {
          radio.closest(".mn-option")?.classList.toggle("is-selected", (radio as HTMLInputElement).checked);
        });
      }
    });
    this.bind("[data-auto-judge]", "click", (element) => {
      const qid = element.dataset.autoJudge || "";
      const question = this.question(qid);
      if (!question) return;
      const answer = (this.draftAnswers.get(qid) || "").trim();
      if (!answer) {
        new Notice("请先作答，或使用右侧独立勾判");
        return;
      }
      const result = gradeAnswer(question, answer);
      void this.run(async () => {
        await this.store.judge(qid, paper.id, result.ok, answer, "auto");
        this.draftAnswers.delete(qid);
        new Notice(result.ok ? "答对，已消除并安排巩固" : "答错，已保留并更新复习排期");
      });
    });
    this.bind("[data-manual-judge]", "click", (element) => {
      const [qid, correctText] = (element.dataset.manualJudge || "").split("|");
      const isCorrect = correctText === "true";
      void this.run(async () => {
        await this.store.judge(qid, paper.id, isCorrect, isCorrect ? "[独立勾对]" : "[独立勾错]", "manual_mark");
        this.draftAnswers.delete(qid);
        new Notice(isCorrect ? "已勾对并消除" : "已勾错并保留");
      });
    });
    this.renderScanError();
  }

  private overviewCard(stats: RangeStats, series: DayPoint[]): string {
    const width = 660;
    const height = 148;
    const padLeft = 30;
    const padRight = 12;
    const padTop = 16;
    const padBottom = 24;
    const maxAttempts = Math.max(1, ...series.map((point) => point.attempts));
    const rawStep = Math.max(1, maxAttempts / 2);
    const stepPow = 10 ** Math.floor(Math.log10(rawStep));
    const stepFactor = [1, 2, 3, 4, 5, 6, 8, 10].find((factor) => factor * stepPow >= rawStep) || 10;
    const tickMax = stepFactor * stepPow * 2;
    const ticks = [0, tickMax / 2, tickMax];
    const slot = (width - padLeft - padRight) / Math.max(1, series.length);
    const barWidth = Math.max(4, Math.min(24, slot * 0.56));
    const py = (value: number): number => padTop + (1 - value / tickMax) * (height - padTop - padBottom);
    const barPath = (className: string, x: number, y: number, w: number, h: number): string => {
      if (h <= 0) return "";
      const r = Math.min(4, w / 2, h);
      return `<path class="${className}" d="M${x.toFixed(1)} ${(y + h).toFixed(1)} V${(y + r).toFixed(1)} Q${x.toFixed(1)} ${y.toFixed(1)} ${(x + r).toFixed(1)} ${y.toFixed(1)} H${(x + w - r).toFixed(1)} Q${(x + w).toFixed(1)} ${y.toFixed(1)} ${(x + w).toFixed(1)} ${(y + r).toFixed(1)} V${(y + h).toFixed(1)} Z"></path>`;
    };
    const bars = series
      .map((point, index) => {
        const x = padLeft + slot * index + (slot - barWidth) / 2;
        if (!point.attempts) return "";
        // 堆叠：底部答对、顶部答错，柱高仍是当天总量，红段就是当天错的那几题；只给最顶段加圆角。
        const baseline = py(0);
        const correctTop = py(point.correct);
        const totalTop = py(point.attempts);
        const correctHeight = baseline - correctTop;
        const wrongHeight = correctTop - totalTop;
        const correctBar = point.correct
          ? point.wrong
            ? `<rect class="mn-bar-correct" x="${x.toFixed(1)}" y="${correctTop.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${correctHeight.toFixed(1)}"></rect>`
            : barPath("mn-bar-correct", x, correctTop, barWidth, correctHeight)
          : "";
        const wrongBar = point.wrong ? barPath("mn-bar-wrong", x, totalTop, barWidth, wrongHeight) : "";
        return `<g><title>${point.date}：作答 ${point.attempts} 题，答对 ${point.correct}，答错 ${point.wrong}</title>${correctBar}${wrongBar}</g>`;
      })
      .join("");
    const labelIndexes = series.length <= 10
      ? series.map((_, index) => index)
      : [...new Set([0, Math.floor(series.length / 2), series.length - 1])];
    const xLabels = labelIndexes.map((index) => `<text class="mn-analysis-chart-label" x="${(padLeft + slot * index + slot / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle">${series[index].date.slice(5)}</text>`).join("");
    const dailyAverageNumber = stats.total ? Number((stats.total / stats.days).toFixed(1)) : 0;
    const dailyAverage = String(dailyAverageNumber);
    const meanY = py(dailyAverageNumber);
    const meanLabelY = Math.max(padTop + 10, meanY - 4);
    const gridLines = ticks.slice(1).map((value) => `<line class="mn-bar-grid" x1="${padLeft}" y1="${py(value)}" x2="${width - padRight}" y2="${py(value)}"></line>`).join("");
    const meanLine = stats.total
      ? `<line class="mn-bar-mean" x1="${padLeft}" y1="${meanY}" x2="${width - padRight}" y2="${meanY}"></line><text class="mn-analysis-chart-mean" x="${width - padRight}" y="${meanLabelY}" text-anchor="end">均值 ${dailyAverage}</text>`
      : "";
    const emptyOverlay = stats.total
      ? ""
      : `<div class="mn-chart-empty"><p>近 ${stats.days} 天还没有作答记录</p>${this.state.questions.length ? actionButton({ label: "去今日复习", variant: "subtle", attrs: "data-analysis-home" }) : actionButton({ label: "去导入卷子", variant: "subtle", attrs: "data-analysis-import" })}</div>`;
    const headActions = `<div class="mn-analysis-head-actions">
      <div class="mn-seg" role="group" aria-label="作答统计时间范围">${[7, 30, 90].map((days) => `<button type="button" class="mn-seg-btn ${this.analysisRange === days ? "is-active" : ""}" data-analysis-range="${days}" aria-pressed="${this.analysisRange === days}">近 ${days} 天</button>`).join("")}</div>
    </div>`;
    const chartLegend = `<div class="mn-chart-head"><div class="mn-area-legend"><span><i class="mn-area-key"></i>每日作答</span><span><i class="mn-area-key is-wrong"></i>错题</span></div></div>`;
    const body = `${chartLegend}
      <div class="mn-chart-wrap ${stats.total ? "" : "is-empty"}">
        <svg class="mn-bars-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="近 ${stats.days} 天每日作答与答错量">
          ${gridLines}
          <line class="mn-bar-axis" x1="${padLeft}" y1="${py(0)}" x2="${width - padRight}" y2="${py(0)}"></line>
          ${meanLine}
          ${bars}
          ${ticks.map((value) => `<text class="mn-analysis-chart-label" x="${padLeft - 6}" y="${py(value) + 4}" text-anchor="end">${value}</text>`).join("")}
          ${xLabels}
        </svg>
        ${emptyOverlay}
      </div>`;
    return collapsibleCard({
      id: "analysis-overview",
      title: "作答统计",
      collapsed: this.collapsedCards.has("analysis-overview"),
      className: "mn-overview-card",
      actions: headActions,
      body,
    });
  }

  private analysisTagCard(start: string, end: string): string {
    const allTags = tagStats(this.state, start, end)
      .filter((item) => !item.tag.startsWith("错因/"))
      .sort((left, right) => right.wrong - left.wrong || right.attempts - left.attempts || left.tag.localeCompare(right.tag, "zh-CN"));
    const maxWrong = Math.max(1, ...allTags.map((item) => item.wrong));
    const query = this.analysisTagQuery.trim().toLowerCase();
    const filtered = query ? allTags.filter((item) => item.tag.toLowerCase().includes(query)) : allTags;
    const pageSize = 5;
    const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.min(this.analysisTagPage, pageCount - 1);
    this.analysisTagPage = page;
    const tags = filtered.slice(page * pageSize, (page + 1) * pageSize);
    const tagLabel = (tag: string): string => {
      const parts = tag.split("/").filter(Boolean);
      const leaf = parts.pop() || tag;
      const prefix = parts.length ? `<span class="mn-analysis-tag-prefix">${escapeHtml(parts.join(" / "))} / </span>` : "";
      return `${prefix}<span class="mn-analysis-tag-leaf">${escapeHtml(leaf)}</span>`;
    };
    const list = tags.length
      ? tags.map((item, index) => {
        const practiceItems = tagQueueItems(this.state, item.tag);
        const priorityClass = !query && page === 0 && index < 3 ? " is-priority" : "";
        return `<div class="mn-analysis-tag-row${priorityClass}"><span class="mn-analysis-tag-name">${priorityClass ? '<span class="mn-analysis-tag-flag">优先</span>' : ""}${tagLabel(item.tag)}</span><span class="mn-analysis-tag-bar"><i style="width:${Math.round((item.wrong / maxWrong) * 100)}%"></i></span><span class="mn-analysis-tag-value">${item.wrong} 题</span>${actionButton({ label: `练这组 ${practiceItems.length} 题`, variant: "subtle", size: "sm", attrs: `data-analysis-tag-practice="${escapeHtml(item.tag)}"${practiceItems.length ? "" : " disabled"}` })}</div>`;
      }).join("")
      : `<div class="mn-side-empty mn-padded">${allTags.length ? "没有匹配的知识点标签。" : "本期还没有可分析的知识点错误。"}</div>`;
    const pager = filtered.length
      ? `<div class="mn-analysis-tag-pager"><span>${filtered.length > pageSize ? `第 ${page + 1} / ${pageCount} 页，共 ${filtered.length} 个标签` : `共 ${filtered.length} 个标签`}</span>${filtered.length > pageSize ? `<div class="mn-button-row">${actionButton({ label: "上一页", variant: "subtle", size: "sm", attrs: `data-analysis-tag-page="${page - 1}"${page === 0 ? " disabled" : ""}` })}${actionButton({ label: "下一页", variant: "subtle", size: "sm", attrs: `data-analysis-tag-page="${page + 1}"${page >= pageCount - 1 ? " disabled" : ""}` })}</div>` : ""}</div>`
      : "";
    const search = allTags.length > pageSize
      ? searchBox({ attrs: "data-analysis-tag-search", value: this.analysisTagQuery, placeholder: "搜索知识点标签", ariaLabel: "搜索薄弱知识点", className: "mn-analysis-tag-search" })
      : "";
    return collapsibleCard({
      id: "analysis-tags",
      title: "薄弱知识点",
      titleAttr: "支持搜索与翻页，按错题数排序",
      collapsed: this.collapsedCards.has("analysis-tags"),
      className: "mn-analysis-tag-card",
      actions: search,
      body: `<div class="mn-analysis-tag-list">${list}</div>${pager}`,
    });
  }

  private analysisPriorityBuckets(): { leeches: Card[]; returned: Card[] } {
    const today = todayString();
    const leeches = [...this.state.cards]
      .filter((card) => card.is_leech && card.status !== "mastered" && card.status !== "archived")
      .sort((left, right) => right.schedule.lapses - left.schedule.lapses);
    const returned = [...this.state.cards]
      .filter((card) => card.status !== "mastered" && card.status !== "archived" && card.schedule.phase === "right_consolidate"
        && (card.in_notebook || (card.status === "scheduled" && card.schedule.due_date <= today)))
      .sort((left, right) => left.schedule.due_date.localeCompare(right.schedule.due_date));
    return { leeches, returned };
  }

  /** 学习分析只放两类重点：反复做错的顽固题，以及以前答对过、巩固期到期回炉的题；全量复习入口归今日复习。 */
  private analysisActionCard(): string {
    const { leeches, returned } = this.analysisPriorityBuckets();
    const item = (card: Card, label: string, attr: string): string => {
      const question = this.question(card.qid);
      const link = this.linksForQuestion(card.qid)[0];
      if (!question || !link) return "";
      return taskRow({
        tag: "button",
        className: "mn-analysis-action-row",
        attrs: attr,
        leading: `<span class="mn-task-index">${question.question_no}</span>`,
        title: `<strong>${escapeHtml(questionDisplayTitle(question.stem))}</strong>`,
        meta: label,
      });
    };
    const today = todayString();
    const buckets = [
      {
        id: "leech" as const,
        label: "反复错",
        count: leeches.length,
        empty: "当前没有反复错的题。",
        practice: priorityQueueItems(this.state, "leech", today).length,
        rows: leeches.slice(0, 4).map((card) => item(card, `错 ${card.schedule.lapses} 次，${card.in_notebook ? "错题本内" : "巩固中"}`, `data-analysis-item="${escapeHtml(card.qid)}"`)).join(""),
      },
      {
        id: "returned" as const,
        label: "巩固到期",
        count: returned.length,
        empty: "当前没有到期的巩固题。",
        practice: priorityQueueItems(this.state, "returned", today).length,
        rows: returned.slice(0, 4).map((card) => item(card, `到期 ${escapeHtml(card.schedule.due_date)}`, `data-analysis-item="${escapeHtml(card.qid)}"`)).join(""),
      },
    ];
    const activeTab = this.analysisPriorityTab;
    const tabs = buckets.map((bucket) => {
      const active = bucket.id === activeTab;
      return `<button type="button" role="tab" class="mn-header-tab ${active ? "is-active" : ""}" id="mn-priority-tab-${bucket.id}" aria-selected="${active}" aria-controls="mn-priority-panel-${bucket.id}" data-priority-tab="${bucket.id}"><span>${bucket.label}</span><span class="mn-header-tab-count">${bucket.count}</span></button>`;
    }).join("");
    const panels = buckets.map((bucket) => {
      const active = bucket.id === activeTab;
      const practiceButton = actionButton({
        label: `练这组 ${bucket.practice} 题`,
        variant: "primary",
        size: "sm",
        attrs: `data-priority-practice="${bucket.id}"${bucket.practice ? "" : " disabled"}`,
      });
      return `<div class="mn-analysis-panel mn-task-list" role="tabpanel" id="mn-priority-panel-${bucket.id}" aria-labelledby="mn-priority-tab-${bucket.id}" data-priority-panel="${bucket.id}"${active ? "" : " hidden"}><div class="mn-analysis-panel-action">${practiceButton}<span class="mn-analysis-panel-count">共 ${bucket.count} 题</span></div>${bucket.rows || `<div class="mn-side-empty">${bucket.empty}</div>`}</div>`;
    }).join("");
    return collapsibleCard({
      id: "analysis-priority",
      title: "优先处理",
      collapsed: this.collapsedCards.has("analysis-priority"),
      variant: "tabs",
      className: "mn-analysis-action-card",
      headerExtra: `<div class="mn-header-tabs" role="tablist" aria-label="优先处理分类">${tabs}</div>`,
      body: panels,
    });
  }

  private renderAnalysis(): void {
    if (!this.bodyEl) return;
    const today = todayString();
    const series = dailySeries(this.state, today, this.analysisRange);
    const previous = previousSeries(this.state, today, this.analysisRange);
    const stats = rangeStats(series, previous);
    const start = addDays(today, -(this.analysisRange - 1));
    this.bodyEl.innerHTML = `
      ${this.overviewCard(stats, series)}
      ${this.analysisTagCard(start, today)}
      ${this.analysisActionCard()}
    `;
    this.bind("[data-analysis-range]", "click", (element) => {
      this.analysisRange = Number(element.dataset.analysisRange) as 7 | 30 | 90;
      this.analysisTagPage = 0;
      this.renderAnalysis();
    });
    this.bind("[data-analysis-tag-search]", "input", (element) => {
      const input = element as HTMLInputElement;
      const caret = input.selectionStart;
      this.analysisTagQuery = input.value;
      this.analysisTagPage = 0;
      this.renderAnalysis();
      const next = this.bodyEl?.querySelector<HTMLInputElement>("[data-analysis-tag-search]");
      if (next) {
        next.focus();
        const position = caret ?? next.value.length;
        next.setSelectionRange(position, position);
      }
    });
    this.bind("[data-analysis-tag-page]", "click", (element) => {
      const page = Number(element.dataset.analysisTagPage);
      if (!Number.isFinite(page)) return;
      this.analysisTagPage = Math.max(0, page);
      this.renderAnalysis();
    });
    this.bind("[data-priority-tab]", "click", (element) => {
      const target = element.dataset.priorityTab === "returned" ? "returned" : "leech";
      this.analysisPriorityTab = target;
      this.bodyEl?.querySelectorAll<HTMLElement>("[data-priority-tab]").forEach((tab) => {
        const active = tab.dataset.priorityTab === target;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
      });
      this.bodyEl?.querySelectorAll<HTMLElement>("[data-priority-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.priorityPanel !== target;
      });
    });
    this.bind("[data-analysis-home]", "click", () => this.requestTab("home"));
    this.bind("[data-analysis-import]", "click", () => this.requestTab("import"));
    this.bind("[data-analysis-tag-practice]", "click", (element) => {
      const tag = element.dataset.analysisTagPractice || "";
      if (tag) this.startReviewSubset(tagQueueItems(this.state, tag));
    });
    this.bind("[data-priority-practice]", "click", (element) => {
      const bucket: PriorityBucket = element.dataset.priorityPractice === "returned" ? "returned" : "leech";
      this.startReviewSubset(priorityQueueItems(this.state, bucket, todayString()));
    });
    this.bind("[data-analysis-item]", "click", (element) => {
      this.openQuestionDetail(element.dataset.analysisItem || "");
    });
    this.bind("[data-history]", "click", (element) => {
      const qid = element.dataset.history || "";
      new QuestionHistoryModal(this.app, this.state, qid, (paperId, questionId) => this.jumpToNotebook(paperId, questionId)).open();
    });
    this.renderScanError();
  }

  private async vaultContent(): Promise<{ path: string; body: string; markdownPath?: string }> {
    const paper = this.state.papers.find((item) => item.id === this.vaultPaperId) || this.state.papers[0];
    if (this.vaultMode === "paper" && paper) {
      const preview = await this.store.previewPaperMarkdown(paper.id);
      return { ...preview, markdownPath: preview.path };
    }
    if (this.vaultMode === "notebook" && paper) {
      const preview = await this.store.previewNotebookMarkdown(paper.id);
      return { ...preview, markdownPath: preview.path };
    }
    if (this.vaultMode === "attempts") return { path: this.store.path("attempts.jsonl"), body: this.state.attempts.map((item) => JSON.stringify(item)).join("\n") };
    if (this.vaultMode === "rounds") return { path: this.store.path("rounds.jsonl"), body: this.state.rounds.map((item) => JSON.stringify(item)).join("\n") };
    const fileMap: Record<string, { file: string; value: unknown }> = {
      papers: { file: "papers.json", value: this.state.papers },
      questions: { file: "questions.json", value: this.state.questions },
      paper_links: { file: "paper_links.json", value: this.state.paper_links },
      cards: { file: "cards.json", value: this.state.cards },
      daily_log: { file: "daily_log.json", value: this.state.daily_log },
      config: { file: "config.json", value: this.state.config },
    };
    const selected = fileMap[this.vaultMode] || fileMap.paper_links;
    return { path: this.store.path(selected.file), body: JSON.stringify(selected.value, null, 2) };
  }

  private renderVault(): void {
    if (!this.bodyEl) return;
    this.ensurePaperSelection();
    const token = ++this.vaultRenderToken;
    this.bodyEl.innerHTML = '<div class="mn-loading">正在读取 Markdown 预览…</div>';
    void this.renderVaultContent(token);
  }

  private async renderVaultContent(token: number): Promise<void> {
    if (!this.bodyEl) return;
    const modes: Array<[VaultMode, string]> = [["paper_links", "paper_links"], ["questions", "questions"], ["cards", "cards"], ["attempts", "attempts"], ["daily_log", "daily_log"], ["papers", "papers"], ["config", "config"], ["rounds", "rounds"], ["notebook", "错题本 .md"], ["paper", "原卷 .md"]];
    const content = await this.vaultContent();
    if (!this.bodyEl || token !== this.vaultRenderToken || this.activeTab !== "vault") return;
    const needsPaper = this.vaultMode === "paper" || this.vaultMode === "notebook";
    this.bodyEl.innerHTML = collapsibleCard({
      id: "vault-card",
      title: "数据文件",
      collapsed: this.collapsedCards.has("vault-card"),
      className: "mn-vault-card",
      body: `<div class="mn-vault-toolbar"><div class="mn-vault-modes">${modes.map(([mode, label]) => actionButton({ label, variant: this.vaultMode === mode ? "primary" : "subtle", attrs: `data-vault-mode="${mode}"` })).join("")}</div>${needsPaper && this.state.papers.length ? this.dropdownHtml({
        id: "mn-vault-paper",
        label: "选择卷子",
        value: this.vaultPaperId,
        options: this.state.papers.map((paper) => ({ value: paper.id, label: paper.title })),
        className: "mn-vault-paper-dropdown",
        align: "right",
      }) : ""}</div><div class="mn-code-path"><code>${escapeHtml(content.path)}</code><div class="mn-button-row">${content.markdownPath ? linkButton({ label: "在 Obsidian 打开", attrs: 'id="mn-vault-open"' }) : ""}${linkButton({ label: "复制", attrs: 'id="mn-vault-copy"' })}</div></div><pre class="mn-code"><code>${escapeHtml(content.body || "（空文件）")}</code></pre>`,
    });
    this.bind("[data-vault-mode]", "click", (element) => {
      this.vaultMode = element.dataset.vaultMode as VaultMode;
      this.renderVault();
    });
    this.bindDropdown("mn-vault-paper", (value) => {
      this.vaultPaperId = value;
      this.renderVault();
    });
    this.bindOne("#mn-vault-open", "click", () => {
      if (content.markdownPath) void this.openMarkdown(content.markdownPath);
    });
    this.bindOne("#mn-vault-copy", "click", () => {
      void navigator.clipboard.writeText(content.body).then(
        () => new Notice("已复制到剪贴板"),
        () => new Notice("复制失败，请手动选择代码"),
      );
    });
    this.hydrateIcons();
    this.renderScanError();
  }
}

function trendLabel(trend: "wider" | "narrower" | "flat" | "single"): string {
  return { wider: "间隔在变宽", narrower: "间隔在变短", flat: "间隔持平", single: "仅一次作答" }[trend];
}
