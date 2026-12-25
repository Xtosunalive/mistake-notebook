import { App, TFile } from "obsidian";
import type { DashboardData, ScannedFile, TaskItem } from "../../types";
import { COMPLETION_MARK_RE } from "../../data/task-parser";
import { pathMatchesFolders } from "../../utils/misc";
import { cloneDocument, todayString } from "./engine";
import type { TalosTask, TalosTasksDocument } from "./types";

/**
 * Vault Markdown 任务与任务账本的同步。
 * 笔记里的复选框是内容来源，tasks.json 保存进度、完成历史与升级后的待办。
 */

function hashString(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function vaultTaskId(path: string, title: string, occurrence: number): string {
  return `md-${hashString(`${path}\n${title}\n${occurrence}`)}`;
}

/** 去掉任务行中的日期、优先级、完成标记与任务池内联元数据，留下可展示的标题 */
export function cleanVaultTaskTitle(text: string): string {
  return String(text ?? "")
    .replace(COMPLETION_MARK_RE, "")
    .replace(/\[(?:done_when|note)::\s*(?:\\.|[^\]])*\]/gi, "")
    .replace(/(?:📅|due\s*::)\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/(?:🛫|start\s*::)\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/(?:✅|done\s*::|completed\s*::|completion\s*::)\s*\d{4}-\d{2}-\d{2}/g, "")
    .replace(/(?:⏫|🔼|🔽)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 读取任务行内的任务池元数据（done_when / note） */
export function readVaultTaskMeta(text: string): { done_when?: string; note?: string } {
  const read = (key: string): string | undefined => {
    const match = String(text ?? "").match(new RegExp(`\\[${key}::\\s*((?:\\\\.|[^\\]])*)\\]`, "i"));
    if (!match) return undefined;
    return match[1].replace(/\\\]/g, "]").trim();
  };
  return { done_when: read("done_when"), note: read("note") };
}

function inlineFieldValue(value: string): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\]/g, "\\]");
}

function dateFromMs(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function taskPriority(priority: number): string | undefined {
  if (priority === 1) return "red";
  if (priority === 2) return "yellow";
  if (priority === 3) return "green";
  return undefined;
}

interface ProjectedVaultTask {
  id: string;
  title: string;
  completed: boolean;
  path: string;
  line: number;
  task: TaskItem;
  file: ScannedFile;
}

function collectVaultTaskProjections(data: DashboardData, excludeFolders: string[]): ProjectedVaultTask[] {
  const result: ProjectedVaultTask[] = [];
  const files = [...data.files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of files) {
    if (pathMatchesFolders(file.path, excludeFolders)) continue;
    const occurrences = new Map<string, number>();
    for (const task of file.tasks) {
      const title = cleanVaultTaskTitle(task.text);
      if (!title) continue;
      const occurrence = occurrences.get(title) ?? 0;
      occurrences.set(title, occurrence + 1);
      result.push({
        id: vaultTaskId(file.path, title, occurrence),
        title,
        completed: task.completed,
        path: file.path,
        line: task.line,
        task,
        file,
      });
    }
  }
  return result;
}

/** 把扫描到的 Vault 任务合并进 tasks.json 文档 */
export function syncVaultTasksIntoDocument(
  doc: TalosTasksDocument,
  data: DashboardData,
  excludeFolders: string[],
  today: string = todayString(),
): { doc: TalosTasksDocument; changed: boolean } {
  const projections = collectVaultTaskProjections(data, excludeFolders);
  const existingFocus = new Map(
    doc.active_focus.filter((task) => task.source_path).map((task) => [String(task.id ?? ""), task]),
  );
  const existingHistory = new Map(
    doc.historical_focus_pool.filter((task) => task.source_path).map((task) => [String(task.id ?? ""), task]),
  );

  const focusVault: TalosTask[] = [];
  const historyVault: TalosTask[] = [];

  for (const item of projections) {
    const activeBase = existingFocus.get(item.id);
    const historyBase = existingHistory.get(item.id);
    const base = activeBase ?? historyBase;
    const meta = readVaultTaskMeta(item.task.text);
    const record: TalosTask = {
      ...(base ? { ...base } : {}),
      id: item.id,
      title: item.title,
      status: "active",
      source: "vault",
      source_path: item.path,
      source_line: item.line,
      created_at: base?.created_at || dateFromMs(item.file.ctime) || today,
      done_when: meta.done_when !== undefined ? meta.done_when : String(base?.done_when ?? "").trim(),
    };
    if (meta.note !== undefined) {
      if (meta.note) record.note = meta.note;
      else delete record.note;
    }
    const priority = taskPriority(item.task.priority);
    if (priority) record.priority = priority;
    else if (base?.priority) record.priority = base.priority;
    else delete record.priority;
    if (item.task.due) record.deadline = item.task.due;
    else if (base?.deadline) record.deadline = base.deadline;
    else delete record.deadline;

    if (item.completed) {
      record.status = "completed";
      record.completed_at =
        item.task.done || (historyBase?.completed_at ? String(historyBase.completed_at) : "") || dateFromMs(item.file.mtime) || today;
      delete record.source_line;
      historyVault.push(record);
    } else {
      record.status = "active";
      delete record.completed_at;
      focusVault.push(record);
    }
  }

  // 保留旧版手工创建且未关联文件的焦点任务，避免升级迁移时丢数据
  const legacyFocus = doc.active_focus.filter((task) => !task.source_path);
  const legacyHistory = doc.historical_focus_pool.filter((task) => !task.source_path);
  const history = [...historyVault, ...legacyHistory].sort((a, b) => {
    const ac = String(a.completed_at ?? "");
    const bc = String(b.completed_at ?? "");
    return bc.localeCompare(ac);
  });

  const next = cloneDocument(doc);
  next.active_focus = [...focusVault, ...legacyFocus];
  next.todo = doc.todo.filter((task) => !task.source_path);
  next.historical_focus_pool = history;
  const changed =
    JSON.stringify(next.active_focus) !== JSON.stringify(doc.active_focus) ||
    JSON.stringify(next.todo) !== JSON.stringify(doc.todo) ||
    JSON.stringify(next.historical_focus_pool) !== JSON.stringify(doc.historical_focus_pool);
  if (changed) next.updated_at = today;
  return { doc: next, changed };
}

function findTaskLine(lines: string[], task: TalosTask): number {
  const wanted = String(task.title ?? "").trim();
  const stored = Number(task.source_line);
  const matches = (line: string | undefined): boolean => {
    if (!line) return false;
    const match = line.match(/^(\s*)([-*+]|\d+[.)])\s*\[([ xX]?)\]\s*(.*)$/);
    if (!match) return false;
    return cleanVaultTaskTitle(match[4]) === wanted;
  };
  if (Number.isInteger(stored) && stored >= 0 && matches(lines[stored])) return stored;
  return lines.findIndex((line) => matches(line));
}

/** 在源文件中把任务行勾选完成，并追加完成日期标记 */
export async function completeVaultTaskInFile(app: App, task: TalosTask, today: string = todayString()): Promise<void> {
  const path = String(task.source_path ?? "").trim();
  if (!path) throw new Error("任务没有关联 Markdown 文件");
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`关联笔记不存在：${path}`);
  const lines = (await app.vault.read(file)).split("\n");
  const index = findTaskLine(lines, task);
  if (index < 0) throw new Error("关联笔记中的任务已被修改，请稍后重试");
  const line = lines[index];
  const checked = line.replace(/\[(x|X)\]/i, "[ ]").replace(/\[ \]/, "[x]").replace(COMPLETION_MARK_RE, "").trimEnd();
  lines[index] = `${checked} [completion:: ${today}]`;
  await app.vault.modify(file, lines.join("\n"));
}

/** 从源笔记中删除对应的任务行（用于删除已完成任务） */
export async function deleteVaultTaskInFile(app: App, task: TalosTask): Promise<void> {
  const path = String(task.source_path ?? "").trim();
  if (!path) throw new Error("任务没有关联 Markdown 文件");
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`关联笔记不存在：${path}`);
  const lines = (await app.vault.read(file)).split("\n");
  const index = findTaskLine(lines, task);
  if (index < 0) throw new Error("关联笔记中的任务已被修改，请稍后重试");
  lines.splice(index, 1);
  await app.vault.modify(file, lines.join("\n"));
}

interface VaultTaskLineUpdate {
  title?: string;
  priority?: string;
  deadline?: string;
  done_when?: string;
  note?: string;
}

function priorityEmoji(raw: unknown): string {
  const priority = String(raw ?? "").trim().toLowerCase();
  if (priority === "red" || priority === "high" || priority === "urgent" || priority === "p0") return "⏫";
  if (priority === "yellow" || priority === "medium" || priority === "mid" || priority === "p1") return "🔼";
  if (priority === "green" || priority === "low" || priority === "p2") return "🔽";
  return "";
}

/** 重写任务行：更新标题/优先级/截止/完成标准/备注，保留原有标签与其他标记 */
function rewriteVaultTaskLine(line: string, oldTitle: string, merged: Required<VaultTaskLineUpdate>): string {
  const match = line.match(/^(\s*)([-*+]|\d+[.)])\s*\[([ xX]?)\]\s*(.*)$/);
  if (!match) return line;
  const [, indent, marker, state, rawContent] = match;
  let rest = rawContent;
  const titleCandidates = [oldTitle, oldTitle.replace(/(\s+#[^\s#]+)+\s*$/g, "").trim()].filter(Boolean);
  for (const candidate of titleCandidates) {
    const titleIndex = rest.indexOf(candidate);
    if (titleIndex >= 0) {
      rest = `${rest.slice(0, titleIndex)} ${rest.slice(titleIndex + candidate.length)}`;
      break;
    }
  }
  rest = rest
    .replace(/\[(?:done_when|note)::\s*(?:\\.|[^\]])*\]/gi, " ")
    .replace(/(?:📅|due\s*::)\s*\d{4}-\d{2}-\d{2}/g, " ")
    .replace(/(?:⏫|🔼|🔽)/g, " ")
    .replace(COMPLETION_MARK_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  const parts = [String(merged.title ?? "").replace(/\s+/g, " ").trim()];
  const emoji = priorityEmoji(merged.priority);
  if (emoji) parts.push(emoji);
  if (merged.deadline) parts.push(`📅 ${merged.deadline}`);
  if (merged.done_when) parts.push(`[done_when:: ${inlineFieldValue(merged.done_when)}]`);
  if (merged.note) parts.push(`[note:: ${inlineFieldValue(merged.note)}]`);
  if (rest) parts.push(rest);
  return `${indent}${marker} [${state.toLowerCase() === "x" ? "x" : " "}] ${parts.filter(Boolean).join(" ")}`;
}

function mergedTaskLineUpdate(task: TalosTask, patch: VaultTaskLineUpdate): Required<VaultTaskLineUpdate> {
  return {
    title: String(patch.title !== undefined ? patch.title : task.title ?? "").replace(/\s+/g, " ").trim(),
    priority: String(patch.priority !== undefined ? patch.priority ?? "" : task.priority ?? "").trim(),
    deadline: String(patch.deadline !== undefined ? patch.deadline ?? "" : task.deadline ?? "").trim(),
    done_when: String(patch.done_when !== undefined ? patch.done_when ?? "" : task.done_when ?? "").trim(),
    note: String(patch.note !== undefined ? patch.note ?? "" : task.note ?? "").trim(),
  };
}

/** 编辑关联笔记中的任务：标题、优先级、截止日期、完成标准、备注都写回源行 */
export async function updateVaultTaskInFile(app: App, task: TalosTask, patch: VaultTaskLineUpdate): Promise<void> {
  const path = String(task.source_path ?? "").trim();
  if (!path) throw new Error("任务没有关联 Markdown 文件");
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`关联笔记不存在：${path}`);
  const lines = (await app.vault.read(file)).split("\n");
  const index = findTaskLine(lines, task);
  if (index < 0) throw new Error("关联笔记中的任务已被修改，请稍后重试");
  const merged = mergedTaskLineUpdate(task, patch);
  if (!merged.title) throw new Error("任务标题不能为空");
  lines[index] = rewriteVaultTaskLine(lines[index], String(task.title ?? "").trim(), merged);
  await app.vault.modify(file, lines.join("\n"));
}

/** 把笔记任务移动到另一个关联笔记（保留全部元数据） */
export async function moveVaultTaskToFile(app: App, task: TalosTask, targetPath: string, patch: VaultTaskLineUpdate = {}): Promise<void> {
  const oldPath = String(task.source_path ?? "").trim();
  const nextPath = String(targetPath ?? "").trim();
  if (!oldPath) throw new Error("任务没有关联 Markdown 文件");
  if (!nextPath) throw new Error("请选择关联的项目或笔记");
  if (oldPath === nextPath) {
    await updateVaultTaskInFile(app, task, patch);
    return;
  }
  const oldFile = app.vault.getAbstractFileByPath(oldPath);
  if (!(oldFile instanceof TFile)) throw new Error(`关联笔记不存在：${oldPath}`);
  const targetFile = app.vault.getAbstractFileByPath(nextPath);
  if (!(targetFile instanceof TFile)) throw new Error(`目标笔记不存在：${nextPath}`);
  const lines = (await app.vault.read(oldFile)).split("\n");
  const index = findTaskLine(lines, task);
  if (index < 0) throw new Error("关联笔记中的任务已被修改，请稍后重试");
  const merged = mergedTaskLineUpdate(task, patch);
  if (!merged.title) throw new Error("任务标题不能为空");
  lines.splice(index, 1);
  const newLine = rewriteVaultTaskLine(`- [ ] ${task.title ?? ""}`, String(task.title ?? "").trim(), merged);
  const targetContent = await app.vault.read(targetFile);
  await app.vault.modify(targetFile, appendToTodoSection(targetContent, newLine));
  await app.vault.modify(oldFile, lines.join("\n"));
}

/** 编辑关联笔记中的任务标题（保留复选框、日期、标签等原有标记） */
export async function updateVaultTaskTitleInFile(app: App, task: TalosTask, nextTitle: string): Promise<void> {
  await updateVaultTaskInFile(app, task, { title: nextTitle });
}

function appendToTodoSection(content: string, taskLine: string): string {
  const lines = content.split("\n");
  const headingRe = /^##\s+待办\s*$/;
  const headingIndex = lines.findIndex((line) => headingRe.test(line.trim()));
  if (headingIndex === -1) {
    const trimmedEnd = content.replace(/\s+$/, "");
    return `${trimmedEnd ? trimmedEnd + "\n\n" : ""}## 待办\n\n${taskLine}\n`;
  }
  let sectionEnd = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i++) {
    if (/^#{1,2}\s+/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }
  const section = lines.slice(headingIndex + 1, sectionEnd);
  while (section.length > 0 && section[0].trim() === "") section.shift();
  while (section.length > 0 && section[section.length - 1].trim() === "") section.pop();
  const before = lines.slice(0, headingIndex + 1);
  const after = lines.slice(sectionEnd);
  return [...before, "", ...section, taskLine, "", ...after].join("\n");
}

/** 把任务复选框写入指定笔记的「## 待办」分区 */
export async function appendVaultTaskInFile(app: App, path: string, taskLine: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`目标笔记不存在：${path}`);
  const content = await app.vault.read(file);
  await app.vault.modify(file, appendToTodoSection(content, taskLine));
}

/** 生成写入 Markdown 的待办行（带优先级、截止日期、完成标准与备注标记） */
export function formatVaultTaskLine(
  task: Pick<TalosTask, "title" | "priority" | "deadline" | "done_when" | "note">,
): string {
  const parts = [String(task.title ?? "").replace(/\s+/g, " ").trim()];
  const emoji = priorityEmoji(task.priority);
  if (emoji) parts.push(emoji);
  const deadline = String(task.deadline ?? "").trim();
  if (deadline) parts.push(`📅 ${deadline}`);
  const doneWhen = String(task.done_when ?? "").trim();
  if (doneWhen) parts.push(`[done_when:: ${inlineFieldValue(doneWhen)}]`);
  const note = String(task.note ?? "").trim();
  if (note) parts.push(`[note:: ${inlineFieldValue(note)}]`);
  return `- [ ] ${parts.filter(Boolean).join(" ")}`;
}
