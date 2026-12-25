import { App, TFile } from "obsidian";
import type {
  CachedFileEntry,
  DashboardData,
  DecodedSnapshotEntry,
  TaskItem,
} from "../types";
import { parseTaskLines } from "./task-parser";

/**
 * 全库文件扫描器（VaultScanner）。
 * 对应反编译包中的 mu / br / yr / bu / yu / xu / us。
 *
 * 只扫描 Markdown 与「创作类」扩展名（canvas / excalidraw / 思维导图等），
 * 按 mtime + ctime 命中内存缓存，避免每次刷新都读盘。
 */

/** 同时读取并解析的文件数上限 */
const SCAN_CONCURRENCY = 8;

/** 参与统计的创作类扩展名（这些文件不解析任务，只计入文件条目） */
const CREATION_EXTENSIONS = new Set([
  "canvas",
  "excalidraw",
  "xmind",
  "mm",
  "mmap",
  "mindmap",
  "opml",
  "drawio",
  "mmd",
  "mermaid",
]);

/** 是否为绘图 / 导图类 Markdown（.excalidraw.md / .smm.md / .smmp.md），这类文件不参与文本统计 */
export function isDrawingNote(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".excalidraw.md") || lower.endsWith(".smm.md") || lower.endsWith(".smmp.md");
}

/** 合并正文行内标签与 frontmatter tags/tag；保留原有 # 前缀格式并去重 */
export function collectFileTags(cache: any): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const add = (raw: unknown) => {
    if (raw === undefined || raw === null) return;
    if (typeof raw === "string") {
      const value = raw.trim();
      if (!value) return;
      // 模板里的占位标签（如 <标签1>）不计入真实标签
      if (value.includes("<") || value.includes(">")) return;
      const tag = value.startsWith("#") ? value : `#${value}`;
      if (tag === "#") return;
      if (seen.has(tag)) return;
      seen.add(tag);
      result.push(tag);
      return;
    }
    if (Array.isArray(raw)) {
      for (const item of raw) add(item);
    }
  };

  for (const item of cache?.tags ?? []) add(item?.tag);
  const frontmatter = cache?.frontmatter;
  if (frontmatter) {
    for (const key of ["tags", "tag"]) {
      const raw = frontmatter[key];
      if (typeof raw === "string") {
        for (const piece of raw.split(/[,，;；\s]+/)) add(piece);
      } else {
        add(raw);
      }
    }
  }
  return result;
}

export class VaultScanner {
  private cache = new Map<string, CachedFileEntry>();
  private scanToken = 0;
  private cacheVersion = 0;

  /** 缓存版本号，每次有文件条目变化时自增（快照写入据此去重） */
  get version(): number {
    return this.cacheVersion;
  }

  /** 使某个路径的缓存失效（文件被修改 / 删除 / 重命名时） */
  invalidate(path: string): void {
    if (this.cache.delete(path)) this.cacheVersion++;
  }

  /** 用快照里的条目填充缓存（已存在的不覆盖） */
  hydrate(entries: DecodedSnapshotEntry[]): void {
    for (const entry of entries) {
      if (this.cache.has(entry.path)) continue;
      this.cacheVersion++;
      this.cache.set(entry.path, {
        mtime: entry.mtime,
        ctime: entry.ctime,
        tasks: entry.tasks,
        completed: entry.tasks.reduce((sum, task) => sum + (task.completed ? 1 : 0), 0),
        tags: entry.tags,
      });
    }
  }

  /** 导出缓存条目（用于写入快照，encodeSnapshot 会把任务压缩成数组元组） */
  exportEntries(): DecodedSnapshotEntry[] {
    const entries: DecodedSnapshotEntry[] = [];
    for (const [path, entry] of this.cache) {
      entries.push({ path, mtime: entry.mtime, ctime: entry.ctime, tasks: entry.tasks, tags: entry.tags });
    }
    return entries;
  }

  /**
   * 全量扫描 vault（带缓存）。若扫描过程中又触发了新的 scan，旧的调用会返回 null。
   */
  async scan(app: App): Promise<DashboardData | null> {
    const token = ++this.scanToken;
    const files = app.vault
      .getFiles()
      .filter((file) => file.extension === "md" || CREATION_EXTENSIONS.has(file.extension));
    const cached: Array<CachedFileEntry | undefined> = new Array(files.length);
    const pending: number[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const entry = this.cache.get(file.path);
      if (entry && entry.mtime === file.stat.mtime && entry.ctime === file.stat.ctime) {
        cached[i] = entry;
      } else {
        pending.push(i);
      }
    }

    const scanned = new Map<number, CachedFileEntry | undefined>();
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        if (token !== this.scanToken) return;
        const index = pending[cursor++];
        const file = files[index];
        const entry = await this.scanFile(app, file);
        if (token !== this.scanToken) return;
        if (entry) {
          this.cache.set(file.path, entry);
          this.cacheVersion++;
        }
        scanned.set(index, entry);
      }
    };
    const workers = Math.min(SCAN_CONCURRENCY, pending.length);
    if (workers > 0) await Promise.all(Array.from({ length: workers }, () => worker()));
    if (token !== this.scanToken) return null;

    // 清理已不存在的文件缓存
    const alive = new Set(files.map((file) => file.path));
    for (const path of [...this.cache.keys()]) {
      if (!alive.has(path) && this.cache.delete(path)) this.cacheVersion++;
    }

    const result: DashboardData = { files: [], totalTasks: 0, completedTasks: 0 };
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const entry = scanned.has(i) ? scanned.get(i) : cached[i];
      if (!entry) continue;
      result.files.push({
        path: file.path,
        name: file.name,
        mtime: entry.mtime,
        ctime: entry.ctime,
        tags: entry.tags,
        tasks: entry.tasks,
      });
      result.totalTasks += entry.tasks.length;
      result.completedTasks += entry.completed;
    }
    return result;
  }

  /** 扫描单个文件并解析任务 / 标签；读盘失败返回 undefined */
  private async scanFile(app: App, file: TFile): Promise<CachedFileEntry | undefined> {
    try {
      if (file.extension !== "md" || isDrawingNote(file.name)) {
        return { mtime: file.stat.mtime, ctime: file.stat.ctime, tasks: [], completed: 0, tags: [] };
      }
      const content = await app.vault.cachedRead(file);
      const tasks: TaskItem[] = parseTaskLines(content, file.path);
      const cache = app.metadataCache.getFileCache(file);
      const tags = collectFileTags(cache);
      return {
        mtime: file.stat.mtime,
        ctime: file.stat.ctime,
        tasks,
        completed: tasks.reduce((sum, task) => sum + (task.completed ? 1 : 0), 0),
        tags,
      };
    } catch (err) {
      return undefined;
    }
  }
}