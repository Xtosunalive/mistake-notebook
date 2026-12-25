import { DataAdapter, normalizePath } from "obsidian";
import { normalizeTalosTasksDocumentDetailed, type TalosLoadProblem } from "./engine";
import { TalosTasksDocument } from "./types";

/**
 * tasks.json 的底层读写。
 * 默认位于隐藏目录 .j-dashboard/ 下，不属于 Obsidian 笔记索引，因此直接通过 vault.adapter 操作。
 *
 * 数据安全约定：
 * - 写前生成当日备份 `tasks.json.bak-YYYYMMDD`（默认保留 3 份）；
 * - 写前若发现磁盘内容在上次读取 / 写入后被外部改过，先把外部版本另存为 `tasks.json.conflict-*`；
 * - 写入后校验读回内容与大小，不一致自动重试一次，仍失败则报错。
 */
export interface TalosTaskStoreOptions {
  /** 每日备份保留份数，0 表示关闭；默认 3 */
  maxBackups?: number;
  /** 冲突副本保留份数；默认 20 */
  maxConflictCopies?: number;
}

export interface TalosReadResult {
  doc: TalosTasksDocument | null;
  problems: TalosLoadProblem[];
  rawText: string | null;
}

export interface TalosWriteResult {
  /** 写入前检测到外部修改时，旧的外部版本另存到的路径 */
  conflictPath: string | null;
}

const DEFAULT_MAX_BACKUPS = 3;
const DEFAULT_MAX_CONFLICT_COPIES = 20;

export class TalosTaskStore {
  private maxBackups: number;
  private maxConflictCopies: number;
  /** 上一次读取或写入后的磁盘内容，用于检测外部修改 */
  private lastKnownContent: string | null = null;

  constructor(
    private adapter: DataAdapter,
    private path: string,
    opts: TalosTaskStoreOptions = {},
  ) {
    this.maxBackups = Math.max(0, Math.floor(opts.maxBackups ?? DEFAULT_MAX_BACKUPS));
    this.maxConflictCopies = Math.max(1, Math.floor(opts.maxConflictCopies ?? DEFAULT_MAX_CONFLICT_COPIES));
  }

  get normalizedPath(): string {
    return normalizePath(this.path);
  }

  /** 读取任务文档与结构问题；文件不存在返回 null；JSON 非法时抛错，由上层禁止写入 */
  async readDetailed(): Promise<TalosReadResult> {
    const path = this.normalizedPath;
    if (!(await this.adapter.exists(path))) {
      this.lastKnownContent = null;
      return { doc: null, problems: [], rawText: null };
    }
    let text: string;
    try {
      text = await this.adapter.read(path);
    } catch (err) {
      throw new Error(`读取 ${path} 失败：${errorMessage(err)}`);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw new Error(`${path} 不是有效 JSON：${errorMessage(err)}`);
    }
    let normalized;
    try {
      normalized = normalizeTalosTasksDocumentDetailed(raw);
    } catch (err) {
      throw new Error(`${path} 格式不符合任务池文档：${errorMessage(err)}`);
    }
    this.lastKnownContent = text;
    return { doc: normalized.doc, problems: normalized.problems, rawText: text };
  }

  /** 兼容旧调用：只取文档 */
  async readDocument(): Promise<TalosTasksDocument | null> {
    return (await this.readDetailed()).doc;
  }

  /** 读取磁盘上的原始文本（用于导出损坏文件） */
  async readRawText(): Promise<string | null> {
    const path = this.normalizedPath;
    if (!(await this.adapter.exists(path))) return null;
    return this.adapter.read(path);
  }

  /** 在任务池同目录写入辅助副本（导出原文件 / 损坏文件备份） */
  async writeAuxFile(targetPath: string, content: string): Promise<void> {
    const path = normalizePath(targetPath);
    await this.ensureParentFolders(path);
    await this.adapter.write(path, content);
  }

  async writeDocument(doc: TalosTasksDocument): Promise<TalosWriteResult> {
    const path = this.normalizedPath;
    try {
      await this.ensureParentFolders(path);
      const existingText = (await this.adapter.exists(path)) ? await this.adapter.read(path) : null;

      if (existingText && existingText.trim()) {
        await this.ensureDailyBackup(path, existingText).catch((err) => {
          console.warn("[j-dashboard] 生成任务池每日备份失败", err);
        });
      }

      let conflictPath: string | null = null;
      if (existingText !== null && this.lastKnownContent !== null && existingText !== this.lastKnownContent) {
        // 外部（CLI、其他设备、云同步）修改过文件：先保留外部版本，再写入当前版本
        conflictPath = await this.writeConflictCopy(path, existingText);
      }

      const content = JSON.stringify(doc, null, 2) + "\n";
      await this.writeVerified(path, content);
      this.lastKnownContent = content;
      return { conflictPath };
    } catch (err) {
      throw new Error(`写入 ${path} 失败：${errorMessage(err)}`);
    }
  }

  /** 写后校验：重新读取并比较内容与大小；失败自动重试一次 */
  private async writeVerified(path: string, content: string): Promise<void> {
    const expectedSize = new TextEncoder().encode(content).length;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.adapter.write(path, content);
        const stat = await this.adapter.stat(path);
        const back = await this.adapter.read(path);
        if (stat && stat.size === expectedSize && back === content) return;
        lastError = new Error(
          `写入校验失败（读回 ${stat?.size ?? "?"} 字节，期望 ${expectedSize} 字节）`,
        );
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async ensureDailyBackup(path: string, existingText: string): Promise<void> {
    if (this.maxBackups <= 0) return;
    const backupPath = `${path}.bak-${stampDate()}`;
    if (!(await this.adapter.exists(backupPath))) {
      await this.adapter.write(backupPath, existingText);
    }
    await this.pruneSiblingFiles(path, ".bak-", this.maxBackups);
  }

  private async writeConflictCopy(path: string, existingText: string): Promise<string> {
    let conflictPath = `${path}.conflict-${stampDateTime()}`;
    let suffix = 2;
    while (await this.adapter.exists(conflictPath)) {
      conflictPath = `${path}.conflict-${stampDateTime()}-${suffix++}`;
    }
    await this.adapter.write(conflictPath, existingText);
    await this.pruneSiblingFiles(path, ".conflict-", this.maxConflictCopies);
    return conflictPath;
  }

  /** 清理同目录下同前缀的历史副本，只保留最新的 keep 份 */
  private async pruneSiblingFiles(path: string, marker: string, keep: number): Promise<void> {
    const slash = path.lastIndexOf("/");
    const dir = slash === -1 ? "" : path.slice(0, slash);
    const base = (slash === -1 ? path : path.slice(slash + 1)) + marker;
    let listed: { files?: string[] } | null = null;
    try {
      listed = await this.adapter.list(dir);
    } catch (err) {
      return;
    }
    const files = (listed?.files ?? []).filter((file) => {
      const name = file.slice(file.lastIndexOf("/") + 1);
      return name.startsWith(base);
    });
    if (files.length <= keep) return;
    files.sort().reverse();
    for (const file of files.slice(keep)) {
      await this.adapter.remove(file).catch(() => undefined);
    }
  }

  /** adapter.mkdir 一次只建一层，逐级补齐父目录 */
  private async ensureParentFolders(filePath: string): Promise<void> {
    const segments = filePath.split("/").filter((segment) => segment.length > 0);
    segments.pop();
    let current = "";
    for (const segment of segments) {
      current = current ? `${current}/${segment}` : segment;
      if (!(await this.adapter.exists(current))) await this.adapter.mkdir(current);
    }
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function stampDate(now: Date = new Date()): string {
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
}

function stampDateTime(now: Date = new Date()): string {
  return `${stampDate(now)}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}