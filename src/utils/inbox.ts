import { App, TFile, normalizePath } from "obsidian";
import type { JDashboardSettings } from "../types";
import { moment } from "./moment";
import { createNoteFromTemplate, readOrCreateTemplate } from "./templates";
import { ensureFolder } from "./vault";

/** 收件箱模板文件名 */
export const INBOX_TEMPLATE_FILE = "收件箱模板.md";

const DEFAULT_INBOX_TEMPLATE = `---
title: {{title}}
date: {{date}}
tags:
  - 收件箱
status: inbox
type: 笔记
summary: {{title}}
---

# {{title}}

## 原始内容


## 我的想法 / 为什么捕获
`;


/** 兼容常见的紧凑待办写法：-[] / -[ ] / -[x] / -[文案] → 标准 - [ ] 文案 */
export function normalizeQuickCaptureText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const compact = line.match(/^(\s*)[-*+]\s*\[\s*([xX ]?)\s*\]\s*(.*)$/);
      if (compact) {
        const state = compact[2].toLowerCase() === "x" ? "x" : " ";
        const rest = compact[3].trim();
        return `${compact[1]}- [${state}]${rest ? " " + rest : " "}`;
      }
      const bracket = line.match(/^(\s*)-\[([^\]\n]+)\]\s*$/);
      if (bracket) return `${bracket[1]}- [ ] ${bracket[2].trim()}`;
      return line;
    })
    .join("\n");
}

export interface QuickCaptureSplit {
  /** 识别出的未完成待办标题（发送时进入任务池 todo），不含复选框前缀 */
  tasks: string[];
  /** 其余笔记内容（进入收件箱） */
  rest: string;
}

const QUICK_TASK_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s*\[([ xX]?)\]\s*(.*)$/;

/**
 * 拆分快速记录输入：
 * - 未勾选的待办行（- [ ] 内容 / -[] 内容等）抽取为任务池待办；
 * - 其余文本保留为普通笔记内容，进入收件箱。
 */
export function splitQuickCapture(text: string): QuickCaptureSplit {
  const normalized = normalizeQuickCaptureText(String(text ?? ""));
  const tasks: string[] = [];
  const restLines: string[] = [];
  for (const line of normalized.split(/\r?\n/)) {
    const match = line.match(QUICK_TASK_LINE_RE);
    if (match) {
      const checked = /x/i.test(match[1] || "");
      const title = String(match[2] || "").replace(/\s+/g, " ").trim();
      if (!checked && title) {
        tasks.push(title);
        continue;
      }
      if (!checked && !title) continue;
    }
    restLines.push(line);
  }
  return { tasks, rest: restLines.join("\n").trim() };
}

export interface QuickCaptureTaskLine {
  /** 在原始输入中的行号（从 0 开始） */
  lineIndex: number;
  /** 去掉复选框前缀后的任务标题原文 */
  title: string;
}

/** 列出快速记录里会被创建为待办的未勾选任务行（含行号，供解析元数据按行回填） */
export function listQuickCaptureTasks(text: string): QuickCaptureTaskLine[] {
  const normalized = normalizeQuickCaptureText(String(text ?? ""));
  const out: QuickCaptureTaskLine[] = [];
  normalized.split(/\r?\n/).forEach((line, lineIndex) => {
    const match = line.match(QUICK_TASK_LINE_RE);
    if (!match) return;
    const checked = /x/i.test(match[1] || "");
    const title = String(match[2] || "").replace(/\s+/g, " ").trim();
    if (!checked && title) out.push({ lineIndex, title });
  });
  return out;
}

/** 从快速输入内容推导一个安全的收件箱笔记标题 */
export function deriveInboxTitle(text: string, now: any = moment()): string {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "";
  let title = firstLine
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+\.\s+)/, "")
    .replace(/#[\w\u4e00-\u9fa5/-]+/g, "")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "");
  if (!title) title = `速记 ${now.format("YYYY-MM-DD HHmmss")}`;
  const chars = Array.from(title);
  if (chars.length > 28) title = chars.slice(0, 28).join("").trim();
  return title || `速记 ${now.format("YYYY-MM-DD HHmmss")}`;
}

/** 获取收件箱内可用的唯一路径 */
async function uniqueInboxPath(app: App, folder: string, base: string): Promise<string> {
  let index = 1;
  while (true) {
    const name = index === 1 ? base : `${base} ${index}`;
    const path = normalizePath(`${folder}/${name}.md`);
    if (!app.vault.getAbstractFileByPath(path) && !(await app.vault.adapter.exists(path))) {
      return path;
    }
    index++;
  }
}

/**
 * 快速记录发送：在收件箱文件夹下按「收件箱模板.md」新建一条速记笔记，
 * 并将输入内容写入「## 原始内容」分区。
 */
export async function captureToInbox(
  app: App,
  settings: JDashboardSettings,
  text: string,
): Promise<string | null> {
  const content = normalizeQuickCaptureText(text.trim());
  if (!content) return null;
  const now = moment();
  const folder = normalizePath(settings.inboxFolder.trim() || "00-收件箱");
  await ensureFolder(app, folder);
  const template = await readOrCreateTemplate(app, settings, INBOX_TEMPLATE_FILE, DEFAULT_INBOX_TEMPLATE);
  const title = deriveInboxTitle(content, now);
  const path = await uniqueInboxPath(app, folder, title);
  const file = await createNoteFromTemplate(
    app,
    path,
    template,
    {
      year: now.format("YYYY"),
      month: now.format("M"),
      date: now.format("YYYY-MM-DD"),
      title,
      folder,
    },
    now,
  );
  if (!(file instanceof TFile)) return null;
  const raw = await app.vault.read(file);
  const headingMatch = /^##[ \t]*原始内容[ \t]*$/m.exec(raw);
  let next: string;
  if (headingMatch) {
    const headingEnd = headingMatch.index + headingMatch[0].length;
    const rest = raw.slice(headingEnd);
    const nextHeadingRel = rest.search(/\n##[ \t]/);
    const sectionEnd = nextHeadingRel === -1 ? raw.length : headingEnd + nextHeadingRel;
    const before = raw.slice(0, headingEnd).replace(/[ \t]+$/, "");
    const after = raw.slice(sectionEnd);
    next = `${before}\n\n${content}\n${after.startsWith("\n") ? after : "\n" + after}`;
  } else {
    next = `${raw.replace(/\s+$/, "")}\n\n${content}\n`;
  }
  await app.vault.modify(file, next);
  return path;
}
