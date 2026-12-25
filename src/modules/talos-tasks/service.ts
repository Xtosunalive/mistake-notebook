import { App, normalizePath } from "obsidian";
import type { DashboardData } from "../../types";
import {
  addTalosTask,
  cloneDocument,
  completeTalosTask,
  deferTalosTask,
  deleteCompletedTask as deleteCompletedTaskInDoc,
  deleteTodoTask as deleteTodoTaskInDoc,
  demoteTalosTask,
  emptyTalosTasksDocument,
  findTaskForUpdate,
  taskTitle,
  todayString,
  updateTalosTask,
  validateDoneWhen,
  AddTalosTaskInput,
  type TalosLoadProblem,
} from "./engine";
import { applyUndo } from "./undo";
import {
  appendVaultTaskInFile,
  completeVaultTaskInFile,
  deleteVaultTaskInFile,
  formatVaultTaskLine,
  moveVaultTaskToFile,
  syncVaultTasksIntoDocument,
  updateVaultTaskInFile,
} from "./vault-tasks";
import { TalosTaskStore } from "./store";
import {
  DEFAULT_TASK_POOL_PATH,
  TalosTask,
  TalosTaskPatch,
  TalosTasksDocument,
  TalosTasksSnapshot,
} from "./types";

export interface TalosTaskServiceOptions {
  /** 每日备份保留份数（默认 3，0 关闭） */
  getBackupLimit?: () => number;
}

export interface TalosUndoResult {
  ok: boolean;
  message: string;
}

interface UndoEntry {
  label: string;
  before: TalosTasksDocument;
  after: TalosTasksDocument;
}

const MAX_UNDO_DEPTH = 50;

/**
 * 独立任务池的服务层。
 * - 所有读写串行执行，避免快速点击时互相覆盖；
 * - 外部 AI / 脚本改动 tasks.json 后可通过 refresh() 重新载入；
 * - 读取或解析失败时保留错误状态并拒绝写入，避免覆盖外部数据；
 * - 支持任务池 JSON 操作的撤销栈（涉及 Markdown 回写的操作不可撤销）。
 */
export class TalosTaskService {
  private snapshot: TalosTasksSnapshot;
  private listeners = new Set<() => void>();
  private queue: Promise<void> = Promise.resolve();
  private lastSignature = "";
  private destroyed = false;
  /** 同一路径复用同一个 store，以保留「上次已知内容」用于冲突检测 */
  private store: TalosTaskStore | null = null;
  private undoStack: UndoEntry[] = [];
  private undoRunning = false;

  /** 写入前检测到外部修改时回调（由插件层提示用户） */
  onConflict?: (conflictPath: string) => void;
  /** 完成一项可撤销操作后回调（由插件层显示带撤销按钮的提示） */
  onUndoable?: (label: string) => void;

  constructor(
    private app: App,
    private getConfiguredPath: () => string,
    private opts: TalosTaskServiceOptions = {},
  ) {
    this.snapshot = {
      doc: emptyTalosTasksDocument(),
      path: this.currentPath(),
      loaded: false,
      error: null,
      loadProblems: [],
    };
  }

  get path(): string {
    return this.currentPath();
  }

  getSnapshot(): TalosTasksSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.undoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** 首次加载；失败不抛出，只写入 snapshot.error 供界面展示 */
  async init(): Promise<void> {
    await this.refresh();
  }

  /** 从磁盘重新读取；路径变化、外部 AI 改写文件后调用 */
  refresh(): Promise<void> {
    return this.runQueued(async () => {
      const path = this.currentPath();
      const loaded = await this.readCurrent(path);
      const previous = this.snapshot;
      const fallback = previous.path === path ? previous.doc : emptyTalosTasksDocument(todayString());
      this.setSnapshot({
        // 文件不存在（loaded.doc === null 且无错误）时回到空文档；读取/解析失败时保留上次成功文档并展示错误
        doc: loaded.error ? loaded.doc ?? fallback : loaded.doc ?? emptyTalosTasksDocument(todayString()),
        path,
        loaded: true,
        error: loaded.error,
        loadProblems: loaded.problems,
      });
    });
  }

  addTask(input: AddTalosTaskInput): Promise<TalosTask> {
    return this.mutate(
      (doc, today) => {
        const result = addTalosTask(doc, input, today);
        return { doc: result.doc, result: result.task };
      },
      (task) => `已创建：${taskTitle(task)}`,
    );
  }

  /** 批量新增任务：一次读盘、一次写入，避免快速记录多条待办时互相覆盖 */
  addTasks(inputs: AddTalosTaskInput[]): Promise<TalosTask[]> {
    return this.mutate(
      (doc, today) => {
        let nextDoc = doc;
        const created: TalosTask[] = [];
        for (const input of inputs) {
          const result = addTalosTask(nextDoc, input, today);
          nextDoc = result.doc;
          created.push(result.task);
        }
        return { doc: nextDoc, result: created };
      },
      (created) => `已创建 ${created.length} 条待办任务`,
    );
  }

  /** 新建待办任务（从笔记 / 选区）：直接写入所选笔记的标准 Markdown 复选框行 */
  async addTodoTaskToFile(input: AddTalosTaskInput & { targetPath: string }): Promise<TalosTask> {
    const title = String(input.title ?? "").replace(/\s+/g, " ").trim();
    if (!title) throw new Error("任务标题不能为空");
    const target = String(input.targetPath ?? "").trim();
    if (!target) throw new Error("写入笔记不能为空");
    const doneWhen = String(input.done_when ?? "").replace(/\s+/g, " ").trim();
    const line = formatVaultTaskLine({
      title,
      priority: input.priority,
      deadline: input.deadline,
      done_when: doneWhen || undefined,
      note: input.note,
    });
    await appendVaultTaskInFile(this.app, target, line);
    return {
      id: "",
      title,
      status: "pending",
      priority: input.priority,
      deadline: String(input.deadline ?? "").trim() || undefined,
      done_when: doneWhen || undefined,
      note: String(input.note ?? "").trim() || undefined,
      section: "todo",
      source: "vault",
      source_path: target,
      created_at: todayString(),
      origin_path: target,
    };
  }

  updateTask(key: string, patch: TalosTaskPatch, targetPath?: string): Promise<TalosTask> {
    return this.mutate(
      async (doc, today) => {
        const found = findTaskForUpdate(doc, key);
        const effectivePatch: TalosTaskPatch = { ...patch };
        if (found?.task.source_path) {
          const nextPath = String(targetPath ?? found.task.source_path).trim();
          if (nextPath && nextPath !== found.task.source_path) {
            await moveVaultTaskToFile(this.app, found.task, nextPath, patch);
            effectivePatch.source_path = nextPath;
          } else {
            await updateVaultTaskInFile(this.app, found.task, patch);
          }
        }
        const result = updateTalosTask(doc, key, effectivePatch, today);
        return { doc: result.doc, result: result.task };
      },
      (task, beforeDoc) =>
        findTaskForUpdate(beforeDoc, key)?.task.source_path ? undefined : `已更新：${taskTitle(task)}`,
    );
  }

  completeTask(key: string): Promise<TalosTask> {
    return this.mutate(
      async (doc, today) => {
        const found = findTaskForUpdate(doc, key);
        if (!found) throw new Error(`未找到匹配任务：${key}`);
        if (found.task.source_path) await completeVaultTaskInFile(this.app, found.task, today);
        const result = completeTalosTask(doc, key, today);
        return { doc: result.doc, result: result.task };
      },
      (task, beforeDoc) =>
        findTaskForUpdate(beforeDoc, key)?.task.source_path ? undefined : `已完成：${taskTitle(task)}`,
    );
  }

  deferTask(key: string, deadline?: string): Promise<TalosTask> {
    return this.mutate(
      (doc, today) => {
        const found = findTaskForUpdate(doc, key);
        if (!found) throw new Error(`未找到匹配任务：${key}`);
        if (found.task.source_path) throw new Error("笔记中的任务请在原笔记中调整或删除");
        const result = deferTalosTask(doc, key, deadline, today);
        return { doc: result.doc, result: result.task };
      },
      (task) =>
        deadline ? `已延后到 ${deadline}：${taskTitle(task)}` : `已延后：${taskTitle(task)}`,
    );
  }

  demoteTask(key: string): Promise<TalosTask> {
    return this.mutate(
      (doc, today) => {
        const found = findTaskForUpdate(doc, key);
        if (!found) throw new Error(`未找到匹配任务：${key}`);
        if (found.task.source_path) throw new Error("笔记中的任务请在原笔记中删除或用 @ 调整");
        const result = demoteTalosTask(doc, key, today);
        return { doc: result.doc, result: result.task };
      },
      (task) => `已降级为待办：${taskTitle(task)}`,
    );
  }

  /** 删除待办区中的纯任务（笔记任务不可删，焦点任务需先降级） */
  deleteTodoTask(key: string): Promise<TalosTask> {
    return this.mutate(
      (doc, today) => {
        const result = deleteTodoTaskInDoc(doc, key, today);
        return { doc: result.doc, result: result.task };
      },
      (task) => `已删除待办：${taskTitle(task)}`,
    );
  }

  /** 删除已完成任务：笔记任务同步删除原笔记行，纯任务进入撤销栈 */
  deleteCompletedTask(key: string): Promise<TalosTask> {
    return this.mutate(
      async (doc, today) => {
        const result = deleteCompletedTaskInDoc(doc, key, today);
        if (String(result.task.source_path ?? "").trim()) await deleteVaultTaskInFile(this.app, result.task);
        return { doc: result.doc, result: result.task };
      },
      (task) =>
        String(task.source_path ?? "").trim() ? undefined : `已删除已完成任务：${taskTitle(task)}`,
    );
  }

  /** 升级待办：必须指定要写入的项目/笔记，写入 Markdown 后由扫描同步回焦点任务 */
  promoteTask(key: string, targetPath: string): Promise<TalosTask> {
    return this.mutate(async (doc, today) => {
      const found = findTaskForUpdate(doc, key);
      if (!found) throw new Error(`未找到匹配任务：${key}`);
      if (found.section === "active_focus") return { doc, result: found.task };
      validateDoneWhen(found.task.done_when, true);
      const target = String(targetPath ?? "").trim();
      if (!target) throw new Error("升级为焦点任务必须选择关联的项目或笔记");
      const line = formatVaultTaskLine(found.task);
      await appendVaultTaskInFile(this.app, target, line);
      const next = JSON.parse(JSON.stringify(doc)) as TalosTasksDocument;
      const index = next.todo.findIndex((task) => task === found.task);
      if (index >= 0) next.todo.splice(index, 1);
      else {
        const byId = next.todo.findIndex((task) => String(task.id ?? "") === String(found.task.id ?? ""));
        if (byId >= 0) next.todo.splice(byId, 1);
      }
      next.updated_at = today;
      return { doc: next, result: { ...found.task, status: "active", source_path: target, source: "vault" } };
    });
  }

  /** 新建焦点任务：直接写入所选笔记，由扫描进入焦点池 */
  async addFocusTaskToFile(input: AddTalosTaskInput & { targetPath: string }): Promise<TalosTask> {
    const title = String(input.title ?? "").replace(/\s+/g, " ").trim();
    if (!title) throw new Error("任务标题不能为空");
    const doneWhen = validateDoneWhen(input.done_when, true);
    const target = String(input.targetPath ?? "").trim();
    if (!target) throw new Error("焦点任务必须选择关联的项目或笔记");
    const line = formatVaultTaskLine({
      title,
      priority: input.priority,
      deadline: input.deadline,
      done_when: doneWhen,
      note: input.note,
    });
    await appendVaultTaskInFile(this.app, target, line);
    return {
      id: "",
      title,
      status: "active",
      priority: input.priority,
      done_when: doneWhen,
      deadline: input.deadline,
      source: "vault",
      source_path: target,
      created_at: todayString(),
    };
  }

  /** 将全库扫描到的 Markdown 任务同步进 tasks.json（焦点/完成历史），待办池不受影响 */
  syncVaultTasks(data: DashboardData, excludeFolders: string[]): Promise<void> {
    return this.runQueued(async () => {
      const path = this.currentPath();
      const loaded = await this.readCurrent(path);
      if (loaded.error) {
        const fallback = this.snapshot.path === path ? this.snapshot.doc : emptyTalosTasksDocument(todayString());
        this.setSnapshot({
          doc: fallback,
          path,
          loaded: true,
          error: loaded.error,
          loadProblems: loaded.problems,
        });
        return;
      }
      const today = todayString();
      const current = loaded.doc ?? emptyTalosTasksDocument(today);
      const synced = syncVaultTasksIntoDocument(current, data, excludeFolders, today);
      if (!synced.changed) {
        if (!this.snapshot.loaded || this.snapshot.path !== path) {
          this.setSnapshot({ doc: current, path, loaded: true, error: null, loadProblems: [] });
        }
        return;
      }
      const writeResult = await this.storeFor(path).writeDocument(synced.doc);
      this.setSnapshot({ doc: synced.doc, path, loaded: true, error: null, loadProblems: [] });
      if (writeResult.conflictPath) this.onConflict?.(writeResult.conflictPath);
    });
  }

  /** 撤销上一次可撤销的任务池操作（字段级合并：被外部改过的字段保留现值） */
  async undo(): Promise<TalosUndoResult> {
    if (this.undoRunning) return { ok: false, message: "正在撤销上一步操作…" };
    if (this.undoStack.length === 0) return { ok: false, message: "没有可撤销的操作" };
    this.undoRunning = true;
    try {
      return await this.runQueued(async () => {
        const entry = this.undoStack[this.undoStack.length - 1];
        if (!entry) return { ok: false, message: "没有可撤销的操作" };
        try {
          const path = this.currentPath();
          const loaded = await this.readCurrent(path);
          if (loaded.error || !loaded.doc) {
            return { ok: false, message: "任务池当前不可写，无法撤销" };
          }
          const outcome = applyUndo(entry.before, entry.after, loaded.doc);
          if (!outcome.changed) {
            this.undoStack.pop();
            return {
              ok: false,
              message: outcome.keptChanges ? "内容已被修改过，没有可撤销的部分" : "没有可撤销的改动",
            };
          }
          const writeResult = await this.storeFor(path).writeDocument(outcome.doc);
          this.undoStack.pop();
          this.setSnapshot({ doc: outcome.doc, path, loaded: true, error: null, loadProblems: [] });
          if (writeResult.conflictPath) this.onConflict?.(writeResult.conflictPath);
          return {
            ok: true,
            message: outcome.keptChanges
              ? `已撤销：${entry.label}（部分内容已被改过，已保留当前内容）`
              : `已撤销：${entry.label}`,
          };
        } catch (err) {
          return { ok: false, message: `撤销失败：${errorMessage(err)}` };
        }
      });
    } finally {
      this.undoRunning = false;
    }
  }

  /** 把当前原始文件导出为同目录下的 .raw-时间戳.txt，用于损坏时人工修复 */
  exportRawData(): Promise<string> {
    return this.runQueued(async () => {
      const path = this.currentPath();
      const store = this.storeFor(path);
      const raw = await store.readRawText();
      if (raw === null) throw new Error("任务池文件不存在，无法导出");
      const exportPath = `${store.normalizedPath}.raw-${stampDateTime()}.txt`;
      await store.writeAuxFile(exportPath, raw);
      return exportPath;
    });
  }

  /** 放弃结构异常条目：先保留原始损坏文件，再写回仅含正常条目的文档 */
  loadDroppingInvalidEntries(): Promise<{ dropped: number }> {
    return this.runQueued(async () => {
      const path = this.currentPath();
      const store = this.storeFor(path);
      const detailed = await store.readDetailed();
      if (!detailed.doc) throw new Error("任务池文件不存在");
      if (detailed.problems.length === 0) {
        this.setSnapshot({ doc: detailed.doc, path, loaded: true, error: null, loadProblems: [] });
        return { dropped: 0 };
      }
      const brokenPath = `${store.normalizedPath}.broken-${stampDateTime()}.json`;
      await store.writeAuxFile(brokenPath, detailed.rawText ?? "");
      const writeResult = await store.writeDocument(detailed.doc);
      this.setSnapshot({ doc: detailed.doc, path, loaded: true, error: null, loadProblems: [] });
      if (writeResult.conflictPath) this.onConflict?.(writeResult.conflictPath);
      return { dropped: detailed.problems.length };
    });
  }

  private currentPath(): string {
    const raw = String(this.getConfiguredPath() ?? "").trim();
    return normalizePath(raw || DEFAULT_TASK_POOL_PATH);
  }

  private storeFor(path: string): TalosTaskStore {
    const normalized = normalizePath(path);
    if (!this.store || this.store.normalizedPath !== normalized) {
      this.store = new TalosTaskStore(this.app.vault.adapter, normalized, {
        maxBackups: this.opts.getBackupLimit?.() ?? 3,
      });
    }
    return this.store;
  }

  private async readCurrent(path: string): Promise<{
    doc: TalosTasksDocument | null;
    error: string | null;
    problems: TalosLoadProblem[];
  }> {
    try {
      const detailed = await this.storeFor(path).readDetailed();
      if (detailed.problems.length > 0) {
        return {
          doc: detailed.doc,
          error: `tasks.json 有 ${detailed.problems.length} 条记录格式异常；已暂停写入。可先导出原文件，再放弃损坏项继续`,
          problems: detailed.problems,
        };
      }
      return { doc: detailed.doc, error: null, problems: [] };
    } catch (err) {
      return { doc: null, error: errorMessage(err), problems: [] };
    }
  }

  private runQueued<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private mutate<T>(
    fn: (
      doc: TalosTasksDocument,
      today: string,
    ) => { doc: TalosTasksDocument; result: T } | Promise<{ doc: TalosTasksDocument; result: T }>,
    undoLabel?: string | ((result: T, beforeDoc: TalosTasksDocument) => string | undefined),
  ): Promise<T> {
    return this.runQueued(async () => {
      const path = this.currentPath();
      const loaded = await this.readCurrent(path);
      if (loaded.error) {
        const fallback = this.snapshot.path === path ? this.snapshot.doc : emptyTalosTasksDocument(todayString());
        this.setSnapshot({
          doc: fallback,
          path,
          loaded: true,
          error: loaded.error,
          loadProblems: loaded.problems,
        });
        throw new Error(loaded.error);
      }
      const today = todayString();
      const current = loaded.doc ?? emptyTalosTasksDocument(today);
      const before = cloneDocument(current);
      const next = await fn(current, today);
      const writeResult = await this.storeFor(path).writeDocument(next.doc);
      this.setSnapshot({ doc: next.doc, path, loaded: true, error: null, loadProblems: [] });
      if (writeResult.conflictPath) this.onConflict?.(writeResult.conflictPath);

      const changed = JSON.stringify(before) !== JSON.stringify(next.doc);
      if (changed && undoLabel) {
        const label = typeof undoLabel === "function" ? undoLabel(next.result, before) : undoLabel;
        if (label) {
          this.pushUndo({ label, before, after: cloneDocument(next.doc) });
          this.onUndoable?.(label);
        }
      }
      return next.result;
    });
  }

  private pushUndo(entry: UndoEntry): void {
    this.undoStack.push(entry);
    while (this.undoStack.length > MAX_UNDO_DEPTH) this.undoStack.shift();
  }

  private setSnapshot(snapshot: TalosTasksSnapshot, force = false): void {
    const signature = `${snapshot.path}\n${snapshot.error ?? ""}\n${JSON.stringify(snapshot.loadProblems ?? [])}\n${JSON.stringify(snapshot.doc)}`;
    const changed = force || signature !== this.lastSignature || !this.snapshot.loaded;
    this.snapshot = snapshot;
    this.lastSignature = signature;
    if (!changed || this.destroyed) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (err) {
        console.error("[j-dashboard] 任务池监听器执行失败", err);
      }
    }
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function stampDateTime(now: Date = new Date()): string {
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}