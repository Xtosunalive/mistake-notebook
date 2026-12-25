/**
 * J Dashboard 独立任务池（.j-dashboard/tasks.json）的数据类型。
 * 字段沿用已验证的任务注册表结构；未知字段通过索引签名保留，避免写回时丢失外部数据。
 */

export const DEFAULT_TASK_POOL_PATH = ".j-dashboard/tasks.json";

export const TALOS_TASK_SECTIONS = ["active_focus", "todo", "historical_focus_pool"] as const;

export type TalosTaskSection = (typeof TALOS_TASK_SECTIONS)[number];

export type TalosTaskInputSection = "active_focus" | "todo";

export interface TalosTask {
  id: string;
  title: string;
  status: string;
  priority?: string;
  done_when?: string;
  deadline?: string;
  note?: string;
  source?: string;
  /** 快速记录解析出的标签（不含 #） */
  tags?: string[];
  /** 预计用时（分钟） */
  estimate_minutes?: number;
  /** 成果：库内笔记路径，完成后可一键打开 */
  outcome?: string;
  /** 来源笔记路径（从编辑器选区/当前笔记创建时记录） */
  origin_path?: string;
  /** Markdown 来源文件路径（Vault 任务） */
  source_path?: string;
  /** Markdown 来源行号（Vault 任务） */
  source_line?: number;
  created_at?: string;
  completed_at?: string;
  [key: string]: unknown;
}

export interface TalosTasksDocument {
  version: string;
  updated_at: string;
  active_focus: TalosTask[];
  todo: TalosTask[];
  historical_focus_pool: TalosTask[];
  [key: string]: unknown;
}

export interface TalosTasksSnapshot {
  doc: TalosTasksDocument;
  path: string;
  /** 是否已完成至少一次读取（文件不存在也视为已加载为空文档） */
  loaded: boolean;
  /** 读取 / 解析错误；有错误时禁止写入，避免覆盖外部数据 */
  error: string | null;
  /** 结构可修复但含异常条目时列出的问题位置（导出 / 放弃损坏项后恢复写入） */
  loadProblems?: Array<{ entry: string; reason: string }>;
}

export interface TalosTasksStats {
  activeFocusCount: number;
  todoCount: number;
  historyCount: number;
  missingDoneWhen: string[];
  overdueCount: number;
}

export interface TalosTaskPatch {
  title?: string;
  priority?: string;
  done_when?: string;
  deadline?: string;
  note?: string;
  source_path?: string;
  tags?: string[];
  estimate_minutes?: number | null;
  outcome?: string;
  origin_path?: string;
}