import type { JDashboardSettings } from "./types";

/** 仪表盘视图的注册类型（registerView / setViewState 使用） */
export const VIEW_TYPE = "j-dashboard-view";

/** 落盘的扫描快照文件名（位于插件目录下） */
export const SNAPSHOT_FILE_NAME = "scan-snapshot.json";

/** 默认设置：首次加载或「重置为默认设置」时使用 */
export const DEFAULT_SETTINGS: JDashboardSettings = {
  dailyNoteFolder: "01-日志",
  dailyNoteTemplate: `
# Day planner

`,
  inboxFolder: "00-收件箱",
  taskPoolEnabled: true,
  taskPoolPath: ".j-dashboard/tasks.json",
  taskBackupCount: 3,
  taskNaturalLanguage: true,
  reviewFolder: "",
  workRecordFolder: "01-日志/月度",
  templateFolder: "07-模板",
  attachmentFolder: "attachments/picture",
  canvasFolder: "attachments/Canvas",
  excalidrawFolder: "attachments/Excalidraw",
  mindmapFolder: "attachments/MindMap",
  recentNoteFolders: "00-收件箱,01-日志,02-洞察,03-素材,04-项目,06-输出",
  projectFolders: "04-项目",
  creationFolders: "attachments/Canvas,attachments/Excalidraw,attachments/MindMap",
  todoExcludeFolders: "07-模板,05-归档,attachments",
  maxRecentItems: 10,
  maxTaskItems: 30,
  progressExcludeFolders: "07-模板,attachments,05-归档",
  progressScope: "library",
  taskProgressRange: "week",
  statsExcludeFolders: "07-模板,attachments,05-归档",
  trendMonths: 12,
  openOnStartup: false,
  alwaysReturnHome: false,
  brandColor: "",
  chartAnimation: true,
  collapsedModules: [],
};

/** 模块 ID（与 view.buildModules 中注册的 id 一一对应，也用于 collapsedModules） */
export const MODULE_IDS = {
  statCards: "stat-cards",
  taskProgress: "task-progress",
  taskPool: "task-pool",
  recentNotes: "recent-notes",
  projectTracking: "project-tracking",
  recentCreations: "recent-creations",
  notesTrend: "notes-trend",
  tagPie: "tag-pie",
  taskTrend: "task-trend",
} as const;

/** 需要重绘/重播动画的图表模块 ID 集合 */
export const CHART_MODULE_IDS: ReadonlySet<string> = new Set([
  MODULE_IDS.notesTrend,
  MODULE_IDS.tagPie,
  MODULE_IDS.taskTrend,
]);