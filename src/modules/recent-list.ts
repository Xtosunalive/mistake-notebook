import { moment } from "../utils/moment";
import { App } from "obsidian";
import { setLucideIcon as setIcon } from "../ui/lucide-icon";
import type { AnimationMode, DashboardData, ScannedFile } from "../types";
import { animateIn } from "../utils/motion";
import { pathMatchesFolders, splitFolders } from "../utils/misc";
import { openFileAtLine } from "../utils/vault";
import { computeProjectHealth, type ProjectTaskStats } from "../utils/project";

/**
 * 「最近笔记 / 项目跟踪 / 最近创作」共用的最近文件列表。
 * 对应反编译包中的 re（RecentList）与 Ur（fileIconFor）。
 */

export interface RecentListOptions {
  /** 逗号分隔的文件夹配置；留空表示全库 */
  folders: string;
  maxItems: number;
  emptyText: string;
  /** 新增：列表行显示该文件的未完成任务数（用于「项目跟踪」） */
  showTaskStats?: boolean;
  /** 额外的文件过滤条件（例如项目跟踪只保留 type: project 的首页） */
  filter?: (file: ScannedFile) => boolean;
  /** 覆盖默认的单文件待办计数（项目跟踪使用跨笔记聚合后的待办数） */
  taskCounts?: Map<string, number>;
  /** 项目跟踪：跨笔记聚合后的完成 / 待办 / 逾期与目标日期，用于健康度提示 */
  taskStats?: Map<string, ProjectTaskStats>;
}

function localTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** 根据文件名 / 扩展名选择 Obsidian 图标名 */
export function fileIconFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".excalidraw.md")) return "pen-tool";
  if (lower.endsWith(".smm.md") || lower.endsWith(".smmp.md")) return "network";
  const dot = name.lastIndexOf(".");
  const ext = dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
  if (ext === "md") return "file-text";
  if (ext === "canvas" || ext === "drawio") return "palette";
  if (ext === "excalidraw") return "pen-tool";
  if (["smm", "xmind", "mm", "mmap", "mindmap", "opml"].includes(ext)) return "network";
  if (ext === "mmd" || ext === "mermaid") return "workflow";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) return "image";
  if (["mp3", "wav", "ogg", "m4a"].includes(ext)) return "music";
  if (["mp4", "mov", "webm"].includes(ext)) return "film";
  return "file";
}

export class RecentListModule {
  private app: App;
  private bodyEl: HTMLElement;
  private lastSignature = "";

  constructor(bodyEl: HTMLElement, app: App) {
    this.app = app;
    this.bodyEl = bodyEl;
  }

  update(data: DashboardData, opts: RecentListOptions, animation: AnimationMode = "always"): void {
    const folders = splitFolders(opts.folders);
    const items = data.files
      .filter((file) => folders.length === 0 || pathMatchesFolders(file.path, folders))
      .filter((file) => (opts.filter ? opts.filter(file) : true))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, opts.maxItems);
    const pendingByPath = new Map<string, number>();
    if (opts.showTaskStats) {
      if (opts.taskStats) {
        for (const [path, stat] of opts.taskStats) pendingByPath.set(path, stat.pending);
      } else if (opts.taskCounts) {
        for (const [path, count] of opts.taskCounts) pendingByPath.set(path, count);
      } else {
        for (const file of data.files) {
          pendingByPath.set(file.path, file.tasks.filter((task) => !task.completed).length);
        }
      }
    }
    const today = localTodayKey();
    const signature =
      `${opts.emptyText}|` +
      items
        .map((file) => {
          const stat = opts.taskStats?.get(file.path);
          const statSig = stat ? `${stat.total}/${stat.done}/${stat.pending}/${stat.overdue}/${stat.status}/${stat.targetDate}` : "";
          return `${file.path}@${file.mtime}@${opts.showTaskStats ? (pendingByPath.get(file.path) ?? 0) : ""}@${statSig}`;
        })
        .join("|");
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (animation === "auto" && !changed) return;
    const animate = animation === "always" || (animation === "auto" && changed);

    this.bodyEl.empty();
    if (items.length === 0) {
      const empty = this.bodyEl.createDiv({ cls: "jd-empty" });
      const icon = empty.createSpan({ cls: "jd-empty-icon" });
      setIcon(icon, "inbox");
      icon.setAttribute("aria-hidden", "true");
      empty.createSpan({ text: opts.emptyText });
      animateIn(this.bodyEl, ".jd-empty", animate);
      return;
    }

    const list = this.bodyEl.createDiv({ cls: "jd-recent-list" });
    for (const file of items) {
      const stat = opts.taskStats?.get(file.path);
      const health = stat ? computeProjectHealth(stat, today) : null;
      const tipParts = [file.path];
      if (stat) {
        tipParts.push(`完成 ${stat.done}/${stat.total}`, `剩余 ${stat.pending}`);
        if (stat.overdue > 0) tipParts.push(`逾期 ${stat.overdue}`);
        if (stat.targetDate) tipParts.push(`目标 ${stat.targetDate}`);
      }
      const row = list.createDiv({
        cls: "jd-recent-row",
        attr: { role: "button", tabindex: "0", "aria-label": file.path, "data-jd-tip": tipParts.join(" · ") },
      });
      const icon = row.createSpan({ cls: "jd-recent-icon" });
      setIcon(icon, fileIconFor(file.name));
      icon.setAttribute("aria-hidden", "true");
      row.createEl("span", { cls: "jd-recent-link" }).setText(file.name);
      if (health?.kind === "allDone") {
        row.createSpan({ cls: "jd-recent-health is-done", text: "可结束" });
      } else if (health?.kind === "overdue") {
        row.createSpan({ cls: "jd-recent-health is-overdue", text: `逾期 ${health.days} 天` });
      }
      if (opts.showTaskStats) {
        const pendingCount = pendingByPath.get(file.path) ?? 0;
        if (pendingCount > 0) {
          row.createSpan({ cls: "jd-recent-task-count", text: `${pendingCount} 项待办` });
        }
      }
      row.createSpan({ cls: "jd-recent-time", text: moment(file.mtime).format("MM-DD HH:mm") });
      const open = () => void openFileAtLine(this.app, file.path);
      row.addEventListener("click", open);
      row.addEventListener("keydown", (ev) => {
        if (ev.target !== row) return;
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          open();
        }
      });
    }
    animateIn(this.bodyEl, ".jd-recent-row", animate);
  }
}