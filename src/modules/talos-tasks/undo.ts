import { cloneDocument, taskKey } from "./engine";
import type { TalosTask, TalosTaskSection, TalosTasksDocument } from "./types";

const SECTIONS: TalosTaskSection[] = ["active_focus", "todo", "historical_focus_pool"];

export interface UndoOutcome {
  doc: TalosTasksDocument;
  /** 是否有改动成功回滚 */
  changed: boolean;
  /** 是否有内容在撤销前已被改过，因此保留了当前值 */
  keptChanges: boolean;
}

interface LocatedTask {
  section: TalosTaskSection;
  index: number;
  task: TalosTask;
}

function locate(doc: TalosTasksDocument): Map<string, LocatedTask> {
  const map = new Map<string, LocatedTask>();
  for (const section of SECTIONS) {
    const list = doc[section] ?? [];
    list.forEach((task, index) => {
      const key = taskKey(task);
      if (key) map.set(key, { section, index, task });
    });
  }
  return map;
}

function equal(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function findInDoc(doc: TalosTasksDocument, key: string): LocatedTask | null {
  for (const section of SECTIONS) {
    const list = doc[section] ?? [];
    for (let index = 0; index < list.length; index++) {
      if (taskKey(list[index]) === key) return { section, index, task: list[index] };
    }
  }
  return null;
}

function moveTask(doc: TalosTasksDocument, key: string, to: TalosTaskSection, index: number): void {
  const found = findInDoc(doc, key);
  if (!found) return;
  const [task] = doc[found.section].splice(found.index, 1);
  const target = doc[to];
  const clamped = Math.max(0, Math.min(index, target.length));
  target.splice(clamped, 0, task);
}

/**
 * 按「操作前 before → 操作后 after」的差异，把 current 中可安全回滚的部分恢复成 before。
 * 只回滚当前值仍等于 after 的字段；当前值已被其他操作改过的字段保留现值，并标记 keptChanges。
 */
export function applyUndo(
  before: TalosTasksDocument,
  after: TalosTasksDocument,
  current: TalosTasksDocument,
): UndoOutcome {
  const next = cloneDocument(current);
  const beforeMap = locate(before);
  const afterMap = locate(after);
  let changed = false;
  let keptChanges = false;

  // 1. 操作中新增的任务：仅当当前任务仍与当时创建的一模一样时才移除
  for (const [key, afterLoc] of afterMap) {
    if (beforeMap.has(key)) continue;
    const found = findInDoc(next, key);
    if (!found) continue;
    if (equal(found.task, afterLoc.task)) {
      next[found.section].splice(found.index, 1);
      changed = true;
    } else {
      keptChanges = true;
    }
  }

  // 2. 操作中删除的任务：当前不存在时按原位恢复
  for (const [key, beforeLoc] of beforeMap) {
    if (afterMap.has(key)) continue;
    if (findInDoc(next, key)) {
      keptChanges = true;
      continue;
    }
    const list = next[beforeLoc.section];
    const index = Math.max(0, Math.min(beforeLoc.index, list.length));
    list.splice(index, 0, JSON.parse(JSON.stringify(beforeLoc.task)) as TalosTask);
    changed = true;
  }

  // 3. 两版都存在的任务：逐字段回滚，改过位置的同时移回原分区
  for (const [key, beforeLoc] of beforeMap) {
    const afterLoc = afterMap.get(key);
    if (!afterLoc) continue;
    const found = findInDoc(next, key);
    if (!found) {
      keptChanges = true;
      continue;
    }

    const keys = new Set([...Object.keys(beforeLoc.task), ...Object.keys(afterLoc.task)]);
    for (const field of keys) {
      const beforeValue = (beforeLoc.task as Record<string, unknown>)[field];
      const afterValue = (afterLoc.task as Record<string, unknown>)[field];
      if (equal(beforeValue, afterValue)) continue;
      const currentValue = (found.task as Record<string, unknown>)[field];
      if (equal(currentValue, afterValue)) {
        if (beforeValue === undefined) delete (found.task as Record<string, unknown>)[field];
        else (found.task as Record<string, unknown>)[field] = JSON.parse(JSON.stringify(beforeValue));
        changed = true;
      } else if (!equal(currentValue, beforeValue)) {
        keptChanges = true;
      }
    }

    if (beforeLoc.section !== afterLoc.section) {
      const still = findInDoc(next, key);
      if (still && still.section === afterLoc.section) {
        moveTask(next, key, beforeLoc.section, beforeLoc.index);
        changed = true;
      } else {
        keptChanges = true;
      }
    }
  }

  if (changed) next.updated_at = before.updated_at ?? next.updated_at;
  return { doc: next, changed, keptChanges };
}