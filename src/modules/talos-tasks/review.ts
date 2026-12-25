import { computeProjectHealth, type ProjectTaskStats } from "../../utils/project";
import { formatEstimateMinutes, taskTitle } from "./engine";
import type { TalosTask, TalosTasksDocument } from "./types";

export type ReviewRange = "week" | "month";

export interface ReviewMetrics {
  range: ReviewRange;
  from: string;
  to: string;
  completed: TalosTask[];
  completedCount: number;
  activeDays: number;
  onTimeCount: number;
  deadlineCompletedCount: number;
  overdueCompletedCount: number;
  onTimeRate: number | null;
  createdCount: number;
  netFlow: number;
  completedEstimateMinutes: number;
  pendingEstimateMinutes: number;
  projects: Array<{
    path: string;
    name: string;
    done: number;
    total: number;
    pending: number;
    overdue: number;
    targetDate: string;
    health: ReturnType<typeof computeProjectHealth>;
  }>;
  overdueTaskCount: number;
  pendingTaskCount: number;
  completableProjects: Array<{ path: string; name: string }>;
}

export function dateKeyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function parseDateKey(key: string): Date {
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function dayDiff(from: string, to: string): number {
  const a = parseDateKey(from).getTime();
  const b = parseDateKey(to).getTime();
  return Math.round((b - a) / 86400000);
}

/** 复盘区间：本周 = 本周一至今天；本月 = 本月 1 号至今天 */
export function reviewRangeBounds(range: ReviewRange, today: string): { from: string; to: string } {
  const now = parseDateKey(today);
  if (range === "month") {
    return { from: dateKeyOf(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  }
  const weekday = now.getDay() === 0 ? 7 : now.getDay();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (weekday - 1));
  return { from: dateKeyOf(monday), to: today };
}

function completionDate(task: TalosTask): string {
  return String(task.completed_at ?? "").trim().slice(0, 10);
}

function isOverdueCompleted(task: TalosTask): boolean {
  const deadline = String(task.deadline ?? "").trim();
  const completedAt = completionDate(task);
  return !!deadline && !!completedAt && completedAt > deadline;
}

export function isOnTimeCompleted(task: TalosTask): boolean {
  const deadline = String(task.deadline ?? "").trim();
  if (!deadline) return false;
  return !isOverdueCompleted(task);
}

export function computeReviewMetrics(
  doc: TalosTasksDocument,
  projectStats: Map<string, ProjectTaskStats>,
  range: ReviewRange,
  today: string,
): ReviewMetrics {
  const { from, to } = reviewRangeBounds(range, today);
  const openTasks = [...doc.active_focus, ...doc.todo].filter((task) => {
    const status = String(task.status ?? "").trim();
    return status !== "completed" && status !== "done";
  });

  const inRange = (date: string): boolean => !!date && date >= from && date <= to;
  const completed = doc.historical_focus_pool
    .filter((task) => inRange(completionDate(task)))
    .sort((a, b) => completionDate(b).localeCompare(completionDate(a)));
  const deadlineCompleted = completed.filter((task) => String(task.deadline ?? "").trim());
  const onTimeCount = deadlineCompleted.filter(isOnTimeCompleted).length;
  const overdueCompletedCount = deadlineCompleted.length - onTimeCount;
  const activeDays = new Set(completed.map(completionDate).filter(Boolean)).size;

  const allTasks = [...doc.active_focus, ...doc.todo, ...doc.historical_focus_pool];
  const createdCount = allTasks.filter((task) => inRange(String(task.created_at ?? "").trim().slice(0, 10))).length;

  const sumEstimate = (tasks: TalosTask[]) =>
    tasks.reduce((sum, task) => {
      const minutes = Number(task.estimate_minutes ?? 0);
      return sum + (Number.isFinite(minutes) && minutes > 0 ? minutes : 0);
    }, 0);

  const projects: ReviewMetrics["projects"] = [];
  for (const [path, stat] of projectStats) {
    const health = computeProjectHealth(stat, today);
    projects.push({
      path,
      name: path.split("/").pop()?.replace(/\.md$/i, "") || path,
      done: stat.done,
      total: stat.total,
      pending: stat.pending,
      overdue: stat.overdue,
      targetDate: stat.targetDate,
      health,
    });
  }
  projects.sort((a, b) => b.pending - a.pending || a.name.localeCompare(b.name, "zh"));

  return {
    range,
    from,
    to,
    completed,
    completedCount: completed.length,
    activeDays,
    onTimeCount,
    deadlineCompletedCount: deadlineCompleted.length,
    overdueCompletedCount,
    onTimeRate: deadlineCompleted.length > 0 ? Math.round((onTimeCount / deadlineCompleted.length) * 100) : null,
    createdCount,
    netFlow: createdCount - completed.length,
    completedEstimateMinutes: sumEstimate(completed),
    pendingEstimateMinutes: sumEstimate(openTasks),
    projects,
    overdueTaskCount: openTasks.filter((task) => {
      const deadline = String(task.deadline ?? "").trim();
      return !!deadline && deadline < today;
    }).length,
    pendingTaskCount: openTasks.length,
    completableProjects: projects.filter((p) => p.health?.kind === "allDone").map((p) => ({ path: p.path, name: p.name })),
  };
}

export function reviewRangeLabel(range: ReviewRange): string {
  return range === "month" ? "本月" : "本周";
}

export function formatSigned(value: number): string {
  if (value > 0) return `+${value}`;
  return String(value);
}

/** 生成复盘 Markdown（概览 / 完成明细 / 项目推进 / 当前体检 / 复盘随记） */
export function renderReviewMarkdown(m: ReviewMetrics, generatedAt: string): string {
  const lines: string[] = [];
  lines.push(`# 复盘 ${m.from} ~ ${m.to}`);
  lines.push("");
  lines.push(`> 生成于 ${generatedAt} · 范围：${reviewRangeLabel(m.range)}`);
  lines.push("");
  lines.push("## 概览");
  lines.push("");
  lines.push(`- 完成任务：${m.completedCount} 条`);
  lines.push(`- 活跃天数：${m.activeDays} 天`);
  lines.push(
    m.onTimeRate === null
      ? "- 按期率：—（本期完成的任务没有设置截止日期）"
      : `- 按期率：${m.onTimeRate}%（按期 ${m.onTimeCount} / 有截止 ${m.deadlineCompletedCount}，逾期完成 ${m.overdueCompletedCount}）`,
  );
  lines.push(`- 新增 vs 完成：新增 ${m.createdCount} · 完成 ${m.completedCount} · 净流 ${formatSigned(m.netFlow)}`);
  lines.push(
    `- 预计用时：已完成 ${formatEstimateMinutes(m.completedEstimateMinutes) || "0 分钟"} · 未完成 ${formatEstimateMinutes(m.pendingEstimateMinutes) || "0 分钟"}`,
  );
  lines.push("");
  lines.push("## 完成明细");
  lines.push("");
  if (m.completed.length === 0) {
    lines.push("- 本期没有完成记录");
  } else {
    for (const task of m.completed) {
      const meta: string[] = [];
      const completedAt = completionDate(task);
      meta.push(`完成 ${completedAt}`);
      const deadline = String(task.deadline ?? "").trim();
      if (deadline) {
        if (isOverdueCompleted(task)) meta.push(`截止 ${deadline} · 逾期完成 ${dayDiff(deadline, completedAt)} 天`);
        else meta.push(`截止 ${deadline} · 按期`);
      } else {
        meta.push("无截止");
      }
      const estimate = formatEstimateMinutes(task.estimate_minutes);
      if (estimate) meta.push(estimate);
      const tags = Array.isArray(task.tags) ? task.tags.filter((tag) => String(tag ?? "").trim()) : [];
      if (tags.length > 0) meta.push(tags.map((tag) => `#${tag}`).join(" "));
      lines.push(`- ✓ ${taskTitle(task)}（${meta.join(" · ")}）`);
      const note = String(task.note ?? "").trim();
      if (note) {
        for (const noteLine of note.split(/\r?\n/)) lines.push(`  - ${noteLine}`);
      }
      const outcome = String(task.outcome ?? "").trim();
      if (outcome) lines.push(`  - 成果：[[${outcome.replace(/\.md$/i, "")}]]`);
    }
  }
  lines.push("");
  lines.push("## 项目推进");
  lines.push("");
  if (m.projects.length === 0) {
    lines.push("- 暂无项目");
  } else {
    for (const project of m.projects) {
      const parts = [`完成 ${project.done}/${project.total}`, `剩余 ${project.pending}`];
      if (project.overdue > 0) parts.push(`逾期 ${project.overdue}`);
      if (project.targetDate) parts.push(`目标 ${project.targetDate}`);
      let suffix = "";
      if (project.health?.kind === "allDone") suffix = " · 可结束";
      else if (project.health?.kind === "overdue") suffix = ` · 逾期 ${project.health.days} 天`;
      lines.push(`- ${project.name}：${parts.join(" · ")}${suffix}`);
    }
  }
  lines.push("");
  lines.push("## 当前体检");
  lines.push("");
  lines.push(`- 逾期任务：${m.overdueTaskCount} 条`);
  lines.push(`- 待处理任务：${m.pendingTaskCount} 条`);
  lines.push(
    m.completableProjects.length > 0
      ? `- 可结束项目：${m.completableProjects.map((p) => p.name).join("、")}`
      : "- 可结束项目：无",
  );
  lines.push("");
  lines.push("## 复盘随记");
  lines.push("");
  lines.push("### 1. 这期最有价值的一件事是什么？");
  lines.push("");
  lines.push("### 2. 哪些任务卡住了，为什么？");
  lines.push("");
  lines.push("### 3. 下期要调整什么？");
  lines.push("");
  return lines.join("\n");
}
