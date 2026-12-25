import { App, getAllTags } from "obsidian";

/**
 * 全库标签索引（TagIndex）。
 * 对应反编译包中的 fi / di：从 metadataCache 收集所有标签（含嵌套标签的每一级），
 * 按「出现次数 → 最近修改时间 → 首次出现顺序」排序，供快速记录里的 # 标签补全使用。
 */

interface TagRecord {
  displayName: string;
  count: number;
  modifiedTime: number;
  order: number;
}

/** 判断 metadataCache 是否已就绪时抽样的文件数 */
const READY_SAMPLE = 24;

/** 去掉开头 # 并小写，作为标签键 */
function tagKey(tag: string): string {
  return tag.trim().replace(/^#/, "").toLowerCase();
}

/** 去掉开头 #，保留原始大小写，作为展示名 */
function tagDisplay(tag: string): string {
  return tag.trim().replace(/^#/, "");
}

/** 比较两个候选展示名的优先级：出现次数多优先 → 修改时间新优先 → 顺序靠前优先 */
function compareTagRank(a: TagRecord, b: TagRecord): number {
  if (a.count !== b.count) return b.count - a.count;
  if (a.modifiedTime !== b.modifiedTime) return b.modifiedTime - a.modifiedTime;
  return a.order - b.order;
}

export class TagIndex {
  private app: App;
  private suggestions: string[] = [];
  private readyPromise: Promise<void> | null = null;
  private waitCleanup: (() => void) | null = null;

  constructor(app: App) {
    this.app = app;
  }

  getSnapshot(): { suggestions: string[] } {
    return { suggestions: this.suggestions };
  }

  /** 确保索引已构建；首次调用会等待 metadataCache 就绪后再构建 */
  ensureReady(): Promise<void> {
    if (this.readyPromise === null) {
      this.readyPromise = this.waitForResolved().then(() => this.rebuild());
    }
    return this.readyPromise;
  }

  invalidate(): void {
    this.readyPromise = null;
  }

  dispose(): void {
    this.waitCleanup?.();
    this.waitCleanup = null;
    this.readyPromise = null;
    this.suggestions = [];
  }

  private waitForResolved(): Promise<void> {
    if (this.isCacheReady()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let intervalId = 0;
      const cleanup = () => {
        window.clearInterval(intervalId);
        this.app.metadataCache.offref(resolvedRef);
        if (this.waitCleanup === cleanup) this.waitCleanup = null;
      };
      const done = () => {
        cleanup();
        resolve();
      };
      const resolvedRef = this.app.metadataCache.on("resolved", done);
      intervalId = window.setInterval(() => {
        if (this.isCacheReady()) done();
      }, 500);
      this.waitCleanup = cleanup;
    });
  }

  private isCacheReady(): boolean {
    const files = this.app.vault.getMarkdownFiles();
    if (files.length === 0) return true;
    const sampleCount = Math.min(files.length, READY_SAMPLE);
    const stride = Math.max(1, Math.floor(files.length / sampleCount));
    let checked = 0;
    for (let i = 0; i < files.length && checked < sampleCount; i += stride, checked++) {
      if (this.app.metadataCache.getFileCache(files[i]) === null) return false;
    }
    return checked > 0;
  }

  private rebuild(): void {
    try {
      const records = new Map<string, TagRecord>();
      let order = 0;
      for (const file of this.app.vault.getMarkdownFiles()) {
        const cache = this.app.metadataCache.getFileCache(file);
        if (cache === null) continue;
        const tags = getAllTags(cache) ?? [];
        const mtime = file.stat.mtime;
        for (const rawTag of tags) {
          const key = tagKey(rawTag);
          const display = tagDisplay(rawTag);
          if (key.length === 0 || display.length === 0) continue;
          const keyParts = key.split("/");
          const displayParts = display.split("/");
          let keyPath = "";
          let displayPath = "";
          for (let i = 0; i < keyParts.length; i++) {
            keyPath = keyPath ? `${keyPath}/${keyParts[i]}` : keyParts[i];
            displayPath = displayPath
              ? `${displayPath}/${displayParts[i] ?? keyParts[i]}`
              : (displayParts[i] ?? keyParts[i]);
            if (!keyPath) continue;
            const existing = records.get(keyPath);
            if (existing === undefined) {
              records.set(keyPath, { displayName: displayPath, count: 1, modifiedTime: mtime, order });
            } else {
              existing.count++;
              existing.modifiedTime = Math.max(existing.modifiedTime, mtime);
              existing.order = Math.min(existing.order, order);
              if (
                displayPath !== existing.displayName &&
                compareTagRank(
                  { displayName: displayPath, count: existing.count, modifiedTime: mtime, order },
                  existing,
                ) < 0
              ) {
                existing.displayName = displayPath;
              }
            }
          }
          order++;
        }
      }
      const sorted = Array.from(records.entries(), ([key, record]) => ({
        name: record.displayName,
        count: record.count,
        key,
      }));
      sorted.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
      this.suggestions = sorted.map((item) => item.name);
    } catch (err) {
      console.error("[J Dashboard] 标签索引构建失败", err);
      this.suggestions = [];
    }
  }
}