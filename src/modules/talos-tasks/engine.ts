import {
  TalosTask,
  TalosTaskInputSection,
  TalosTaskPatch,
  TalosTaskSection,
  TalosTasksDocument,
  TalosTasksStats,
} from "./types";

/**
 * 独立任务池的纯函数引擎。
 * 规则沿用已验证的任务注册表：
 * - 焦点任务（active_focus）必须提供客观可验证的 done_when；
 * - 完成后写入 completed_at 并移入 historical_focus_pool 顶部；
 * - 不提供删除操作。
 */

/** 与 Talos _VAGUE_DONE_WHEN 保持一致（比较时转小写） */
export const VAGUE_DONE_WHEN: ReadonlySet<string> = new Set([
  "",
  "-",
  "—",
  "无",
  "待定",
  "待补",
  "tbd",
  "todo",
  "none",
  "null",
  "完成",
  "做好",
]);

export const DONE_WHEN_REQUIRED_MESSAGE =
  "焦点任务必须提供客观可验证的完成标准（不能为空或「待定 / 完成」等模糊词）";

export function todayString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function emptyTalosTasksDocument(today: string = todayString()): TalosTasksDocument {
  return {
    version: "1.0",
    updated_at: today,
    active_focus: [],
    todo: [],
    historical_focus_pool: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export interface TalosLoadProblem {
  /** 出问题的位置，例如 active_focus[2] 或 todo */
  entry: string;
  reason: string;
}

export interface NormalizedTalosDocument {
  doc: TalosTasksDocument;
  /** 读取时发现并跳过的异常条目；有内容时上层应暂停写入并让用户确认 */
  problems: TalosLoadProblem[];
}

function normalizeTaskList(value: unknown, key: string, problems: TalosLoadProblem[]): TalosTask[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    problems.push({ entry: key, reason: "应为数组，已按空列表处理" });
    return [];
  }
  const items: TalosTask[] = [];
  value.forEach((item, index) => {
    if (isRecord(item)) items.push({ ...item } as TalosTask);
    else problems.push({ entry: `${key}[${index}]`, reason: "不是对象，已跳过" });
  });
  return items;
}

/** 归一化外部读取到的文档，并返回发现的问题条目；根节点非法时抛错，防止覆盖未知格式文件 */
export function normalizeTalosTasksDocumentDetailed(
  raw: unknown,
  today: string = todayString(),
): NormalizedTalosDocument {
  if (!isRecord(raw)) throw new Error("tasks.json 顶层必须是 JSON 对象");
  const problems: TalosLoadProblem[] = [];
  const doc: TalosTasksDocument = {
    ...(raw as Record<string, unknown>),
    version: typeof raw.version === "string" && raw.version.trim() ? raw.version : "1.0",
    updated_at: typeof raw.updated_at === "string" && raw.updated_at.trim() ? raw.updated_at : today,
    active_focus: normalizeTaskList(raw.active_focus, "active_focus", problems),
    todo: normalizeTaskList(raw.todo, "todo", problems),
    historical_focus_pool: normalizeTaskList(raw.historical_focus_pool, "historical_focus_pool", problems),
  };
  return { doc, problems };
}

/** 归一化外部读取到的文档；根节点非法时抛错 */
export function normalizeTalosTasksDocument(raw: unknown, today: string = todayString()): TalosTasksDocument {
  return normalizeTalosTasksDocumentDetailed(raw, today).doc;
}

export function cloneDocument(doc: TalosTasksDocument): TalosTasksDocument {
  return JSON.parse(JSON.stringify(doc)) as TalosTasksDocument;
}

export function isVagueDoneWhen(value: unknown): boolean {
  return VAGUE_DONE_WHEN.has(String(value ?? "").trim().toLowerCase());
}

export function validateDoneWhen(doneWhen: unknown, required = true): string {
  const value = String(doneWhen ?? "").trim();
  if (required && isVagueDoneWhen(value)) throw new Error(DONE_WHEN_REQUIRED_MESSAGE);
  return value;
}

export function taskTitle(task: TalosTask): string {
  const title = String(task.title ?? "").trim();
  return title || "未命名任务";
}

export function taskKey(task: TalosTask): string {
  const id = String(task.id ?? "").trim();
  return id || String(task.title ?? "").trim();
}

export function taskSectionLabel(section: TalosTaskSection): string {
  if (section === "active_focus") return "焦点任务";
  if (section === "todo") return "待办";
  return "完成历史";
}

/** 生成与 Talos 相同格式的 task-xxxxxxxx，并避免与现有任务重复 */
function generateTaskId(doc: TalosTasksDocument): string {
  const existing = new Set(
    [...doc.active_focus, ...doc.todo, ...doc.historical_focus_pool].map((task) => String(task.id ?? "")),
  );
  for (let attempt = 0; attempt < 20; attempt++) {
    let hex = "";
    const cryptoObj = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
      const bytes = new Uint8Array(4);
      cryptoObj.getRandomValues(bytes);
      hex = Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } else {
      hex = Math.random().toString(16).slice(2, 10).padEnd(8, "0").slice(0, 8);
    }
    const id = `task-${hex}`;
    if (!existing.has(id)) return id;
  }
  return `task-${Date.now().toString(16).slice(-8)}`;
}

export interface FindTaskResult {
  task: TalosTask;
  section: TalosTaskSection;
  index: number;
}

/** 与 Talos update_task 一致：先查 active_focus，再查 todo；历史池不参与匹配 */
export function findTaskForUpdate(doc: TalosTasksDocument, key: string): FindTaskResult | null {
  const wanted = String(key ?? "").trim();
  if (!wanted) return null;
  for (const section of ["active_focus", "todo"] as const) {
    const items = doc[section];
    for (let index = 0; index < items.length; index++) {
      const task = items[index];
      if (!task) continue;
      const id = String(task.id ?? "");
      const title = String(task.title ?? "");
      if (id === wanted || title === wanted || (title && title.includes(wanted))) {
        return { task, section, index };
      }
    }
  }
  return null;
}

export function computeTalosStats(doc: TalosTasksDocument, today: string = todayString()): TalosTasksStats {
  const activeFocusCount = doc.active_focus.filter((task) => String(task.status ?? "active") === "active").length;
  const todoCount = doc.todo.filter((task) => {
    const status = String(task.status ?? "pending");
    return status !== "completed" && status !== "done";
  }).length;
  const missingDoneWhen = doc.active_focus
    .filter((task) => String(task.status ?? "active") === "active" && isVagueDoneWhen(task.done_when))
    .map((task) => taskKey(task) || "?");
  const overdueCount = [...doc.active_focus, ...doc.todo].filter((task) => {
    const deadline = String(task.deadline ?? "").trim();
    const status = String(task.status ?? "");
    return !!deadline && deadline < today && status !== "completed" && status !== "done";
  }).length;
  return {
    activeFocusCount,
    todoCount,
    historyCount: doc.historical_focus_pool.length,
    missingDoneWhen,
    overdueCount,
  };
}

export interface AddTalosTaskInput {
  title: string;
  section?: TalosTaskInputSection | "focus";
  done_when?: string;
  deadline?: string;
  note?: string;
  priority?: string;
  source?: string;
  tags?: string[];
  estimate_minutes?: number;
  outcome?: string;
  origin_path?: string;
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const tag = String(item ?? "")
      .trim()
      .replace(/^#+/, "")
      .trim();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

export function normalizeEstimateMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded <= 0) return null;
  return Math.min(24 * 60, rounded);
}

export function addTalosTask(
  doc: TalosTasksDocument,
  input: AddTalosTaskInput,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const cleanTitle = String(input.title ?? "").replace(/\s+/g, " ").trim();
  if (!cleanTitle) throw new Error("任务标题不能为空");
  const section: TalosTaskInputSection =
    input.section === "todo" ? "todo" : "active_focus";
  const doneWhen = validateDoneWhen(input.done_when, section === "active_focus");
  const next = cloneDocument(doc);
  const task: TalosTask = {
    id: generateTaskId(next),
    title: cleanTitle,
    status: section === "active_focus" ? "active" : "pending",
    priority: String(input.priority ?? "red").trim() || "red",
    done_when: doneWhen,
    source: String(input.source ?? "j-dashboard").trim() || "j-dashboard",
    created_at: today,
  };
  const deadline = String(input.deadline ?? "").trim();
  if (deadline) task.deadline = deadline;
  const note = String(input.note ?? "").trim();
  if (note) task.note = note;
  const tags = normalizeTags(input.tags);
  if (tags.length > 0) task.tags = tags;
  const estimate = normalizeEstimateMinutes(input.estimate_minutes);
  if (estimate !== null) task.estimate_minutes = estimate;
  const outcome = String(input.outcome ?? "").trim();
  if (outcome) task.outcome = outcome;
  const originPath = String(input.origin_path ?? "").trim();
  if (originPath) task.origin_path = originPath;
  next[section].push(task);
  next.updated_at = today;
  return { doc: next, task };
}

export function updateTalosTask(
  doc: TalosTasksDocument,
  key: string,
  patch: TalosTaskPatch,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const next = cloneDocument(doc);
  const found = findTaskForUpdate(next, key);
  if (!found) throw new Error(`未找到匹配任务：${key}`);
  const { task, section } = found;

  if (patch.title !== undefined) {
    const title = String(patch.title).replace(/\s+/g, " ").trim();
    if (!title) throw new Error("任务标题不能为空");
    task.title = title;
  }
  if (patch.priority !== undefined) {
    const priority = String(patch.priority ?? "").trim().toLowerCase();
    if (priority) task.priority = priority;
    else delete task.priority;
  }
  if (patch.done_when !== undefined) {
    task.done_when = validateDoneWhen(patch.done_when, section === "active_focus" && !task.source_path);
  }
  if (patch.deadline !== undefined) {
    const deadline = String(patch.deadline ?? "").trim();
    if (deadline) task.deadline = deadline;
    else delete task.deadline;
  }
  if (patch.note !== undefined) {
    const note = String(patch.note ?? "").trim();
    if (note) task.note = note;
    else delete task.note;
  }
  if (patch.source_path !== undefined) {
    const sourcePath = String(patch.source_path ?? "").trim();
    if (sourcePath) task.source_path = sourcePath;
    else delete task.source_path;
  }
  if (patch.tags !== undefined) {
    const tags = normalizeTags(patch.tags);
    if (tags.length > 0) task.tags = tags;
    else delete task.tags;
  }
  if (patch.estimate_minutes !== undefined) {
    const estimate = normalizeEstimateMinutes(patch.estimate_minutes);
    if (estimate === null) delete task.estimate_minutes;
    else task.estimate_minutes = estimate;
  }
  if (patch.outcome !== undefined) {
    const outcome = String(patch.outcome ?? "").trim();
    if (outcome) task.outcome = outcome;
    else delete task.outcome;
  }
  if (patch.origin_path !== undefined) {
    const originPath = String(patch.origin_path ?? "").trim();
    if (originPath) task.origin_path = originPath;
    else delete task.origin_path;
  }
  next.updated_at = today;
  return { doc: next, task };
}

export function completeTalosTask(
  doc: TalosTasksDocument,
  key: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const next = cloneDocument(doc);
  const found = findTaskForUpdate(next, key);
  if (!found) throw new Error(`未找到匹配任务：${key}`);
  const { task, section, index } = found;
  task.status = "completed";
  task.completed_at = today;
  next[section].splice(index, 1);
  next.historical_focus_pool.unshift(task);
  next.updated_at = today;
  return { doc: next, task };
}

export function deferTalosTask(
  doc: TalosTasksDocument,
  key: string,
  deadline?: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const next = cloneDocument(doc);
  const found = findTaskForUpdate(next, key);
  if (!found) throw new Error(`未找到匹配任务：${key}`);
  const { task, section, index } = found;
  task.status = "deferred";
  const cleanDeadline = String(deadline ?? "").trim();
  if (cleanDeadline) task.deadline = cleanDeadline;
  if (section === "active_focus") {
    next.active_focus.splice(index, 1);
    next.todo.push(task);
  }
  next.updated_at = today;
  return { doc: next, task };
}

export function demoteTalosTask(
  doc: TalosTasksDocument,
  key: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const next = cloneDocument(doc);
  const found = findTaskForUpdate(next, key);
  if (!found) throw new Error(`未找到匹配任务：${key}`);
  const { task, section, index } = found;
  task.status = "pending";
  if (section === "active_focus") {
    next.active_focus.splice(index, 1);
    next.todo.push(task);
  }
  next.updated_at = today;
  return { doc: next, task };
}

export function promoteTalosTask(
  doc: TalosTasksDocument,
  key: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const next = cloneDocument(doc);
  const found = findTaskForUpdate(next, key);
  if (!found) throw new Error(`未找到匹配任务：${key}`);
  const { task, section, index } = found;
  validateDoneWhen(task.done_when, true);
  task.status = "active";
  if (section === "todo") {
    next.todo.splice(index, 1);
    next.active_focus.push(task);
  }
  next.updated_at = today;
  return { doc: next, task };
}

/** 删除待办区中的纯任务（笔记任务与焦点任务不可直接删除） */
export function deleteTodoTask(
  doc: TalosTasksDocument,
  key: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const wanted = String(key ?? "").trim();
  if (!wanted) throw new Error("缺少任务标识");
  const next = cloneDocument(doc);
  const index = next.todo.findIndex((task) => {
    const id = String(task.id ?? "").trim();
    const title = String(task.title ?? "").trim();
    return (id && id === wanted) || (title && title === wanted);
  });
  if (index === -1) {
    const inFocus = next.active_focus.some((task) => {
      const id = String(task.id ?? "").trim();
      const title = String(task.title ?? "").trim();
      return (id && id === wanted) || (title && title === wanted);
    });
    throw new Error(inFocus ? "焦点任务请先降级为待办再删除" : `未找到匹配待办：${key}`);
  }
  const task = next.todo[index];
  if (String(task.source_path ?? "").trim()) throw new Error("笔记中的任务请在原笔记中删除");
  next.todo.splice(index, 1);
  next.updated_at = today;
  return { doc: next, task };
}

/** 删除已完成任务（从历史池移除；关联笔记的 Markdown 行由服务层同步删除） */
export function deleteCompletedTask(
  doc: TalosTasksDocument,
  key: string,
  today: string = todayString(),
): { doc: TalosTasksDocument; task: TalosTask } {
  const wanted = String(key ?? "").trim();
  if (!wanted) throw new Error("缺少任务标识");
  const next = cloneDocument(doc);
  const index = next.historical_focus_pool.findIndex((task) => {
    const id = String(task.id ?? "").trim();
    const title = String(task.title ?? "").trim();
    return (id && id === wanted) || (title && title === wanted) || taskKey(task) === wanted;
  });
  if (index === -1) throw new Error(`未找到已完成任务：${key}`);
  const task = next.historical_focus_pool[index];
  next.historical_focus_pool.splice(index, 1);
  next.updated_at = today;
  return { doc: next, task };
}

/** 把 YYYY-MM-DD 解析为 UTC 天数，避免本地时区导致的偏移 */
function dayNumber(dateKey: string): number | null {
  const match = String(dateKey ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return Math.round(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

/** 截止日期的相对文案：今天截止 / 明天截止 / 还剩 N 天 / 已逾期 N 天 */
export function formatDeadlineLabel(deadline: unknown, today: string = todayString()): string {
  const raw = String(deadline ?? "").trim();
  if (!raw) return "";
  const datePart = raw.slice(0, 10);
  const target = dayNumber(datePart);
  const base = dayNumber(today);
  if (target === null || base === null) return `截止 ${raw}`;
  const diff = target - base;
  if (diff === 0) return "今天截止";
  if (diff === 1) return "明天截止";
  if (diff > 1) return `还剩 ${diff} 天`;
  if (diff === -1) return "已逾期 1 天";
  return `已逾期 ${-diff} 天`;
}

/** 预计用时展示：30 分钟 / 1.5 小时 / 2 小时 30 分钟 */
export function formatEstimateMinutes(minutes: unknown): string {
  const value = Math.round(Number(minutes));
  if (!Number.isFinite(value) || value <= 0) return "";
  if (value < 60) return `${value} 分钟`;
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`;
}

/** 读取一条任务的展示状态：是否缺完成标准、是否已延后 */
export function taskStatusLabel(task: TalosTask): string {
  const status = String(task.status ?? "").trim();
  if (status === "deferred") return "已延后";
  if (status === "active") return "进行中";
  if (status === "pending") return "待办";
  if (status === "completed" || status === "done") return "已完成";
  return status;
}