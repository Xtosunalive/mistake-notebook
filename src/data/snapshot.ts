import type {
  DecodedSnapshotEntry,
  DashboardData,
  JDashboardSettings,
  ScannedFile,
  SnapshotTaskTuple,
  TaskItem,
} from "../types";
import { basename } from "../utils/misc";

/**
 * 扫描快照（scan-snapshot.json）的编码 / 解码与校验。
 * 对应反编译包中的 vu / Rn / _u / ke / xr / wu / Su / Mu / vr / ku / _r / wr。
 *
 * 快照让插件启动时可以先秒开上次的统计结果（stale），后台再全量核对。
 */

export interface SnapshotLimits {
  maxEntries: number;
  maxBytes: number;
}

export const SNAPSHOT_LIMITS: SnapshotLimits = { maxEntries: 40000, maxBytes: 6291456 };

export interface SnapshotMeta {
  version: string;
  fingerprint: string;
  savedAt?: number;
}

/**
 * 设置指纹：只有影响扫描 / 统计口径的四项设置会改变指纹。
 * 指纹不一致时旧快照会被直接丢弃，避免展示过期口径的数据。
 */
export function settingsFingerprint(settings: JDashboardSettings): string {
  const source = [
    "scanner:tags-v2,tasks-v3",
    `scope:${settings.progressScope}`,
    `progress:${settings.progressExcludeFolders}`,
    `todo:${settings.todoExcludeFolders}`,
    `stats:${settings.statsExcludeFolders}`,
  ]
    .join("\0")
    .trim();
  return fnv1aHex(source);
}

/** FNV-1a 32 位哈希（十六进制、8 位补零） */
export function fnv1aHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** 把快照中的任务数组还原成 TaskItem；不合法返回 null */
function decodeTaskEntry(raw: unknown, path: string): TaskItem | null {
  if (!Array.isArray(raw) || raw.length < 7) return null;
  const [line, text, completed, indent, marker, priority, tags] = raw as unknown[];
  if (
    typeof text !== "string" ||
    !isFiniteNumber(line) ||
    line < 0 ||
    (completed !== 0 && completed !== 1) ||
    !isFiniteNumber(indent) ||
    indent < 0 ||
    typeof marker !== "string" ||
    marker.length === 0 ||
    !isFiniteNumber(priority) ||
    !isStringArray(tags)
  ) {
    return null;
  }
  const optionalString = (value: unknown) =>
    typeof value === "string" && value.length > 0 ? value : undefined;
  return {
    path,
    line: Math.floor(line),
    text,
    completed: completed === 1,
    indent: Math.floor(indent),
    marker,
    priority,
    tags: [...tags],
    due: optionalString(raw[7]),
    start: optionalString(raw[8]),
    done: optionalString(raw[9]),
  };
}

/** 把 TaskItem 压缩为快照数组 [line, text, completed(0/1), indent, marker, priority, tags, due, start, done] */
function encodeTaskEntry(task: TaskItem): SnapshotTaskTuple {
  return [
    task.line,
    task.text,
    task.completed ? 1 : 0,
    task.indent,
    task.marker,
    task.priority,
    task.tags,
    task.due ?? "",
    task.start ?? "",
    task.done ?? "",
  ];
}

/** 校验并还原快照中的单个文件条目；不合法返回 null */
function decodeFileEntry(raw: unknown): DecodedSnapshotEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  if (
    typeof entry.path !== "string" ||
    entry.path.length === 0 ||
    entry.path.startsWith("/") ||
    entry.path.startsWith("\\") ||
    entry.path.includes("\\") ||
    entry.path.split("/").some((segment) => segment === ".." || segment === "") ||
    !isFiniteNumber(entry.mtime) ||
    entry.mtime <= 0 ||
    !isFiniteNumber(entry.ctime) ||
    entry.ctime <= 0 ||
    !isStringArray(entry.tags) ||
    !Array.isArray(entry.tasks)
  ) {
    return null;
  }
  const tasks: TaskItem[] = [];
  for (const rawTask of entry.tasks) {
    const task = decodeTaskEntry(rawTask, entry.path);
    if (!task) return null;
    tasks.push(task);
  }
  return {
    path: entry.path,
    mtime: entry.mtime,
    ctime: entry.ctime,
    tasks,
    tags: [...entry.tags],
  };
}

/** 把缓存条目序列化为快照 JSON 文本；超过条数或字节上限时返回 null */
export function encodeSnapshot(
  entries: DecodedSnapshotEntry[],
  meta: SnapshotMeta,
  limits: SnapshotLimits = SNAPSHOT_LIMITS,
): string | null {
  if (entries.length > limits.maxEntries) return null;
  const snapshot = {
    schema: 1 as const,
    version: meta.version,
    fingerprint: meta.fingerprint,
    savedAt: meta.savedAt ?? Date.now(),
    entries: [...entries]
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((entry) => ({
        path: entry.path,
        mtime: entry.mtime,
        ctime: entry.ctime,
        tags: entry.tags,
        tasks: entry.tasks.map(encodeTaskEntry),
      })),
  };
  let json: string;
  try {
    json = JSON.stringify(snapshot);
  } catch (err) {
    return null;
  }
  return utf8ByteLength(json) > limits.maxBytes ? null : json;
}

/** 计算字符串的 UTF-8 字节数 */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 128) bytes += 1;
    else if (code < 2048) bytes += 2;
    else if (code >= 55296 && code <= 56319) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** 用缓存条目列表聚合出仪表盘所需的 DashboardData */
export function buildScanResult(entries: DecodedSnapshotEntry[]): DashboardData {
  const files: ScannedFile[] = [];
  let totalTasks = 0;
  let completedTasks = 0;
  for (const entry of entries) {
    files.push({
      path: entry.path,
      name: basename(entry.path),
      mtime: entry.mtime,
      ctime: entry.ctime,
      tags: entry.tags,
      tasks: entry.tasks,
    });
    totalTasks += entry.tasks.length;
    completedTasks += entry.tasks.reduce((sum, task) => sum + (task.completed ? 1 : 0), 0);
  }
  return { files, totalTasks, completedTasks };
}

/** 解析快照 JSON 并校验版本、指纹；不合法返回 null，合法则返回去重后的文件条目 */
export function decodeSnapshot(json: string, meta: Pick<SnapshotMeta, "version" | "fingerprint">): DecodedSnapshotEntry[] | null {
  if (typeof json !== "string" || json.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const snapshot = parsed as Record<string, unknown>;
  if (
    snapshot.schema !== 1 ||
    typeof snapshot.version !== "string" ||
    snapshot.version !== meta.version ||
    typeof snapshot.fingerprint !== "string" ||
    snapshot.fingerprint !== meta.fingerprint ||
    !Array.isArray(snapshot.entries)
  ) {
    return null;
  }
  const entries: DecodedSnapshotEntry[] = [];
  const seen = new Set<string>();
  for (const rawEntry of snapshot.entries) {
    const entry = decodeFileEntry(rawEntry);
    if (!entry) continue;
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    entries.push(entry);
  }
  return entries;
}

/** 供外部构造快照中单条任务元组的工具（测试 / 调试用） */
export { encodeTaskEntry };