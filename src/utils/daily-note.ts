import { App, TFile, normalizePath } from "obsidian";
import type { JDashboardSettings } from "../types";
import { moment } from "./moment";
import { ensureFile } from "./vault";
import { createNoteFromTemplate, renderTemplate, templatePath } from "./templates";
import {
  canRenderWithTemplater,
  finishTemplaterFile,
  hasTemplaterTag,
  renderWithTemplater,
} from "./templater";

/**
 * 每日日记的路径与追加写入工具。
 * 新建任务弹窗、快速记录模块共用同一份路径 / 换行 / 模板规则，避免两处逻辑漂移。
 */

export const DAILY_TEMPLATE_FILE = "日记模板.md";

/** 今日日记路径：`日记文件夹/YYYY-MM-DD.md`；文件夹留空时放在库根目录 */
export function dailyNotePath(settings: JDashboardSettings, date: moment.Moment = moment()): string {
  const folder = settings.dailyNoteFolder.trim();
  const name = `${date.format("YYYY-MM-DD")}.md`;
  return normalizePath(folder ? `${folder}/${name}` : name);
}

const QUICK_SECTION_HEADING = "## 快速记录";

/** 分离日记末尾的导航页脚（`---` + 仅包含双链的导航行） */
function splitFooter(content: string): { body: string; footer: string } {
  const lines = content.split("\n");
  let sep = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === "---") {
      sep = i;
      break;
    }
  }
  if (sep <= 0) return { body: content, footer: "" };
  const tailLines = lines.slice(sep + 1);
  const nonEmpty = tailLines.map((l) => l.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return { body: content, footer: "" };
  // 只把纯双链导航视为页脚；如果分隔符后还有普通正文，说明它不是尾部页脚
  if (!nonEmpty.every((l) => l.includes("[[") && !/^#{1,6}\s/.test(l))) {
    return { body: content, footer: "" };
  }
  const body = lines.slice(0, sep).join("\n").replace(/\s+$/, "");
  const footer = "---\n" + tailLines.join("\n").replace(/^\s+|\s+$/g, "");
  return { body, footer };
}

/** 把快速记录内容追加到「快速记录」分区，并保持日记底部导航仍在末尾 */
function appendToQuickSection(body: string, addition: string): string {
  const trimmedBody = body.replace(/\s+$/, "");
  const lines = trimmedBody.split("\n");
  let lastHeading = "";
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^#{1,6}\s/.test(lines[i])) {
      lastHeading = lines[i].trim();
      break;
    }
  }
  const additionText = addition.replace(/\s+$/, "");
  if (lastHeading === QUICK_SECTION_HEADING) {
    return `${trimmedBody}\n${additionText}`;
  }
  if (!trimmedBody) return `${QUICK_SECTION_HEADING}\n\n${additionText}`;
  return `${trimmedBody}\n\n${QUICK_SECTION_HEADING}\n\n${additionText}`;
}

/** 追加内容：放入正文末尾的「快速记录」分区，避免落到页脚导航后面 */
export function joinAppend(existing: string, addition: string): string {
  if (existing.length === 0) return addition;
  const { body, footer } = splitFooter(existing);
  const nextBody = appendToQuickSection(body, addition);
  if (!footer) return nextBody + "\n";
  return `${nextBody}\n\n${footer}\n`;
}

/**
 * 读取日记模板：优先使用模板文件夹中的「日记模板.md」（Talos 场景模板），
 * 不存在时回退到设置里的 dailyNoteTemplate 文本。
 */
async function readDailyTemplate(app: App, settings: JDashboardSettings): Promise<string> {
  const path = templatePath(settings, DAILY_TEMPLATE_FILE);
  if (path) {
    const file = app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      try {
        return await app.vault.read(file);
      } catch (err) {
        // 读取失败时回退到文本模板
      }
    }
  }
  return settings.dailyNoteTemplate;
}

/** 创建今日日记（不存在时）；返回创建后的文件，已存在或失败返回 null / 已有文件 */
export async function createDailyNote(
  app: App,
  settings: JDashboardSettings,
  date: moment.Moment = moment(),
): Promise<TFile | null> {
  const path = dailyNotePath(settings, date);
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const template = await readDailyTemplate(app, settings);
  if (!template.trim()) {
    return ensureFile(app, path, "");
  }
  const vars = {
    year: date.format("YYYY"),
    month: date.format("M"),
    date: date.format("YYYY-MM-DD"),
    title: date.format("YYYY-MM-DD"),
    folder: settings.dailyNoteFolder.trim(),
  };
  return createNoteFromTemplate(app, path, template, vars, date);
}

/** 把文本追加到今日日记末尾（不存在时按日记模板创建），返回目标文件路径 */
export async function appendToDailyNote(
  app: App,
  settings: JDashboardSettings,
  text: string,
): Promise<string> {
  const date = moment();
  const path = dailyNotePath(settings, date);
  const addition = text.endsWith("\n") ? text : text + "\n";
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) {
    const content = await app.vault.read(existing);
    await app.vault.modify(existing, joinAppend(content, addition));
  } else {
    const created = await createDailyNote(app, settings, date);
    if (created) {
      const rendered = await app.vault.read(created);
      await app.vault.modify(created, joinAppend(rendered, addition));
    } else {
      await ensureFile(app, path, addition);
    }
  }
  return path;
}

/** 把空白日记文件按日记模板渲染填充（用于通过双链跳转自动创建的空文件） */
export async function fillEmptyDailyNote(
  app: App,
  settings: JDashboardSettings,
  file: TFile,
): Promise<boolean> {
  const date = moment(file.basename, "YYYY-MM-DD", true);
  if (!date.isValid()) return false;
  const template = await readDailyTemplate(app, settings);
  if (!template.trim()) return false;
  const vars = {
    year: date.format("YYYY"),
    month: date.format("M"),
    date: date.format("YYYY-MM-DD"),
    title: file.basename,
    folder: settings.dailyNoteFolder.trim(),
  };
  const initial = renderTemplate(template, vars, date);
  let content = initial;
  if (canRenderWithTemplater(app) && hasTemplaterTag(initial)) {
    const rendered = await renderWithTemplater(app, initial, file);
    if (rendered !== null) content = rendered;
  }
  await app.vault.modify(file, content);
  await finishTemplaterFile(app, file);
  return true;
}
