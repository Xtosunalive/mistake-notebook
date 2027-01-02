import type { DataAdapter } from "obsidian";
import { t, type MessageKey } from "../i18n";
import type { NotebookState } from "../types";
import { hash16, stripBom } from "../utils";

const tables = ["questions", "paper_links", "cards", "papers", "config", "daily_log", "knowledge", "pending_reviews"] as const;
type Table = typeof tables[number];
const EXTRA_TABLES = ["practice_packages", "deletion_registry", "import_registry"] as const;
type ExtraTable = typeof EXTRA_TABLES[number];
interface Append {
  name: "attempts" | "rounds";
  offset: number;
  prefixHash: string;
  text: string;
}

export interface PendingSave {
  writes: Partial<Record<Table, string>>;
  before: Partial<Record<Table, string>>;
  append?: Append;
  notebooks: string[];
  source?: { paperId: string; original: string | null };
  extra?: { name: ExtraTable; before: string; text: string; generated_at?: string };
  generatedAt?: string;
}

export type SaveStatus = "saved" | "recovering";

export interface SaveReceipt {
  status: SaveStatus;
  changedTables: string[];
  appendName?: "attempts" | "rounds";
  appendedRecords: number;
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

export function saveReceipt(pending: PendingSave, status: SaveStatus): SaveReceipt {
  const changedTables = Object.keys(pending.writes).map(key => t(TABLE_LABELS[key as Table]));
  if (pending.extra) changedTables.push(t(EXTRA_TABLE_LABELS[pending.extra.name]));
  return {
    status,
    changedTables,
    appendName: pending.append?.name,
    appendedRecords: pending.append
      ? pending.append.text.split(/\r\n?|\n/).filter(line => line.trim()).length
      : 0,
    notebooks: pending.notebooks.length,
    source: Boolean(pending.source),
  };
}

export function describeSaveReceipt(receipt: SaveReceipt): string {
  const parts: string[] = [];
  if (receipt.changedTables.length) parts.push(t("写入 {tables}", { tables: receipt.changedTables.join(t("、")) }));
  if (receipt.appendName === "attempts") parts.push(t("追加 {count} 条作答", { count: receipt.appendedRecords }));
  if (receipt.appendName === "rounds") parts.push(t("追加 {count} 条轮次", { count: receipt.appendedRecords }));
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
  private appendComplete = false;

  constructor(private adapter: DataAdapter, private folder: string) {
    this.journal = folder + "/pending-save.json";
  }

  async prepare(
    before: NotebookState, after: NotebookState, notebooks: string[], source?: PendingSave["source"],
    extra?: PendingSave["extra"], beforeAppend?: () => Promise<void>,
  ): Promise<PendingSave> {
    const pending: PendingSave = {
      writes: {},
      before: {},
      notebooks,
      source,
      extra,
      generatedAt: extra?.generated_at,
    };
    for (const key of tables) {
      if (before[key] === after[key]) continue;
      const text = JSON.stringify(after[key], null, 2);
      if (text === JSON.stringify(before[key], null, 2)) continue;
      pending.writes[key] = text + "\n";
      pending.before[key] = hash16(await this.adapter.read(this.folder + "/" + key + ".json"));
    }
    for (const name of ["attempts", "rounds"] as const) {
      const rows = after[name].slice(before[name].length);
      if (!rows.length) continue;
      const raw = await this.adapter.read(this.folder + "/" + name + ".jsonl");
      const separator = stripBom(raw) && !/[\r\n]$/.test(raw) ? "\n" : "";
      const text = separator + rows.map(row => JSON.stringify(row)).join("\n") + "\n";
      pending.append = { name, offset: raw.length, prefixHash: hash16(raw), text };
    }
    if (await this.adapter.exists(this.journal)) throw new Error(t("请先刷新，完成上一次保存"));
    await writeAtomic(this.adapter, this.journal, JSON.stringify(pending), beforeAppend);
    if (pending.append) {
      const { name, offset, text } = pending.append;
      const path = this.folder + "/" + name + ".jsonl";
      try {
        await this.adapter.append(path, text);
        this.appendComplete = true;
      } catch (error) {
        // 一旦开始写入就保留原流水 ID，按已写长度补齐后缀。
        if ((await this.adapter.read(path)).length === offset) {
          await this.clear();
          throw error;
        }
      }
    }
    return pending;
  }

  private async finishAppend(entry: Append): Promise<void> {
    if (entry.name !== "attempts" && entry.name !== "rounds") throw new Error(t("无法识别记录类型"));
    const path = this.folder + "/" + entry.name + ".jsonl";
    const raw = await this.adapter.read(path);
    const suffix = raw.slice(entry.offset);
    if (raw.length < entry.offset || hash16(raw.slice(0, entry.offset)) !== entry.prefixHash || !entry.text.startsWith(suffix)) {
      throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
    }
    if (suffix.length < entry.text.length) await this.adapter.append(path, entry.text.slice(suffix.length));
    this.appendComplete = true;
  }

  async recover(): Promise<PendingSave | null> {
    if (!(await this.adapter.exists(this.journal))) return null;
    const pending: PendingSave = JSON.parse(stripBom(await this.adapter.read(this.journal)));
    // 恢复前逐表核对，跳过已完成的步骤，避免回滚同步工具或用户稍后的修改。
    for (const key of tables) {
      const text = pending.writes[key];
      if (text === undefined) continue;
      const path = this.folder + "/" + key + ".json";
      const current = await this.adapter.read(path);
      if (current === text) delete pending.writes[key];
      else if (hash16(current) !== pending.before[key]) throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
    }
    if (pending.extra) {
      const path = this.folder + "/" + pending.extra.name + ".json";
      const current = await this.adapter.exists(path) ? await this.adapter.read(path) : "";
      if (current !== pending.extra.text && hash16(current) !== pending.extra.before) {
        throw new Error(t("{path} 已被其他操作修改，请核对后恢复", { path }));
      }
    }
    await this.writeTables(pending);
    return pending;
  }

  async writeTables(pending: PendingSave): Promise<void> {
    if (pending.append && !this.appendComplete) await this.finishAppend(pending.append);
    for (const key of tables) {
      const text = pending.writes[key];
      if (text !== undefined) await writeAtomic(this.adapter, this.folder + "/" + key + ".json", text);
    }
    if (pending.extra) await writeAtomic(this.adapter, this.folder + "/" + pending.extra.name + ".json", pending.extra.text);
  }

  clear(): Promise<void> {
    return this.adapter.remove(this.journal);
  }

  get appendCommitted(): boolean {
    return this.appendComplete;
  }
}
