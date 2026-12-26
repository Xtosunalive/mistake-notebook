import type { DataAdapter } from "obsidian";
import type { NotebookState } from "../types";
import { stripBom } from "../utils";

const tables = ["questions", "paper_links", "cards", "papers", "config", "daily_log"] as const;
type Table = typeof tables[number];
interface Append {
  name: "attempts" | "rounds";
  offset: number;
  text: string;
}

export interface PendingSave {
  writes: Partial<Record<Table, string>>;
  append?: Append;
  notebooks: string[];
  source?: { paperId: string; original: string | null };
}

export async function writeAtomic(adapter: DataAdapter, path: string, text: string): Promise<void> {
  const temporary = path + ".tmp";
  await adapter.write(temporary, text);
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

  async prepare(before: NotebookState, after: NotebookState, notebooks: string[], source?: PendingSave["source"]): Promise<PendingSave> {
    const pending: PendingSave = { writes: {}, notebooks, source };
    for (const key of tables) {
      if (before[key] === after[key]) continue;
      const text = JSON.stringify(after[key], null, 2);
      if (text !== JSON.stringify(before[key], null, 2)) pending.writes[key] = text + "\n";
    }
    for (const name of ["attempts", "rounds"] as const) {
      const rows = after[name].slice(before[name].length);
      if (!rows.length) continue;
      const raw = await this.adapter.read(this.folder + "/" + name + ".jsonl");
      const separator = stripBom(raw) && !/[\r\n]$/.test(raw) ? "\n" : "";
      const text = separator + rows.map(row => JSON.stringify(row)).join("\n") + "\n";
      pending.append = { name, offset: raw.length, text };
    }
    await writeAtomic(this.adapter, this.journal, JSON.stringify(pending));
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
    if (entry.name !== "attempts" && entry.name !== "rounds") throw new Error("未知流水类型");
    const path = this.folder + "/" + entry.name + ".jsonl";
    const raw = await this.adapter.read(path);
    const suffix = raw.slice(entry.offset);
    if (raw.length < entry.offset || !entry.text.startsWith(suffix)) {
      throw new Error(path + " 已被其他操作修改，请核对后恢复");
    }
    if (suffix.length < entry.text.length) await this.adapter.append(path, entry.text.slice(suffix.length));
  }

  async recover(): Promise<PendingSave | null> {
    if (!(await this.adapter.exists(this.journal))) return null;
    const pending: PendingSave = JSON.parse(stripBom(await this.adapter.read(this.journal)));
    await this.writeTables(pending);
    return pending;
  }

  async writeTables(pending: PendingSave): Promise<void> {
    if (pending.append && !this.appendComplete) await this.finishAppend(pending.append);
    for (const key of tables) {
      const text = pending.writes[key];
      if (text !== undefined) await writeAtomic(this.adapter, this.folder + "/" + key + ".json", text);
    }
  }

  clear(): Promise<void> {
    return this.adapter.remove(this.journal);
  }
}
