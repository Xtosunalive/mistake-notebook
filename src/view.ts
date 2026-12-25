import { ItemView, Notice, WorkspaceLeaf } from "obsidian";
import { resetChartThemeCache } from "./charts/theme";
import { NotesTrendChart } from "./charts/notes-trend";
import { TagPieChart } from "./charts/tag-pie";
import { TaskTrendChart } from "./charts/task-trend";
import { DashboardDataSource } from "./data/data-source";
import { HOME_ICON_ID } from "./icons";
import { RecentListModule } from "./modules/recent-list";
import { StatCards } from "./modules/stat-cards";
import { TaskProgress } from "./modules/task-progress";
import {
  computeTalosTaskProgress,
  countTalosCompletedPerMonth,
  countTalosCompletedTasks,
  ReviewModal,
  resolveReviewFolder,
  TalosCompletedTasksModal,
  TalosTaskModal,
  TalosTaskPanel,
  TalosTaskService,
  taskKey,
} from "./modules/talos-tasks";
import type { ReviewRange, TalosTasksDocument } from "./modules/talos-tasks";
import { ChartController } from "./charts/chart-controller";
import { CHART_MODULE_IDS, MODULE_IDS, VIEW_TYPE } from "./settings";
import type { AnimationMode, DashboardData, JDashboardSettings, LayoutMode, TaskProgressRange } from "./types";
import { ModuleCard } from "./ui/module-card";
import { QuickRecord } from "./ui/quick-record";
import { NewProjectModal } from "./ui/create-modals";
import { HoverTip } from "./ui/tooltip";
import { prefersReducedMotion } from "./utils/motion";
import { recentMonths, splitFolders } from "./utils/misc";
import { computeProjectPendingCounts, computeProjectTaskStats, isProjectFile } from "./utils/project";

/**
 * 仪表盘主视图（JDashboardView）。
 * 对应反编译包中的 hs / cs。
 *
 * 负责：组织各模块卡片（快速记录、统计、进度、待办、最近列表、三张图表），
 * 响应式布局切换、主题变化重绘、设置变更后的增量刷新、折叠状态同步等。
 */

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** 容器宽度 → 布局档位 */
export function layoutModeForWidth(width: number): LayoutMode {
  return width >= 1024 ? "wide" : width >= 820 ? "tablet" : width >= 600 ? "narrow" : "compact";
}

/** 读取容器当前宽度对应的布局档位（宽度为 0 时按 wide 处理） */
function currentLayoutMode(el: HTMLElement): LayoutMode {
  const width = el.clientWidth;
  return width > 0 ? layoutModeForWidth(width) : "wide";
}

interface ViewModules {
  progress: TaskProgress;
  talosTasks: TalosTaskPanel;
  recentNotes: RecentListModule;
  projectTracking: RecentListModule;
  creations: RecentListModule;
  notesTrend: NotesTrendChart;
  tagPie: TagPieChart;
  taskTrend: TaskTrendChart;
  statCards: StatCards;
}

export class JDashboardView extends ItemView {
  private settings: JDashboardSettings;
  private onSettingsChange: (settings: JDashboardSettings) => void;
  private dataSource: DashboardDataSource;
  private talosTasksService: TalosTaskService;
  private onViewClose?: () => void;
  private talosTasksCard: ModuleCard | null = null;
  private unsubscribeTalos: (() => void) | null = null;

  private data: DashboardData | null = null;
  private unsubscribeData: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private layoutMode: LayoutMode = "wide";
  private rootEl: HTMLElement | null = null;
  private lastPointerType = "mouse";
  private hoverTips: HoverTip | null = null;
  private replayTimers = new Map<string, number>();
  private pendingThemeRedraw = false;
  private pendingRedrawTimer: number | null = null;
  private applyStamp = 0;
  private modules: ViewModules | null = null;
  private cards = new Map<string, ModuleCard>();
  private chartModules: ChartController[] = [];
  private quickRecord: QuickRecord | null = null;
  private enterTimer: number | null = null;
  private refreshChain: Promise<void> = Promise.resolve();
  private pendingReplay = new Set<string>();
  private renderedSettings: JDashboardSettings | null = null;
  private settingsRefreshTimer: number | null = null;
  private themeObserver: MutationObserver | null = null;
  private themeTimer: number | null = null;
  private themeIconTimer: number | null = null;
  private syncingEl: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    settings: JDashboardSettings,
    onSettingsChange: (settings: JDashboardSettings) => void,
    dataSource: DashboardDataSource,
    onViewClose?: () => void,
    talosTasksService?: TalosTaskService,
  ) {
    super(leaf);
    this.settings = settings;
    this.onSettingsChange = onSettingsChange;
    this.dataSource = dataSource;
    this.onViewClose = onViewClose;
    this.talosTasksService = talosTasksService as TalosTaskService;
  }

  private onPointerDown = (ev: PointerEvent) => {
    this.lastPointerType = ev.pointerType;
  };

  /** 触屏 / 手写笔点击非输入区域后主动失焦，避免移动端残留焦点高亮 */
  private onRootClick = () => {
    if (this.lastPointerType !== "touch" && this.lastPointerType !== "pen") return;
    const blurActive = () => {
      const root = this.rootEl;
      if (!root || !root.isConnected) return;
      const active = root.ownerDocument.activeElement as HTMLElement | null;
      if (!active || !root.contains(active)) return;
      if (active.matches('input, textarea, select, [contenteditable="true"]')) return;
      active.blur();
    };
    blurActive();
    window.setTimeout(blurActive, 0);
  };

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return "J Dashboard";
  }

  getIcon(): string {
    return HOME_ICON_ID;
  }

  async onOpen(): Promise<void> {
    const container = this.contentEl;
    container.addClass("j-dashboard");
    container.empty();
    const root = container.createDiv({ cls: "jd-root" });
    this.rootEl = root;
    this.registerDomEvent(root, "pointerdown", this.onPointerDown);
    this.registerDomEvent(root, "click", this.onRootClick);
    this.registerDomEvent(container, "keydown", this.onUndoKeyDown);
    root.dataset.layout = "wide";
    this.applyBrand(this.settings.brandColor);
    this.layoutMode = currentLayoutMode(container);
    this.buildModules(root);
    this.applyThemeIcons();
    this.hoverTips = new HoverTip(root);
    this.observeLayout(container, root);
    this.registerEvents();
    this.unsubscribeTalos =
      this.talosTasksService?.subscribe(() => {
        this.refreshTalosTaskPanel("auto");
        this.refreshTaskPoolMetrics("auto");
      }) ?? null;
    this.refreshTalosTaskPanel("off");
    this.unsubscribeData = this.dataSource.subscribe(() => {
      void this.refreshData({ onlyChanged: true });
    });
    if (!prefersReducedMotion()) {
      root.addClass("jd-enter");
      this.enterTimer = window.setTimeout(() => {
        root.removeClass("jd-enter");
        this.enterTimer = null;
      }, 900);
    }
    void this.firstLoad();
  }

  /** 任务深链定位：活动任务滚动高亮，已完成任务打开完成列表并选中 */
  revealTask(key: string): boolean {
    const snapshot = this.talosTasksService?.getSnapshot();
    if (!snapshot?.loaded) return false;
    const doc = snapshot.doc;
    const inPool = [...doc.active_focus, ...doc.todo].some(
      (task) => taskKey(task) === key || String(task.id ?? "") === key,
    );
    if (inPool) {
      this.talosTasksCard?.setCollapsed(false, false);
      this.talosTasksCard?.root.scrollIntoView({ block: "center", behavior: "smooth" });
      return this.modules?.talosTasks?.revealTask(key) ?? false;
    }
    const completed = doc.historical_focus_pool.some(
      (task) => taskKey(task) === key || String(task.id ?? "") === key,
    );
    if (completed) {
      new TalosCompletedTasksModal(this.app, doc.historical_focus_pool, {
        focusKey: key,
        onGenerateReview: () => this.openReviewModal("week"),
        service: this.talosTasksService,
      }).open();
      return true;
    }
    return false;
  }

  async onClose(): Promise<void> {
    this.onViewClose?.call(this);
    if (this.enterTimer !== null) {
      window.clearTimeout(this.enterTimer);
      this.enterTimer = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.themeObserver?.disconnect();
    this.themeObserver = null;
    if (this.themeTimer !== null) {
      window.clearTimeout(this.themeTimer);
      this.themeTimer = null;
    }
    if (this.themeIconTimer !== null) {
      window.cancelAnimationFrame(this.themeIconTimer);
      this.themeIconTimer = null;
    }
    for (const raf of this.replayTimers.values()) window.cancelAnimationFrame(raf);
    this.replayTimers.clear();
    this.hoverTips?.destroy();
    this.hoverTips = null;
    this.syncingEl = null;
    this.quickRecord?.destroy();
    this.quickRecord = null;
    if (this.settingsRefreshTimer !== null) {
      window.clearTimeout(this.settingsRefreshTimer);
      this.settingsRefreshTimer = null;
    }
    if (this.pendingRedrawTimer !== null) {
      window.clearTimeout(this.pendingRedrawTimer);
      this.pendingRedrawTimer = null;
    }
    for (const chart of this.chartModules) chart.destroy();
    this.chartModules = [];
    this.modules?.progress.destroy();
    this.cards.clear();
    this.modules = null;
    this.rootEl = null;
    this.unsubscribeTalos?.call(this);
    this.unsubscribeTalos = null;
    this.talosTasksCard = null;
    this.unsubscribeData?.call(this);
    this.unsubscribeData = null;
  }

  /** 插件设置更新（由 Plugin.updateSettings 转发） */
  updateSettings(settings: JDashboardSettings): void {
    this.settings = settings;
    this.applyBrand(settings.brandColor);
    this.syncCollapsedCards(settings.collapsedModules);
    if (!this.needsDataRefresh(settings)) return;
    if (this.settingsRefreshTimer !== null) window.clearTimeout(this.settingsRefreshTimer);
    this.settingsRefreshTimer = window.setTimeout(() => {
      this.settingsRefreshTimer = null;
      if (this.isChartsOnlyChange()) {
        this.redrawModules([MODULE_IDS.statCards, MODULE_IDS.notesTrend, MODULE_IDS.tagPie, MODULE_IDS.taskTrend]);
        if (this.renderedSettings) {
          this.renderedSettings = {
            ...this.renderedSettings,
            brandColor: this.settings.brandColor,
            chartAnimation: this.settings.chartAnimation,
          };
        }
        return;
      }
      void this.refreshData({ motion: false });
    }, 250);
  }

  private applyBrand(brandColor: string): void {
    if (!this.rootEl) return;
    const value = brandColor.trim();
    if (HEX_COLOR_RE.test(value)) this.rootEl.style.setProperty("--jd-brand", value);
    else this.rootEl.style.removeProperty("--jd-brand");
  }

  private syncCollapsedCards(collapsedModules: string[]): void {
    for (const [id, card] of this.cards) {
      const collapsed = collapsedModules.includes(id);
      if (card.isCollapsed !== collapsed) card.setCollapsed(collapsed, false);
    }
  }

  /** 设置变更是否只影响图表表现（无需重新扫描数据） */
  private isChartsOnlyChange(): boolean {
    const rendered = this.renderedSettings;
    if (!rendered) return false;
    const ignored = new Set(["collapsedModules", "openOnStartup", "alwaysReturnHome", "chartAnimation", "brandColor"]);
    for (const key of Object.keys(this.settings) as Array<keyof JDashboardSettings>) {
      if (!ignored.has(key) && this.settings[key] !== rendered[key]) return false;
    }
    return this.settings.brandColor !== rendered.brandColor || this.settings.chartAnimation !== rendered.chartAnimation;
  }

  private needsDataRefresh(settings: JDashboardSettings): boolean {
    const rendered = this.renderedSettings;
    if (!rendered) return true;
    const ignored = new Set(["collapsedModules", "openOnStartup", "alwaysReturnHome"]);
    for (const key of Object.keys(settings) as Array<keyof JDashboardSettings>) {
      if (!ignored.has(key) && settings[key] !== rendered[key]) return true;
    }
    return false;
  }

  private buildModules(root: HTMLElement): void {
    const isCollapsed = (id: string) => this.settings.collapsedModules.includes(id);
    const saveCollapsed = (id: string) => (collapsed: boolean) => this.setCollapsed(id, collapsed);
    const refresh = () => void this.refreshData();
    // 新增：空仓库也能直接创建合规的项目
    const createProject = () => new NewProjectModal(this.app, this.settings, refresh).open();

    // 顶部：快速记录 + 数据统计
    const topGrid = root.createDiv({ cls: "jd-grid jd-grid-top" });
    const quickWrap = topGrid.createDiv({ cls: "jd-quick-record-wrap" });
    this.quickRecord = new QuickRecord(
      quickWrap,
      this.app,
      () => this.settings,
      (ref) => this.registerEvent(ref),
      this.layoutMode,
      this.talosTasksService,
    );
    const statCard = new ModuleCard(topGrid, {
      id: MODULE_IDS.statCards,
      icon: "calculator",
      title: "数据统计",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.statCards),
      onCollapseChange: saveCollapsed(MODULE_IDS.statCards),
    });
    const statCards = new StatCards(statCard.body);
    statCard.root.addClass("jd-span-5");
    this.cards.set(MODULE_IDS.statCards, statCard);

    // 任务进度（独立一行）
    const progressCard = new ModuleCard(root, {
      id: MODULE_IDS.taskProgress,
      icon: "target",
      title: "任务进度",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.taskProgress),
      onCollapseChange: saveCollapsed(MODULE_IDS.taskProgress),
      variant: "tabs",
    });
    const progress = new TaskProgress(progressCard.body, {
      headerEl: progressCard.headerExtra,
      onRangeChange: (range) => this.setTaskProgressRange(range),
    });
    this.cards.set(MODULE_IDS.taskProgress, progressCard);

    // 动态跟踪：任务池（占满一行，只显示焦点任务 / 待办任务）+ 最近笔记 / 项目跟踪 / 最近创作（各 4 列）
    const trackingGrid = root.createDiv({ cls: "jd-grid jd-grid-tracking" });

    // 独立任务池（.j-dashboard/tasks.json）：唯一的待办任务系统
    const createTalosTask = () =>
      new TalosTaskModal(this.app, this.talosTasksService, { mode: "create", section: "active_focus" }).open();
    const talosCard = new ModuleCard(trackingGrid, {
      id: MODULE_IDS.taskPool,
      icon: "check-check",
      title: "待办任务",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.taskPool),
      onCollapseChange: saveCollapsed(MODULE_IDS.taskPool),
      extraActions: [{ icon: "plus", label: "新建任务", onClick: createTalosTask }],
      variant: "tabs",
      bodyFlush: true,
    });
    const talosTasks = new TalosTaskPanel(talosCard.body, this.app, this.talosTasksService, talosCard.headerExtra);
    talosCard.root.addClass("jd-span-12");
    this.talosTasksCard = talosCard;
    this.cards.set(MODULE_IDS.taskPool, talosCard);

    const recentNotesCard = new ModuleCard(trackingGrid, {
      id: MODULE_IDS.recentNotes,
      icon: "file-text",
      title: "最近笔记",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.recentNotes),
      onCollapseChange: saveCollapsed(MODULE_IDS.recentNotes),
    });
    const recentNotes = new RecentListModule(recentNotesCard.body, this.app);
    recentNotesCard.root.addClass("jd-span-4");
    this.cards.set(MODULE_IDS.recentNotes, recentNotesCard);

    const projectCard = new ModuleCard(trackingGrid, {
      id: MODULE_IDS.projectTracking,
      icon: "folder",
      title: "项目跟踪",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.projectTracking),
      onCollapseChange: saveCollapsed(MODULE_IDS.projectTracking),
      extraActions: [{ icon: "plus", label: "新建项目", onClick: createProject }],
    });
    const projectTracking = new RecentListModule(projectCard.body, this.app);
    projectCard.root.addClass("jd-span-4");
    this.cards.set(MODULE_IDS.projectTracking, projectCard);

    const creationsCard = new ModuleCard(trackingGrid, {
      id: MODULE_IDS.recentCreations,
      icon: "palette",
      title: "最近创作",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.recentCreations),
      onCollapseChange: saveCollapsed(MODULE_IDS.recentCreations),
    });
    const creations = new RecentListModule(creationsCard.body, this.app);
    creationsCard.root.addClass("jd-span-4");
    this.cards.set(MODULE_IDS.recentCreations, creationsCard);

    // 图表区：笔记趋势（整行）+ 标签分布（5 列）+ 任务趋势（7 列）
    const chartsGrid = root.createDiv({ cls: "jd-grid jd-grid-charts" });
    const notesTrendCard = new ModuleCard(chartsGrid, {
      id: MODULE_IDS.notesTrend,
      icon: "trending-up",
      title: "笔记趋势",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.notesTrend),
      onCollapseChange: saveCollapsed(MODULE_IDS.notesTrend),
    });
    notesTrendCard.root.addClass("jd-span-12");
    const notesTrend = new NotesTrendChart(notesTrendCard.body);
    this.cards.set(MODULE_IDS.notesTrend, notesTrendCard);

    const tagPieCard = new ModuleCard(chartsGrid, {
      id: MODULE_IDS.tagPie,
      icon: "pie-chart",
      title: "标签分布",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.tagPie),
      onCollapseChange: saveCollapsed(MODULE_IDS.tagPie),
    });
    tagPieCard.root.addClass("jd-span-5");
    const tagPie = new TagPieChart(tagPieCard.body);
    this.cards.set(MODULE_IDS.tagPie, tagPieCard);

    const taskTrendCard = new ModuleCard(chartsGrid, {
      id: MODULE_IDS.taskTrend,
      icon: "bar-chart",
      title: "任务趋势",
      collapsible: true,
      defaultCollapsed: isCollapsed(MODULE_IDS.taskTrend),
      onCollapseChange: saveCollapsed(MODULE_IDS.taskTrend),
    });
    taskTrendCard.root.addClass("jd-span-7");
    const taskTrend = new TaskTrendChart(taskTrendCard.body);
    this.cards.set(MODULE_IDS.taskTrend, taskTrendCard);

    this.modules = {
      progress,
      talosTasks,
      recentNotes,
      projectTracking,
      creations,
      notesTrend,
      tagPie,
      taskTrend,
      statCards,
    };
    this.chartModules = [notesTrend, tagPie, taskTrend];
  }

  private observeLayout(container: HTMLElement, root: HTMLElement): void {
    const check = () => {
      const width = container.clientWidth;
      if (width === 0) return;
      const mode = layoutModeForWidth(width);
      if (mode === this.layoutMode) return;
      this.layoutMode = mode;
      root.dataset.layout = mode;
      container.dataset.layout = mode;
      this.quickRecord?.onLayoutChange(mode);
      this.redrawModules([MODULE_IDS.statCards, MODULE_IDS.notesTrend, MODULE_IDS.tagPie, MODULE_IDS.taskTrend]);
    };
    this.layoutMode = currentLayoutMode(container);
    root.dataset.layout = this.layoutMode;
    container.dataset.layout = this.layoutMode;
    this.resizeObserver = new ResizeObserver(check);
    this.resizeObserver.observe(container);
  }

  /** 仪表盘内按 ⌘Z / Ctrl+Z 撤销上一次任务池操作（输入框内交给原生撤销） */
  private onUndoKeyDown = (ev: KeyboardEvent) => {
    if (!(ev.metaKey || ev.ctrlKey) || ev.shiftKey || ev.altKey) return;
    if (ev.key.toLowerCase() !== "z") return;
    const target = ev.target as HTMLElement | null;
    if (target && target.closest && target.closest("input, textarea, select, [contenteditable='true'], .cm-editor")) return;
    if (!this.talosTasksService?.canUndo()) return;
    ev.preventDefault();
    ev.stopPropagation();
    void this.talosTasksService.undo().then((result) => new Notice(result.message, 4000));
  };

  private registerEvents(): void {
    this.registerEvent(
      this.app.workspace.on("css-change" as any, () => {
        resetChartThemeCache();
        this.redrawModules([MODULE_IDS.notesTrend, MODULE_IDS.tagPie, MODULE_IDS.taskTrend]);
        this.scheduleThemeIcons();
      }),
    );
    this.themeObserver = new MutationObserver(() => {
      if (this.themeTimer !== null) return;
      this.themeTimer = window.setTimeout(() => {
        this.themeTimer = null;
        resetChartThemeCache();
        this.redrawModules([MODULE_IDS.notesTrend, MODULE_IDS.tagPie, MODULE_IDS.taskTrend]);
      }, 150);
    });
    this.themeObserver.observe(document.body, { attributes: true, attributeFilter: ["style"] });
  }

  /** 首屏：先用快照秒开（stale），再后台全量扫描核对 */
  private async firstLoad(): Promise<void> {
    let primed: Awaited<ReturnType<DashboardDataSource["prime"]>> = null;
    try {
      primed = await this.dataSource.prime();
    } catch (err) {
      primed = null;
    }
    if (primed && this.modules) {
      this.data = primed.data;
      const animate = this.settings.chartAnimation;
      this.applyModules(primed.data, () => (animate ? "always" : "off"));
      this.renderedSettings = { ...this.settings, collapsedModules: [...this.settings.collapsedModules] };
      if (primed.stale) this.showSyncingHint();
    }
    await this.refreshData({ motion: !primed });
  }

  private showSyncingHint(): void {
    if (this.syncingEl) return;
    const el = this.contentEl.createDiv({ cls: "jd-syncing", attr: { role: "status", "aria-live": "polite" } });
    el.createSpan({ cls: "jd-syncing-dot" });
    el.createSpan({ cls: "jd-syncing-text", text: "正在更新…" });
    this.syncingEl = el;
  }

  private hideSyncingHint(): void {
    const el = this.syncingEl;
    if (!el) return;
    this.syncingEl = null;
    el.addClass("is-done");
    window.setTimeout(() => el.remove(), 240);
  }

  /** 触发刷新（带串行队列，避免并发扫描互相覆盖） */
  private async refreshData(opts: { motion?: boolean; onlyChanged?: boolean } = {}): Promise<void> {
    const motion = opts.motion !== false;
    const onlyChanged = opts.onlyChanged === true;
    const run = async () => {
      const replay = new Set(this.pendingReplay);
      this.pendingReplay.clear();
      const result = await this.dataSource.scan();
      if (!result || !this.modules) return;
      const s = this.settings;
      if (this.talosTasksService) {
        const todoExclude = splitFolders(s.todoExcludeFolders);
        const reviewFolder = resolveReviewFolder(s);
        await this.talosTasksService.syncVaultTasks(
          result,
          reviewFolder && !todoExclude.includes(reviewFolder) ? [...todoExclude, reviewFolder] : todoExclude,
        );
      }
      this.data = result;
      const animFor = (id: string): AnimationMode =>
        s.chartAnimation ? (replay.has(id) ? "always" : motion ? (onlyChanged ? "auto" : "always") : "off") : "off";
      this.applyModules(result, animFor);
      this.hideSyncingHint();
      this.renderedSettings = { ...s, collapsedModules: [...s.collapsedModules] };
      if (this.pendingThemeRedraw) {
        this.pendingThemeRedraw = false;
        this.schedulePendingThemeRedraw();
      }
    };
    const task = () =>
      run().catch((err) => {
        console.error("[j-dashboard] 刷新失败", err);
      });
    this.refreshChain = this.refreshChain.then(task);
    await this.refreshChain;
  }

  /** 仅重绘指定模块（无数据时挂起，等下一次数据到位后再重绘） */
  private redrawModules(ids?: string[]): void {
    if (!this.data || !this.modules) {
      this.pendingThemeRedraw = true;
      return;
    }
    this.applyModules(this.data, () => "off", ids);
  }

  private schedulePendingThemeRedraw(): void {
    if (this.pendingRedrawTimer !== null) window.clearTimeout(this.pendingRedrawTimer);
    this.pendingRedrawTimer = window.setTimeout(() => {
      this.pendingRedrawTimer = null;
      if (!this.data || !this.modules) return;
      if (Date.now() - this.applyStamp < 1600) {
        this.schedulePendingThemeRedraw();
        return;
      }
      this.applyModules(this.data, () => "off", [MODULE_IDS.notesTrend, MODULE_IDS.tagPie, MODULE_IDS.taskTrend]);
    }, 1700);
  }

  /** 把数据分发到各模块；animFor 决定每个模块的动画模式 */
  private applyModules(data: DashboardData, animFor: (id: string) => AnimationMode, ids?: string[] | string): void {
    const modules = this.modules;
    if (!modules) return;
    this.applyStamp = Date.now();
    const s = this.settings;
    const compact = this.layoutMode === "compact" || this.layoutMode === "narrow";
    const baseChartCtx = {
      brandColor: HEX_COLOR_RE.test(s.brandColor.trim()) ? s.brandColor.trim() : "",
      animation: "off" as AnimationMode,
      compact,
      months: s.trendMonths,
      excludeFolders: splitFolders(s.statsExcludeFolders),
      layout: this.layoutMode,
    };
    const chartCtx = (id: string) => ({ ...baseChartCtx, animation: animFor(id) });
    const poolDoc = this.getTaskPoolDocument();
    const poolProgress = computeTalosTaskProgress(poolDoc, s.taskProgressRange);
    const poolCompletedTasks = countTalosCompletedTasks(poolDoc);
    const poolCompletedByMonth = countTalosCompletedPerMonth(poolDoc, recentMonths(s.trendMonths));

    const jobs: Array<{ id: string; run: () => void }> = [
      {
        id: MODULE_IDS.taskProgress,
        run: () =>
          modules.progress.update(
            data,
            splitFolders(s.progressExcludeFolders),
            s.progressScope,
            animFor(MODULE_IDS.taskProgress),
            poolProgress,
          ),
      },
      {
        id: MODULE_IDS.taskPool,
        run: () => this.refreshTalosTaskPanel(animFor(MODULE_IDS.taskPool)),
      },
      {
        id: MODULE_IDS.recentNotes,
        run: () =>
          modules.recentNotes.update(
            data,
            { folders: s.recentNoteFolders, maxItems: s.maxRecentItems, emptyText: "该文件夹暂无笔记" },
            animFor(MODULE_IDS.recentNotes),
          ),
      },
      {
        id: MODULE_IDS.projectTracking,
        run: () => {
          const projectFiles = data.files.filter((file) => isProjectFile(this.app, file.path, s));
          const projectPaths = new Set(projectFiles.map((file) => file.path));
          const projectPathList = [...projectPaths];
          const taskCounts = computeProjectPendingCounts(this.app, data.files, projectPathList);
          const today = new Date();
          const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
          const taskStats = computeProjectTaskStats(this.app, data.files, projectPathList, todayKey);
          modules.projectTracking.update(
            data,
            {
              folders: "",
              filter: (file) => projectPaths.has(file.path),
              taskCounts,
              taskStats,
              maxItems: s.maxRecentItems,
              emptyText: "暂无项目",
              showTaskStats: true,
            },
            animFor(MODULE_IDS.projectTracking),
          );
        },
      },
      {
        id: MODULE_IDS.recentCreations,
        run: () =>
          modules.creations.update(
            data,
            { folders: s.creationFolders, maxItems: s.maxRecentItems, emptyText: "暂无创作记录" },
            animFor(MODULE_IDS.recentCreations),
          ),
      },
      { id: MODULE_IDS.notesTrend, run: () => modules.notesTrend.update(data, chartCtx(MODULE_IDS.notesTrend)) },
      { id: MODULE_IDS.tagPie, run: () => modules.tagPie.update(data, chartCtx(MODULE_IDS.tagPie)) },
      {
        id: MODULE_IDS.taskTrend,
        run: () =>
          modules.taskTrend.update(data, {
            ...chartCtx(MODULE_IDS.taskTrend),
            completedByMonth: poolCompletedByMonth,
          }),
      },
      {
        id: MODULE_IDS.statCards,
        run: () =>
          modules.statCards.update(data, {
            animation: animFor(MODULE_IDS.statCards),
            completedTasks: poolCompletedTasks,
            onCompletedTasksClick: () => this.openCompletedTasksHistory(),
          }),
      },
    ];
    const wanted = ids === undefined ? null : new Set(typeof ids === "string" ? [ids] : ids);
    for (const job of jobs) {
      if (wanted !== null && !wanted.has(job.id)) continue;
      job.run();
    }
    this.scheduleThemeIcons();
  }

  /** 获取当前可用的任务池文档；未加载或错误时不使用旧缓存 */
  private getTaskPoolDocument(): TalosTasksDocument | null {
    const snapshot = this.talosTasksService?.getSnapshot();
    if (!snapshot || !snapshot.loaded || snapshot.error) return null;
    return snapshot.doc;
  }

  /** 任务池变更后，同步刷新依赖它的进度、统计和趋势 */
  private refreshTaskPoolMetrics(animation: AnimationMode = "auto"): void {
    if (!this.data || !this.modules) return;
    const ids: string[] = [MODULE_IDS.taskProgress, MODULE_IDS.statCards, MODULE_IDS.taskTrend];
    this.applyModules(
      this.data,
      (id) => (ids.includes(id) ? animation : "off"),
      ids,
    );
  }

  /** 点击「数据统计 → 完成任务」时打开已完成任务列表 */
  private openCompletedTasksHistory(): void {
    const snapshot = this.talosTasksService?.getSnapshot();
    const history =
      snapshot && snapshot.loaded && !snapshot.error ? snapshot.doc.historical_focus_pool : [];
    new TalosCompletedTasksModal(this.app, history, {
      onGenerateReview: () => this.openReviewModal("week"),
      service: this.talosTasksService,
    }).open();
  }

  /** 生成复盘笔记：用当前扫描数据计算项目健康度后打开弹窗 */
  openReviewModal(range: ReviewRange = "week"): void {
    try {
      const snapshot = this.talosTasksService?.getSnapshot();
      if (!snapshot || !snapshot.loaded || snapshot.error) {
        new Notice("任务池尚未加载完成，暂时无法生成复盘");
        return;
      }
      const files = this.data?.files ?? [];
      const projectPaths = files.filter((file) => isProjectFile(this.app, file.path, this.settings)).map((file) => file.path);
      const today = new Date();
      const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const taskStats = computeProjectTaskStats(this.app, files, projectPaths, todayKey);
      new ReviewModal(this.app, snapshot.doc, taskStats, this.settings, { range }).open();
    } catch (err) {
      const detail = err instanceof Error ? err.stack || err.message : String(err);
      void (this.app.vault.adapter as unknown as { write?: (path: string, data: string) => Promise<void> })
        .write?.(".j-dashboard/review-error.log", `${new Date().toISOString()}\n${detail}`)
        .catch(() => undefined);
      new Notice(`打开复盘弹窗失败：${err instanceof Error ? err.message : String(err)}（详情已写入 .j-dashboard/review-error.log）`, 10000);
    }
  }

  /** 任务进度卡片切换「本周 / 本月」：更新设置并只重绘进度卡片 */
  private setTaskProgressRange(range: TaskProgressRange): void {
    if (this.settings.taskProgressRange === range) return;
    const next: JDashboardSettings = { ...this.settings, taskProgressRange: range };
    this.settings = next;
    this.onSettingsChange(next);
    if (!this.data || !this.modules) return;
    this.applyModules(this.data, (id) => (id === MODULE_IDS.taskProgress ? "auto" : "off"), [MODULE_IDS.taskProgress]);
  }

  /** 刷新任务池卡片（服务层每次写入后也会触发） */
  private refreshTalosTaskPanel(animation: AnimationMode = "auto"): void {
    if (!this.modules || !this.talosTasksService) return;
    const s = this.settings;
    this.talosTasksCard?.root.toggleClass("jd-module--disabled", !s.taskPoolEnabled);
    this.modules.talosTasks.update(
      this.talosTasksService.getSnapshot(),
      {
        enabled: s.taskPoolEnabled,
        maxItems: s.maxTaskItems,
      },
      animation,
    );
  }

  /**
   * 部分主题（如使用 CSS mask 渲染图标）会导致 SVG 同时带 background 与 mask-image 时显示异常。
   * 这里检测并给这类 SVG 打上 jd-theme-icon，同时清理掉冲突的内联样式。
   */
  private applyThemeIcons(): void {
    const root = this.rootEl;
    if (!root) return;
    for (const svg of Array.from(root.querySelectorAll<SVGElement>("svg"))) {
      svg.style.removeProperty("background");
      svg.style.removeProperty("-webkit-mask-image");
      svg.style.removeProperty("mask-image");
      const cs = getComputedStyle(svg) as any;
      const mask = cs.webkitMaskImage || cs.maskImage || "none";
      const bg = cs.backgroundColor;
      const hasMask = mask !== "none";
      const hasBg = !!bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
      if (hasMask && hasBg) {
        svg.classList.add("jd-theme-icon");
      } else {
        svg.classList.remove("jd-theme-icon");
        if (hasMask) {
          svg.style.setProperty("-webkit-mask-image", "none");
          svg.style.setProperty("mask-image", "none");
        } else if (hasBg) {
          svg.style.setProperty("background", "none");
        }
      }
    }
  }

  private scheduleThemeIcons(): void {
    if (this.themeIconTimer !== null) return;
    this.themeIconTimer = window.requestAnimationFrame(() => {
      this.themeIconTimer = null;
      this.applyThemeIcons();
    });
  }

  /** 折叠卡片后重新展开时，按需重播该模块的动画 */
  private replayModule(id: string): void {
    if (!this.data || !this.modules || !this.settings.chartAnimation) return;
    if (CHART_MODULE_IDS.has(id)) {
      this.cancelReplayTimer(id);
      const raf = window.requestAnimationFrame(() => {
        this.replayTimers.delete(id);
        if (!this.data || !this.modules) return;
        this.applyModules(this.data, (mod) => (mod === id ? "always" : "off"), id);
      });
      this.replayTimers.set(id, raf);
      return;
    }
    this.applyModules(this.data, (mod) => (mod === id ? "always" : "off"), id);
  }

  private cancelReplayTimer(id: string): void {
    const raf = this.replayTimers.get(id);
    if (raf === undefined) return;
    window.cancelAnimationFrame(raf);
    this.replayTimers.delete(id);
  }

  /** 卡片折叠 / 展开：持久化到设置，并在需要时重播动画 */
  private setCollapsed(id: string, collapsed: boolean): void {
    const nextCollapsed = new Set(this.settings.collapsedModules);
    if (nextCollapsed.has(id) === collapsed) return;
    if (collapsed) nextCollapsed.add(id);
    else nextCollapsed.delete(id);
    const next: JDashboardSettings = { ...this.settings, collapsedModules: [...nextCollapsed] };
    this.settings = next;
    if (collapsed) {
      this.cancelReplayTimer(id);
    } else if (this.data && this.modules) {
      this.replayModule(id);
    } else {
      this.pendingReplay.add(id);
      void this.refreshData({ motion: false });
    }
    this.onSettingsChange(next);
  }
}