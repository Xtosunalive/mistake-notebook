import type { DataAdapter } from "obsidian";
import { t, type MessageKey } from "../i18n";
import type { NotebookState } from "../types";
import { hash16, stripBom } from "../utils";

export const tables = ["questions", "paper_links", "cards", "papers", "config", "daily_log", "knowledge", "pending_reviews"] as const;
type Table = typeof tables[number];
const EXTRA_TABLES = ["practice_packages", "deletion_registry", "import_registry"] as const;
type ExtraTable = typeof EXTRA_TABLES[number];
export const STREAMS = ["attempts", "rounds"] as const;
type Stream = typeof STREAMS[number];

interface Append {
  name: Stream;
  offset: number;
  prefixHash: string;
  text: string;
}

export interface FileAction { path: string; before: string; content: string | null }

export type Extra = { name: ExtraTable; before: string; text: string; generated_at?: string };

export interface PendingSave {
  version?: 2;
  writes: Partial<Record<Table, string>>;
  before: Partial<Record<Table, string>>;
  /** 旧日志（无 version）字段 */
  append?: Append;
  extra?: Extra;
  /** version 2 日志字段 */
  appends?: Append[];
  extras?: Extra[];
  files?: FileAction[];
  importId?: string;
  notebooks: string[];
  source?: { paperId: string; original: string | null };
  generatedAt?: string;
}

function pendingAppends(pending: PendingSave): Append[] {
  if (pending.version === undefined) return pending.append ? [pending.append] : [];
  return pending.appends ?? [];
}

function pendingExtras(pending: PendingSave): Extra[] {
  if (pending.version === undefined) return pending.extra ? [pending.extra] : [];
  return pending.extras ?? [];
}

/** 导回创建：无 importId，文件均为原本不存在的 Markdown（before 为空串哈希、content 为字符串）。 */
export function isBackupCreation(pending: PendingSave): boolean {
  return pending.importId === undefined && pending.version === 2 && Array.isArray(pending.files)
    && pending.files.length > 0
    && pending.files.every(action => typeof action.content === "string" && action.before === hash16(""));
}

export type SaveStatus = "saved" | "recovering";

export interface SaveReceipt {
  status: SaveStatus;
  changedTables: string[];
  appends: { name: Stream; count: number }[];
  notebooks: number;
  source: boolean;
}

const TABLE_LABELS: Record<Table, MessageKey> = {
  questions: "题目",
  paper_links: "卷题关联",
  cards: "复习卡",
  papers: "卷子",
  config: "复习设置",
  daily_log: "每日统计",
  knowledge: "知识点",
  pending_reviews: "待评作答",
};
const EXTRA_TABLE_LABELS: Record<ExtraTable, MessageKey> = {
  practice_packages: "重练卷清单",
  deletion_registry: "删除恢复登记",
  import_registry: "导入撤销登记",
};

function countLines(text: string): number {
  return text.split(/\r\n?|\n/).filter(line => line.trim()).length;
}

export function saveReceipt(pending: PendingSave, status: SaveStatus): SaveReceipt {
  const changedTables = Object.keys(pending.writes).map(key => t(TABLE_LABELS[key as Table]));
  for (const extra of pendingExtras(pending)) changedTables.push(t(EXTRA_TABLE_LABELS[extra.name]));
  return {
    status,
    changedTables,
    appends: pendingAppends(pending).map(entry => ({ name: entry.name, count: countLines(entry.text) })),
    notebooks: pending.notebooks.length,
    source: Boolean(pending.source),
  };
}

export function describeSaveReceipt(receipt: SaveReceipt): string {
  const parts: string[] = [];
  if (receipt.changedTables.length) parts.push(t("写入 {tables}", { tables: receipt.changedTables.join(t("、")) }));
  for (const entry of receipt.appends) {
    if (entry.name === "attempts") parts.push(t("追加 {count} 条作答", { count: entry.count }));
    if (entry.name === "rounds") parts.push(t("追加 {count} 条轮次", { count: entry.count }));
  }
  if (receipt.notebooks) parts.push(t("同步 {count} 篇随卷错题本", { count: receipt.notebooks }));
  if (receipt.source) parts.push(t("同步原卷"));
  return parts.length ? parts.join(t("；")) : t("写入登记数据");
}

export async function writeAtomic(adapter: DataAdapter, path: string, text: string, beforePublish?: () => Promise<void>): Promise<void> {
  const temporary = path + ".tmp";
  await adapter.write(temporary, text);
  // 未通过最终核验的批次只能留在临时文件，恢复器永远不会重放它。
  if (beforePublish) {
    try {
      await beforePublish();
    } catch (error) {
      await adapter.remove(temporary).catch(() => undefined);
      throw error;
    }
  }
  try {
    await adapter.rename(temporary, path);
  } catch (error) {
    // Windows 上替换已有文件可能失败。新文件（尤其是恢复记录）必须完整发布。
    if (!(await adapter.exists(path))) throw error;
    await adapter.write(path, text);
    await adapter.remove(temporary).catch(() => undefined);
  }
}

/** JSON 和笔记均可重放。流水先追加，恢复时只补未写完的后缀。 */
export class VaultTransaction {
  private readonly journal: string;
  private readonly stashFolder: string;
  private readonly versions: Map<string, string>;
  private appendComplete = false;

  constructor(private adapter: DataAdapter, private folder: string, versions: Map<string, string>) {
    this.journal = folder + "/pending-save.json";
    this.stashFolder = folder + "/pending-stash";
    this.versions = versions;
  }

  private async readCurrent(path: string): Promise<string> {
    return await this.adapter.exists(path) ? await this.adapter.read(path) : "";
  }

  private async verifyVersions(): Promise<void> {
    for (const [name, hash] of this.versions) {
      const path = this.folder + "/" + name + "." + (STREAMS.includes(name as Stream) ? "jsonl" : "json");
      if (hash16(await this.readCurrent(path)) !== hash) {
        throw new Error(t("数据已被其他操作更新，请刷新后重试"));
      }
    }
  }

  async prepare(
    before: NotebookState, after: NotebookState, options: {
      notebooks: string[]; source?: PendingSave["source"];
      extras?: Extra[]; files?: FileAction[]; importId?: string; beforePublish?: () => Promise<void>;
      afterPublish?: () => Promise<void>;
    },
  ): Promise<PendingSave> {
    const { notebooks, source, extras, files, importId, beforePublish, afterPublish } = options;
    const pending: PendingSave = {
      version: 2,
      writes: {},
      before: {},
      notebooks,
      source,
      appends: [],
      extras,
      files,
      importId,
      generatedAt: extras?.find(entry => entry.generated_at)?.generated_at,
    };
    for (const key of tables) {
      if (before[key] === after[key]) continue;
      const text = JSON.stringify(after[key], null, 2);
      if (text === JSON.stringify(before[key], null, 2)) continue;
      pending.writes[key] = text + "\n";
      pending.before[key] = hash16(await this.adapter.read(this.folder + "/" + key + ".json"));
    }
    const appends: Append[] = [];
    for (const name of STREAMS) {
      const rows = after[name].slice(before[name].length);
      if (!rows.length) continue;
      const raw = await this.adapter.read(this.folder + "/" + name + ".jsonl");
      const separator = stripBom(raw) && !/[\r\n]$/.test(raw) ? "\n" : "";
      const text = separator + rows.map(row => JSON.stringify(row)).join("\n") + "\n";
      appends.push({ name, offset: raw.length, prefixHash: hash16(raw), text });
    }
    pending.appends = appends;
    if (await this.adapter.exists(this.journal)) throw new Error(t("请先刷新，完成上一次保存"));
    const temporary = this.journal + ".tmp";
    try {
      await this.adapter.write(temporary, JSON.stringify(pending));
      if (beforePublish) await beforePublish();
      await this.verifyVersions();
      for (const extra of pendingExtras(pending)) {
        if (extra.before !== hash16(await this.readCurrent(this.folder + "/" + extra.name + ".json"))) {
          throw new Error(t("数据已被其他操作更新，请刷新后重试"));
        }
      }
      const backup = isBackupCreation(pending);
      for (const action of files ?? []) {
        if (backup) {
          // 导回创建要求目标文件原本不存在；空文件同样哈希为空串，需显式排除。
          if (await this.adapter.exists(action.path)) {
            throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path: action.path }));
          }
          continue;
        }
        if (action.before !== hash16(await this.readCurrent(action.path))) {
          throw new Error(t("数据已被其他操作更新，请刷新后重试"));
        }
      }
      if (await this.adapter.exists(this.journal)) throw new Error(t("请先刷新，完成上一次保存"));
      await this.adapter.rename(temporary, this.journal);
      try {
        // 正式日志发布后、首个追加前执行回调（Store 补建文件并校验），并再核验一次版本；此时尚未开始追加流水。
        if (afterPublish) {
          await afterPublish();
          await this.verifyVersions();
        }
      } catch (error) {
        await this.adapter.remove(this.journal).catch(() => undefined);
        throw error;
      }
    } catch (error) {
      await this.adapter.remove(temporary).catch(() => undefined);
      throw error;
    }
    const first = pendingAppends(pending)[0];
    if (first) {
      const path = this.folder + "/" + first.name + ".jsonl";
      try {
        await this.adapter.append(path, first.text);
        this.appendComplete = true;
        this.versions.set(first.name, hash16(await this.adapter.read(path)));
      } catch (error) {
        // 一旦开始写入就保留原流水 ID，按已写长度补齐后缀。
        if ((await this.adapter.read(path)).length === first.offset) {
          await this.clear();
          throw error;
        }
      }
    }
    return pending;
  }

  private async checkAppend(entry: Append): Promise<void> {
    const path = this.folder + "/" + entry.name + ".jsonl";
    const raw = await this.readCurrent(path);
    if (raw.length < entry.offset || hash16(raw.slice(0, entry.offset)) !== entry.prefixHash
      || !entry.text.startsWith(raw.slice(entry.offset))) {
      throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
    }
  }

  private async finishAppend(entry: Append): Promise<void> {
    await this.checkAppend(entry);
    const path = this.folder + "/" + entry.name + ".jsonl";
    const raw = await this.adapter.read(path);
    const suffix = raw.slice(entry.offset);
    if (suffix.length < entry.text.length) await this.adapter.append(path, entry.text.slice(suffix.length));
    this.appendComplete = true;
    this.versions.set(entry.name, hash16(raw.slice(0, entry.offset) + entry.text));
  }

  private stashPath(pending: PendingSave, index: number): string {
    return `${this.stashFolder}/${pending.importId}-${index}.md`;
  }

  private async needsFileAction(action: FileAction, stash: string): Promise<boolean> {
    if (action.content === null) {
      // 该移除已执行过时保留现状，避免覆盖用户稍后的修改。
      if (await this.adapter.exists(stash)) return false;
      if (!(await this.adapter.exists(action.path))) return false;
      if (hash16(await this.adapter.read(action.path)) !== action.before) {
        throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path: action.path }));
      }
      return true;
    }
    const current = await this.adapter.exists(action.path) ? await this.adapter.read(action.path) : null;
    if (current === action.content) return false;
    if (current === null || hash16(current) !== action.before) {
      throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path: action.path }));
    }
    return true;
  }

  private async applyFileAction(action: FileAction, stash: string): Promise<void> {
    if (!(await this.needsFileAction(action, stash))) return;
    if (action.content === null) {
      if (!(await this.adapter.exists(this.stashFolder))) await this.adapter.mkdir(this.stashFolder);
      await this.adapter.rename(action.path, stash);
      return;
    }
    await writeAtomic(this.adapter, action.path, action.content);
  }

  private async clearOrphanedStash(): Promise<void> {
    // 无日记时清理遗留的暂存文件；文件夹不存在则直接返回
    if (!(await this.adapter.exists(this.stashFolder))) {
      return;
    }
    const listed = await this.adapter.list(this.stashFolder);
    for (const file of listed.files) {
      // 忽略单个文件删除失败，避免中断整体清理
      await this.adapter.remove(file).catch(() => undefined);
    }
  }

  async recover(authorize?: (pending: PendingSave) => Promise<void>, restoreAssets?: (pending: PendingSave) => Promise<void>): Promise<PendingSave | null> {
    if (!(await this.adapter.exists(this.journal))) {
      await this.clearOrphanedStash();
      return null;
    }
    const pending: PendingSave = JSON.parse(stripBom(await this.adapter.read(this.journal)));
    if (pending.version !== undefined && pending.version !== 2) throw new Error(t("无法识别记录类型"));
    if (pending.files && pending.version !== 2) throw new Error(t("无法识别记录类型"));
    const appends = pendingAppends(pending);
    for (const entry of appends) {
      if (!STREAMS.includes(entry.name)) throw new Error(t("无法识别记录类型"));
    }
    for (const extra of pendingExtras(pending)) {
      if (!EXTRA_TABLES.includes(extra.name)) throw new Error(t("无法识别记录类型"));
    }
    const backup = isBackupCreation(pending);
    if (backup) {
      if (!restoreAssets) throw new Error(t("无法识别记录类型"));
    } else if (pending.files?.length) {
      if (!pending.importId || !authorize) throw new Error(t("无法识别记录类型"));
      await authorize(pending);
    }
    // 恢复前整体核对，全部通过后才开始写入，跳过已完成的步骤。
    for (const entry of appends) await this.checkAppend(entry);
    for (const [index, action] of (pending.files ?? []).entries()) {
      if (backup) {
        const current = await this.adapter.exists(action.path) ? await this.adapter.read(action.path) : null;
        if (current !== null && current !== action.content) {
          throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path: action.path }));
        }
        continue;
      }
      await this.needsFileAction(action, this.stashPath(pending, index));
    }
    for (const key of tables) {
      const text = pending.writes[key];
      if (text === undefined) continue;
      const path = this.folder + "/" + key + ".json";
      const current = await this.adapter.read(path);
      if (current !== text && hash16(current) !== pending.before[key]) {
        throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
      }
    }
    for (const extra of pendingExtras(pending)) {
      const path = this.folder + "/" + extra.name + ".json";
      const current = await this.readCurrent(path);
      if (current !== extra.text && hash16(current) !== extra.before) {
        throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
      }
    }
    // 全部前态检查通过后才补建资产，绝不能走撤销路径。
    if (backup && restoreAssets) await restoreAssets(pending);
    await this.writeTables(pending);
    return pending;
  }

  async writeTables(pending: PendingSave): Promise<void> {
    for (const entry of pendingAppends(pending)) await this.finishAppend(entry);
    if (isBackupCreation(pending)) {
      // 导回创建的文件由回调补建，此处仅验证存在且全文相同，不执行文件动作。
      for (const action of pending.files ?? []) {
        if (!(await this.adapter.exists(action.path)) || await this.adapter.read(action.path) !== action.content) {
          throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path: action.path }));
        }
      }
    } else {
      for (const [index, action] of (pending.files ?? []).entries()) {
        await this.applyFileAction(action, this.stashPath(pending, index));
      }
    }
    for (const key of tables) {
      const text = pending.writes[key];
      if (text !== undefined) {
        await writeAtomic(this.adapter, this.folder + "/" + key + ".json", text);
        this.versions.set(key, hash16(text));
      }
    }
    for (const extra of pendingExtras(pending)) {
      await writeAtomic(this.adapter, this.folder + "/" + extra.name + ".json", extra.text);
    }
  }

  async clear(pending?: PendingSave): Promise<void> {
    await this.adapter.remove(this.journal);
    if (pending && !isBackupCreation(pending)) {
      for (const [index] of (pending.files ?? []).entries()) {
        await this.adapter.remove(this.stashPath(pending, index)).catch(() => undefined);
      }
    }
  }

  get appendCommitted(): boolean {
    return this.appendComplete;
  }
}
