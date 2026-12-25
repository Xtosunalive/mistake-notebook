/**
 * J Dashboard 公共类型定义。
 * 由发布包 main.js（v1.5.1）反编译还原，字段含义与原实现保持一致。
 */

/** 四种响应式布局档位（由容器宽度决定，见 view.ts 的 layoutModeForWidth） */
export type LayoutMode = "wide" | "tablet" | "narrow" | "compact";

/** 模块动效策略：always 每次都播；auto 仅数据变化时播；off 不播 */
export type AnimationMode = "always" | "auto" | "off";

/** 完成率口径：library = 全库分母（默认），month = 只看当月 */
export type ProgressScope = "library" | "month";

/** 任务进度卡片的时间区间：本周 / 本月 */
export type TaskProgressRange = "week" | "month";

/** 插件设置（data.json 的结构，缺省值见 settings.ts） */
export interface JDashboardSettings {
  dailyNoteFolder: string;
  dailyNoteTemplate: string;
  inboxFolder: string;
  /** 独立任务池开关（与 Markdown 复选框待办互不影响） */
  taskPoolEnabled: boolean;
  /** 任务池 JSON 路径，默认 .j-dashboard/tasks.json */
  taskPoolPath: string;
  /** 每日备份保留份数（默认 3，0 关闭） */
  taskBackupCount: number;
  /** 快速记录待办行是否识别日期 / 优先级 / 估时 / 标签 */
  taskNaturalLanguage: boolean;
  /** 复盘笔记默认文件夹；留空时使用「日记目录/复盘」 */
  reviewFolder: string;
  workRecordFolder: string;
  templateFolder: string;
  attachmentFolder: string;
  canvasFolder: string;
  excalidrawFolder: string;
  mindmapFolder: string;
  recentNoteFolders: string;
  projectFolders: string;
  creationFolders: string;
  todoExcludeFolders: string;
  maxRecentItems: number;
  maxTaskItems: number;
  progressExcludeFolders: string;
  progressScope: ProgressScope;
  /** 任务进度卡片按本周或本月统计（默认本周） */
  taskProgressRange: TaskProgressRange;
  statsExcludeFolders: string;
  trendMonths: number;
  openOnStartup: boolean;
  alwaysReturnHome: boolean;
  brandColor: string;
  chartAnimation: boolean;
  collapsedModules: string[];
}

/** 从 Markdown 任务行解析出的一条待办（或完成）任务 */
export interface TaskItem {
  path: string;
  /** 在文件中的行号（从 0 开始） */
  line: number;
  /** 去掉列表前缀后的任务文本（保留优先级/日期标记） */
  text: string;
  completed: boolean;
  /** 缩进层级（Tab 按 2 空格计） */
  indent: number;
  /** 原列表标记，如 "-"、"*"、"1." */
  marker: string;
  due?: string;
  start?: string;
  done?: string;
  /** 0 无 / 1 最高(⏫) / 2 高(🔼) / 3 低(🔽) */
  priority: number;
  tags: string[];
}

/** 扫描结果中的单个文件条目 */
export interface ScannedFile {
  path: string;
  name: string;
  mtime: number;
  ctime: number;
  tags: string[];
  tasks: TaskItem[];
}

/** 一次全库扫描的聚合结果（仪表盘各模块都消费它） */
export interface DashboardData {
  files: ScannedFile[];
  totalTasks: number;
  completedTasks: number;
}

/** 扫描缓存中的文件条目（带 completed 计数，便于聚合） */
export interface CachedFileEntry {
  mtime: number;
  ctime: number;
  tasks: TaskItem[];
  completed: number;
  tags: string[];
}

/** 从快照解码出的文件条目（无 completed 计数，hydrate 时再算） */
export interface DecodedSnapshotEntry {
  path: string;
  mtime: number;
  ctime: number;
  tasks: TaskItem[];
  tags: string[];
}

/** 落盘快照中的任务条目（压缩为数组） */
export type SnapshotTaskTuple = [
  number,
  string,
  0 | 1,
  number,
  string,
  number,
  string[],
  string,
  string,
  string,
];

/** 落盘快照中的文件条目 */
export interface SnapshotFileEntry {
  path: string;
  mtime: number;
  ctime: number;
  tags: string[];
  tasks: SnapshotTaskTuple[];
}

/** 快照文件 scan-snapshot.json 的整体结构 */
export interface SnapshotFile {
  schema: 1;
  version: string;
  fingerprint: string;
  savedAt: number;
  entries: SnapshotFileEntry[];
}

/** 图表模块的公共上下文（由视图逐次传入） */
export interface ChartModuleContext {
  brandColor: string;
  animation: AnimationMode;
  compact?: boolean;
  months: number;
  excludeFolders: string[];
  layout: LayoutMode;
  /** 任务池按月的完成数；传入后任务趋势改为只读任务池 */
  completedByMonth?: number[];
}

/** 统计卡片模块上下文 */
export interface StatCardsContext {
  animation: AnimationMode;
  /** 任务池完成总数；传入后「完成任务」改为只读任务池 */
  completedTasks?: number;
  /** 点击「完成任务」卡片时打开已完成任务列表 */
  onCompletedTasksClick?: () => void;
}

/** 任务进度模块上下文 */
export interface ProgressStats {
  done: number;
  pending: number;
  total: number;
  pct: number;
  /** 任务池进度使用：统计区间（本周 / 本月） */
  periodRange?: TaskProgressRange;
  /** 任务池进度使用：区间显示文案，如 12/21 - 12/27 或 2026-12 */
  periodLabel?: string;
}