import { App, TFile } from "obsidian";
import type { JDashboardSettings, ScannedFile } from "../types";
import { basename, pathMatchesFolders } from "./misc";

/**
 * 项目识别与项目材料聚合。
 *
 * 项目首页以 frontmatter `type: project` 识别，不再只看文件夹；
 * 项目资料通过以下两种方式归属到项目：
 *  1. 与项目首页同名的项目文件夹（例如 `04-项目/Foo/Foo.md` 下的其他笔记）；
 *  2. frontmatter 的 `project` / `projects` 字段（支持 `"[[项目名]]"`、路径或名称）。
 */

function normalizeType(value: unknown): string {
  if (typeof value === "string") return value.trim().toLowerCase();
  if (Array.isArray(value)) return value.map((item) => normalizeType(item)).find(Boolean) ?? "";
  return "";
}

export function isProjectFrontmatter(frontmatter: Record<string, unknown> | undefined | null): boolean {
  if (!frontmatter) return false;
  return normalizeType(frontmatter.type) === "project";
}

/** 路径本身是否是项目首页（按 metadataCache 的 frontmatter 判断） */
export function isProjectFile(app: App, path: string, settings?: JDashboardSettings): boolean {
  if (settings?.templateFolder.trim() && pathMatchesFolders(path, [settings.templateFolder.trim()])) {
    return false;
  }
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile) || file.extension !== "md") return false;
  const cache = app.metadataCache.getFileCache(file);
  return isProjectFrontmatter(cache?.frontmatter as Record<string, unknown> | undefined);
}

/** 列出全库项目首页（排除模板目录） */
export function listProjectFiles(app: App, settings: JDashboardSettings): TFile[] {
  return app.vault
    .getMarkdownFiles()
    .filter((file) => isProjectFile(app, file.path, settings))
    .sort((a, b) => a.path.localeCompare(b.path));
}

function normalizeRefKey(value: string): string {
  return value
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^\/+/, "")
    .replace(/\\/g, "/")
    .replace(/\.md$/i, "")
    .toLowerCase();
}

function collectRefs(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, out);
    return;
  }
  if (typeof value !== "string") return;
  const raw = value.trim();
  if (!raw) return;
  const links = [...raw.matchAll(/\[\[([^\]]+)\]\]/g)].map((match) => match[1]);
  const pieces = links.length > 0 ? links : [raw];
  for (const piece of pieces) {
    const target = piece.split("|")[0].split("#")[0].trim();
    if (target) out.push(target);
  }
}

export function getProjectRefs(app: App, path: string): string[] {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return [];
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
  if (!frontmatter) return [];
  const refs: string[] = [];
  collectRefs(frontmatter.project, refs);
  collectRefs(frontmatter.projects, refs);
  return refs;
}

function pathWithoutExt(path: string): string {
  return path.replace(/\.md$/i, "");
}

/**
 * 统计每个项目首页关联的未完成任务数：
 * 项目首页自身 + 同名项目文件夹内的笔记 + frontmatter 指向该项目的笔记。
 */
export function computeProjectPendingCounts(
  app: App,
  files: ScannedFile[],
  projectPaths: string[],
): Map<string, number> {
  const counts = new Map<string, number>();
  const keyToProjects = new Map<string, string[]>();
  const folderPrefixes: Array<{ prefix: string; projectPath: string }> = [];

  const addKey = (key: string, projectPath: string) => {
    if (!key) return;
    const normalized = normalizeRefKey(key);
    const list = keyToProjects.get(normalized);
    if (list) {
      if (!list.includes(projectPath)) list.push(projectPath);
    } else {
      keyToProjects.set(normalized, [projectPath]);
    }
  };

  for (const projectPath of projectPaths) {
    counts.set(projectPath, 0);
    const noExt = pathWithoutExt(projectPath);
    addKey(noExt, projectPath);
    const base = basename(noExt);
    addKey(base, projectPath);
    const slash = noExt.lastIndexOf("/");
    const dir = slash === -1 ? "" : noExt.slice(0, slash);
    if (dir && basename(dir).toLowerCase() === base.toLowerCase()) {
      folderPrefixes.push({ prefix: dir.toLowerCase() + "/", projectPath });
    }
  }

  for (const file of files) {
    const pending = file.tasks.reduce((sum, task) => sum + (task.completed ? 0 : 1), 0);
    if (pending === 0) continue;
    const matched = new Set<string>();
    if (counts.has(file.path)) matched.add(file.path);

    const lowerPath = pathWithoutExt(file.path).toLowerCase();
    for (const folder of folderPrefixes) {
      if (lowerPath === folder.prefix.slice(0, -1) || lowerPath.startsWith(folder.prefix)) {
        matched.add(folder.projectPath);
      }
    }

    for (const ref of getProjectRefs(app, file.path)) {
      const projects = keyToProjects.get(normalizeRefKey(ref));
      if (projects) for (const projectPath of projects) matched.add(projectPath);
    }

    for (const projectPath of matched) {
      counts.set(projectPath, (counts.get(projectPath) ?? 0) + pending);
    }
  }
  return counts;
}

/** 项目状态归一化：兼容英文状态与模板里的中文状态 */
export function normalizeProjectStatus(raw: unknown): string {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return "active";
  if (["completed", "complete", "done", "完成", "已完成", "归档", "已归档"].includes(value)) return "completed";
  if (["canceled", "cancelled", "取消", "已取消", "废弃"].includes(value)) return "canceled";
  if (["paused", "pause", "on hold", "暂停", "已暂停", "搁置"].includes(value)) return "paused";
  if (["planned", "plan", "计划", "计划中", "待开始", "未开始"].includes(value)) return "planned";
  return "active";
}

function dateKeyOf(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const match = String(value ?? "").trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!match) return "";
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

function dayNumber(dateKey: string): number | null {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

export interface ProjectMeta {
  status: string;
  targetDate: string;
}

/** 读取项目首页 frontmatter 的 status 与目标日期（target_date / deadline 等常见写法） */
export function readProjectMeta(app: App, path: string): ProjectMeta {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return { status: "active", targetDate: "" };
  const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
  if (!frontmatter) return { status: "active", targetDate: "" };
  const status = normalizeProjectStatus(frontmatter.status ?? frontmatter.state);
  const targetRaw =
    frontmatter.target_date ?? frontmatter.targetDate ?? frontmatter.target ?? frontmatter.deadline ?? frontmatter.due ?? "";
  return { status, targetDate: dateKeyOf(targetRaw) };
}

export interface ProjectTaskStats {
  total: number;
  done: number;
  pending: number;
  overdue: number;
  status: string;
  targetDate: string;
}

export type ProjectHealth =
  | { kind: "allDone" }
  | { kind: "overdue"; days: number }
  | null;

/** 项目健康度：全部完成可收尾；过了目标日期仍未结束则提示逾期天数 */
export function computeProjectHealth(stats: ProjectTaskStats, today: string): ProjectHealth {
  const status = normalizeProjectStatus(stats.status);
  if (status === "active" && stats.total > 0 && stats.pending === 0) return { kind: "allDone" };
  if ((status === "active" || status === "planned") && stats.targetDate && stats.targetDate < today) {
    const diff = (dayNumber(today) ?? 0) - (dayNumber(stats.targetDate) ?? 0);
    if (diff > 0) return { kind: "overdue", days: diff };
  }
  return null;
}

/**
 * 统计每个项目的任务完成情况（含已完成任务），口径与 computeProjectPendingCounts 一致：
 * 项目首页自身 + 同名项目文件夹内的笔记 + frontmatter 指向该项目的笔记。
 */
export function computeProjectTaskStats(
  app: App,
  files: ScannedFile[],
  projectPaths: string[],
  today: string,
): Map<string, ProjectTaskStats> {
  const stats = new Map<string, ProjectTaskStats>();
  const keyToProjects = new Map<string, string[]>();
  const folderPrefixes: Array<{ prefix: string; projectPath: string }> = [];

  const addKey = (key: string, projectPath: string) => {
    if (!key) return;
    const normalized = normalizeRefKey(key);
    const list = keyToProjects.get(normalized);
    if (list) {
      if (!list.includes(projectPath)) list.push(projectPath);
    } else {
      keyToProjects.set(normalized, [projectPath]);
    }
  };

  for (const projectPath of projectPaths) {
    const meta = readProjectMeta(app, projectPath);
    stats.set(projectPath, {
      total: 0,
      done: 0,
      pending: 0,
      overdue: 0,
      status: meta.status,
      targetDate: meta.targetDate,
    });
    const noExt = pathWithoutExt(projectPath);
    addKey(noExt, projectPath);
    const base = basename(noExt);
    addKey(base, projectPath);
    const slash = noExt.lastIndexOf("/");
    const dir = slash === -1 ? "" : noExt.slice(0, slash);
    if (dir && basename(dir).toLowerCase() === base.toLowerCase()) {
      folderPrefixes.push({ prefix: dir.toLowerCase() + "/", projectPath });
    }
  }

  for (const file of files) {
    const matched = new Set<string>();
    if (stats.has(file.path)) matched.add(file.path);
    const lowerPath = pathWithoutExt(file.path).toLowerCase();
    for (const folder of folderPrefixes) {
      if (lowerPath === folder.prefix.slice(0, -1) || lowerPath.startsWith(folder.prefix)) {
        matched.add(folder.projectPath);
      }
    }
    for (const ref of getProjectRefs(app, file.path)) {
      const projects = keyToProjects.get(normalizeRefKey(ref));
      if (projects) for (const project of projects) matched.add(project);
    }
    if (matched.size === 0) continue;
    for (const projectPath of matched) {
      const entry = stats.get(projectPath);
      if (!entry) continue;
      for (const task of file.tasks) {
        entry.total += 1;
        if (task.completed) {
          entry.done += 1;
        } else {
          entry.pending += 1;
          const due = dateKeyOf(task.due);
          if (due && due < today) entry.overdue += 1;
        }
      }
    }
  }
  return stats;
}
