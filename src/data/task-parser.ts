import type { TaskItem } from "../types";

/**
 * Markdown 任务行解析与文本清理。
 * 对应反编译包中的 du / uu / fu / pu / gu / mr / _s / Un。
 */

/** 任务行：缩进 + 列表符 + 复选框 + 文本 */
export const TASK_LINE_RE = /^(\s*)([-*+]|\d+[.)])\s*\[([ xX]?)\]\s*(.*)$/;
/** 完成日期：✅ YYYY-MM-DD 或 done/completed/completion:: YYYY-MM-DD */
export const DONE_DATE_RE = /(?:✅|done\s*::|completed\s*::|completion\s*::)\s*(\d{4}-\d{2}-\d{2})/;
/** 截止日期：📅 或 due:: YYYY-MM-DD */
export const DUE_DATE_RE = /(?:📅|due\s*::)\s*(\d{4}-\d{2}-\d{2})/;
/** 开始日期：🛫 或 start:: YYYY-MM-DD */
export const START_DATE_RE = /(?:🛫|start\s*::)\s*(\d{4}-\d{2}-\d{2})/;
/** 文本中的 #标签 */
export const HASH_TAG_RE = /#[\p{L}\p{N}_\u4e00-\u9fa5\/.-]+/gu;

/** 勾选完成后追加的日期标记（用于从任务文本中剥离） */
export const COMPLETION_MARK_RE =
  /\s*(?:\[completion::\s*\d{4}-\d{2}-\d{2}\]|✅\s*\d{4}-\d{2}-\d{2}|(?:done|completed|completion)\s*::\s*\d{4}-\d{2}-\d{2})/g;

/** 解析一段 Markdown 文本中的所有任务行 */
export function parseTaskLines(content: string, path: string): TaskItem[] {
  const lines = content.split("\n");
  const tasks: TaskItem[] = [];
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(TASK_LINE_RE);
    if (!match) continue;
    const [, indentRaw, marker, state, text] = match;
    const completed = state.toLowerCase() === "x";
    const doneMatch = text.match(DONE_DATE_RE);
    const dueMatch = text.match(DUE_DATE_RE);
    const startMatch = text.match(START_DATE_RE);
    const tags = text.match(HASH_TAG_RE)?.map((t) => t.slice(1)) ?? [];
    const priority = text.includes("\u23EB") ? 1 : text.includes("\u{1F53C}") ? 2 : text.includes("\u{1F53D}") ? 3 : 0;
    tasks.push({
      path,
      line: index,
      text: text.trim(),
      completed,
      indent: Math.floor(indentRaw.replace(/\t/g, "  ").length / 2),
      marker,
      due: dueMatch?.[1],
      start: startMatch?.[1],
      done: doneMatch?.[1],
      priority,
      tags,
    });
  }
  return tasks;
}

/**
 * 去掉任务行的列表前缀、完成标记并压缩空白，用于判断「同一行任务是否被外部改动」。
 */
export function cleanTaskText(line: string): string {
  return line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s*\[(?:[ xX]?)\]\s*/, "")
    .replace(COMPLETION_MARK_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}