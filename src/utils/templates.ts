import { App, TFile, normalizePath } from "obsidian";
import type { JDashboardSettings } from "../types";
import { moment } from "./moment";
import { ensureFile, readFileOr } from "./vault";
import {
  canRenderWithTemplater,
  hasTemplaterTag,
  renderWithTemplater,
} from "./templater";

/**
 * 模板文件的默认内容与读取 / 初始化工具。
 * 事项记录、待办记录、项目笔记共用：模板不存在时按默认结构创建，避免首次使用只剩空标题。
 */

export const EVENT_TEMPLATE_FILE = "事项记录.md";
export const TODO_TEMPLATE_FILE = "待办记录.md";
export const PROJECT_TEMPLATE_FILE = "项目.md";

export interface TemplateVars {
  year?: string;
  month?: string;
  date?: string;
  title?: string;
  /** 笔记所在文件夹；渲染时由 Templater 的 tp.file.folder() 使用目标文件路径 */
  folder?: string;
}

export const DEFAULT_EVENT_TEMPLATE = `# {{year}}年{{month}}月事项记录

## 本月事项


## 备注

`;

export const DEFAULT_TODO_TEMPLATE = `# {{year}}年{{month}}月待办记录

## 待办清单


## 已完成

`;

export const DEFAULT_PROJECT_TEMPLATE = `---
tags:
  - 项目
created: {{date}}
status: 进行中
target_date:
---

# {{title}}

## 目标


## 待办


## 资料

`;

/** 合并模板变量：未显式传入的年 / 月 / 日期从当前时刻补齐 */
function mergeTemplateVars(vars: TemplateVars, now: any): TemplateVars {
  const current = now ?? moment();
  return {
    year: current.format("YYYY"),
    month: current.format("M"),
    date: current.format("YYYY-MM-DD"),
    ...vars,
  };
}

/**
 * 渲染本插件原有的 {{year}} / {{month}} / {{date}} / {{title}} 占位符。
 * Templater 语法 `<% ... %>` 不在此处理，统一由 Templater 插件解析。
 */
export function renderTemplate(content: string, vars: TemplateVars, now: any = moment()): string {
  const merged = mergeTemplateVars(vars, now);
  return content.replace(/\{\{\s*(year|month|date|title)\s*\}\}/g, (_match, key: keyof TemplateVars) => merged[key] ?? "");
}

/**
 * 按模板内容创建笔记：
 * - 先替换本插件的 {{...}} 占位符；
 * - 模板含 `<% ... %>` 且 Templater 已安装并启用时，交给 Templater 按其 API 解析；
 *   未启用或解析失败时保留 Templater 标签原样，不在插件内重复实现 Templater 语法。
 */
export async function createNoteFromTemplate(
  app: App,
  path: string,
  templateContent: string,
  vars: TemplateVars,
  now: any = moment(),
): Promise<TFile | null> {
  const initial = renderTemplate(templateContent, vars, now);
  const useTemplater = canRenderWithTemplater(app) && hasTemplaterTag(initial);
  const file = await ensureFile(app, path, initial);
  if (!file || !useTemplater) return file;
  const rendered = await renderWithTemplater(app, initial, file);
  if (rendered !== null && rendered !== initial) {
    await app.vault.modify(file, rendered);
  }
  return file;
}

/** 模板文件路径；未配置模板文件夹时返回 null */
export function templatePath(settings: JDashboardSettings, fileName: string): string | null {
  const folder = settings.templateFolder.trim();
  return folder ? normalizePath(`${folder}/${fileName}`) : null;
}

/** 读取模板；模板文件不存在时先按 fallback 创建，再读取（返回最终模板内容） */
export async function readOrCreateTemplate(
  app: App,
  settings: JDashboardSettings,
  fileName: string,
  fallback: string,
): Promise<string> {
  const path = templatePath(settings, fileName);
  if (!path) return fallback;
  const existing = app.vault.getAbstractFileByPath(path);
  if (!(existing instanceof TFile)) {
    const existsOnDisk = await app.vault.adapter.exists(path);
    if (!existsOnDisk) await ensureFile(app, path, fallback);
  }
  return readFileOr(app, path, fallback);
}

/** 首次加载时补齐默认模板文件（仅创建缺失的，不覆盖已有模板） */
export async function ensureDefaultTemplates(app: App, settings: JDashboardSettings): Promise<void> {
  await readOrCreateTemplate(app, settings, EVENT_TEMPLATE_FILE, DEFAULT_EVENT_TEMPLATE);
  await readOrCreateTemplate(app, settings, TODO_TEMPLATE_FILE, DEFAULT_TODO_TEMPLATE);
  await readOrCreateTemplate(app, settings, PROJECT_TEMPLATE_FILE, DEFAULT_PROJECT_TEMPLATE);
}
