import type { ProgressStats, TaskProgressRange } from "../../types";
import type { TalosTask, TalosTasksDocument } from "./types";

/**
 * 任务池的统计口径：供「任务进度」「数据统计」「任务趋势」三个原有模块消费。
 * 只读取 tasks.json 的文档快照，不依赖 Markdown 复选框。
 */

function isCompletedStatus(task: TalosTask): boolean {
  const status = String(task.status ?? "").trim().toLowerCase();
  return status === "completed" || status === "done";
}

function listOf(doc: TalosTasksDocument | null | undefined, key: "active_focus" | "todo" | "historical_focus_pool"): TalosTask[] {
  const value = doc?.[key];
  return Array.isArray(value) ? value : [];
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 本地日期 YYYY-MM-DD，避免 toISOString 的时区偏移 */
function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 任务日期字段只取 YYYY-MM-DD 部分 */
function taskDateKey(value: unknown): string {
  const raw = String(value ?? "").trim();
  const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "";
}

export interface TaskProgressPeriod {
  startKey: string;
  endKey: string;
  /** 如 12/21 - 12/27 或 2026-12 */
  label: string;
}

/** 当前统计区间：本周（周一到周日）或本月 */
export function taskProgressPeriod(range: TaskProgressRange, now: Date = new Date()): TaskProgressPeriod {
  if (range === "month") {
    const year = now.getFullYear();
    const month = now.getMonth();
    const start = new Date(year, month, 1);
    const end = new Date(year, month + 1, 1);
    return { startKey: dateKey(start), endKey: dateKey(end), label: `${year}-${pad2(month + 1)}` };
  }
  const day = now.getDay();
  const offset = (day + 6) % 7; // 周一 = 0
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
  const last = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  const label = `${pad2(start.getMonth() + 1)}/${pad2(start.getDate())} - ${pad2(last.getMonth() + 1)}/${pad2(last.getDate())}`;
  return { startKey: dateKey(start), endKey: dateKey(end), label };
}

/** 当前未完成任务：焦点任务（active）+ 待办（非 completed/done） */
export function countTalosPendingTasks(doc: TalosTasksDocument | null | undefined): number {
  const focus = listOf(doc, "active_focus").filter((task) => {
    const status = String(task.status ?? "active").trim().toLowerCase();
    return status === "active";
  }).length;
  const todo = listOf(doc, "todo").filter((task) => !isCompletedStatus(task)).length;
  return focus + todo;
}

/** 已完成任务总数：任务池历史完成记录 */
export function countTalosCompletedTasks(doc: TalosTasksDocument | null | undefined): number {
  return listOf(doc, "historical_focus_pool").length;
}

/** 按月统计完成任务（以 completed_at 的 YYYY-MM 为准） */
export function countTalosCompletedPerMonth(
  doc: TalosTasksDocument | null | undefined,
  months: string[],
): number[] {
  const counts = new Map(months.map((month) => [month, 0]));
  for (const task of listOf(doc, "historical_focus_pool")) {
    const completedKey = taskDateKey(task.completed_at);
    const month = completedKey.slice(0, 7);
    if (!month || !counts.has(month)) continue;
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  return months.map((month) => counts.get(month) ?? 0);
}

/**
 * 计算任务进度：
 * - 已完成：completed_at 落在统计区间（本周 / 本月）内的历史任务；
 * - 待办：当前全部未完成任务（焦点 active + 未完成待办）；
 * - 区间内既没有完成也没有待办时返回 total=0，由卡片显示「暂无任务」；
 * - 有待办时才给出完成率；全部完成（pending=0）时卡片显示「已清空 / 暂无待办」，不显示 100%。
 */
export function computeTalosTaskProgress(
  doc: TalosTasksDocument | null | undefined,
  range: TaskProgressRange = "week",
  now: Date = new Date(),
): ProgressStats {
  const period = taskProgressPeriod(range, now);
  const done = listOf(doc, "historical_focus_pool").filter((task) => {
    const completedKey = taskDateKey(task.completed_at);
    return !!completedKey && completedKey >= period.startKey && completedKey < period.endKey;
  }).length;
  const pending = countTalosPendingTasks(doc);
  const total = done + pending;
  // 没有待办时不再计算 100%：任务已完成只是清空当前队列，不是一个持续进度
  const pct = pending > 0 ? Math.round((done / total) * 100) : 0;
  return { done, pending, total, pct, periodRange: range, periodLabel: period.label };
}
