import { App, TFile, normalizePath } from "obsidian";
import type { JDashboardSettings } from "../types";
import { createNoteFromTemplate } from "./templates";
import { finishTemplaterFile } from "./templater";
import { moment } from "./moment";

/**
 * 模板目录（templateFolder）中的场景模板清单。
 * 读取模板 frontmatter 的 type / target_folder，供「从模板新建」按场景分组并自动落到目标目录。
 */

export interface ScenarioTemplate {
  path: string;
  fileName: string;
  /** 去掉「模板」「模板」等后缀后的展示名 */
  name: string;
  type: string;
  targetFolder: string;
}

export interface TemplateFrontmatter {
  type: string;
  targetFolder: string;
}

function stripQuotes(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "");
}

/** 只解析模板需要的两个顶层字段，不执行 Templater 语法，也不依赖 YAML 解析器 */
export function parseTemplateFrontmatter(content: string): TemplateFrontmatter {
  const match = content.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { type: "", targetFolder: "" };
  let type = "";
  let targetFolder = "";
  for (const line of match[1].split(/\r?\n/)) {
    if (/^\s/.test(line)) continue;
    const field = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!field) continue;
    const key = field[1].toLowerCase();
    const value = stripQuotes(field[2]);
    if (key === "type") type = value;
    else if (key === "target_folder") targetFolder = value.replace(/^\/+|\/+$/g, "");
  }
  return { type, targetFolder };
}

/** 模板 type 的默认落点（模板自身 target_folder 缺失时兜底） */
export function defaultFolderForTemplateType(type: string, settings: JDashboardSettings): string {
  const clean = (type ?? "").trim().replace(/^<|>$/g, "");
  const key = clean.toLowerCase();
  if (key === "daily-note" || key === "weekly-note" || key === "monthly-note" || key === "review") {
    return settings.dailyNoteFolder.trim() || "01-日志";
  }
  if (clean === "事项记录" || clean === "待办记录") {
    return settings.workRecordFolder.trim() || "01-日志/月度";
  }
  if (clean === "笔记") return settings.inboxFolder.trim() || "00-收件箱";
  if (clean === "剪藏") return "03-素材";
  if (
    clean === "方法论|框架|决策|对话沉淀" ||
    ["方法论", "框架", "决策", "对话沉淀"].includes(clean)
  ) {
    return "02-洞察";
  }
  if (key === "project") return settings.projectFolders.split(",")[0]?.trim() || "04-项目";
  if (key === "content") return "06-输出";
  return "";
}

export function isDailyLikeTemplateType(type: string): boolean {
  const key = (type ?? "").trim().replace(/^<|>$/g, "").toLowerCase();
  return ["daily-note", "weekly-note", "monthly-note", "review", "事项记录", "待办记录"].includes(key);
}

export function isProjectTemplateType(type: string): boolean {
  return (type ?? "").trim().toLowerCase() === "project";
}

export function templateDisplayName(fileName: string): string {
  return fileName
    .replace(/\.md$/i, "")
    .replace(/模板$/, "")
    .trim();
}

export async function listScenarioTemplates(app: App, settings: JDashboardSettings): Promise<ScenarioTemplate[]> {
  const folder = settings.templateFolder.trim().replace(/^\/+|\/+$/g, "");
  if (!folder) return [];
  const files = app.vault
    .getMarkdownFiles()
    .filter((file) => {
      const slash = file.path.lastIndexOf("/");
      const dir = slash === -1 ? "" : file.path.slice(0, slash);
      return dir.toLowerCase() === folder.toLowerCase();
    })
    .sort((a, b) => a.name.localeCompare(b.name, "zh"));

  const templates: ScenarioTemplate[] = [];
  for (const file of files) {
    let content = "";
    try {
      content = await app.vault.cachedRead(file);
    } catch (err) {
      continue;
    }
    const meta = parseTemplateFrontmatter(content);
    const type = meta.type || "其他";
    templates.push({
      path: file.path,
      fileName: file.name,
      name: templateDisplayName(file.name),
      type,
      targetFolder: defaultFolderForTemplateType(type, settings) || meta.targetFolder,
    });
  }
  return templates;
}

const LABEL_ORDER = ["月度记录", "日记与复盘", "收件箱", "素材与论文", "洞察", "项目", "内容创作"];

const TYPE_LABELS: Record<string, string> = {
  "事项记录": "月度记录",
  "待办记录": "月度记录",
  "daily-note": "日记与复盘",
  "weekly-note": "日记与复盘",
  "monthly-note": "日记与复盘",
  "review": "日记与复盘",
  "笔记": "收件箱",
  "剪藏": "素材与论文",
  "方法论|框架|决策|对话沉淀": "洞察",
  "project": "项目",
  "content": "内容创作",
};

export function templateTypeLabel(type: string): string {
  const clean = (type ?? "").trim().replace(/^<|>$/g, "");
  return TYPE_LABELS[type] ?? TYPE_LABELS[clean] ?? clean ?? "其他";
}

/** 按场景分组并保持固定顺序（同场景的多个模板放在同一组） */
export function groupScenarioTemplates(templates: ScenarioTemplate[]): Array<{ type: string; label: string; items: ScenarioTemplate[] }> {
  const groups = new Map<string, ScenarioTemplate[]>();
  for (const template of templates) {
    const label = templateTypeLabel(template.type);
    const list = groups.get(label);
    if (list) list.push(template);
    else groups.set(label, [template]);
  }
  const labels = [...groups.keys()].sort((a, b) => {
    const ai = LABEL_ORDER.indexOf(a);
    const bi = LABEL_ORDER.indexOf(b);
    if (ai !== -1 || bi !== -1) return (ai === -1 ? LABEL_ORDER.length : ai) - (bi === -1 ? LABEL_ORDER.length : bi);
    return a.localeCompare(b, "zh");
  });
  return labels.map((label) => ({
    type: label,
    label,
    items: (groups.get(label) ?? []).sort((a, b) => a.name.localeCompare(b.name, "zh")),
  }));
}

export function sanitizeNoteName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function defaultTitleForTemplate(template: ScenarioTemplate, now: moment.Moment = moment()): string {
  if (template.type === "daily-note") return now.format("YYYY-MM-DD");
  if (template.type === "monthly-note") return now.format("YYYY-MM");
  if (template.type === "weekly-note") return `${now.format("YYYY")} 第${now.format("ww")}周 周复盘`;
  if (template.type === "review") return `${now.format("YYYY-MM-DD")} 复盘`;
  if (template.type === "事项记录") return `${now.format("YYYY")}年${now.format("M")}月事项记录`;
  if (template.type === "待办记录") return `${now.format("YYYY")}年${now.format("M")}月待办记录`;
  return template.name || template.fileName.replace(/\.md$/i, "");
}


export function templateNotePath(template: ScenarioTemplate, title: string): string {
  const cleanTitle = sanitizeNoteName(title) || "未命名笔记";
  const folder = template.targetFolder.trim().replace(/^\/+|\/+$/g, "");
  // 项目模板：创建「项目名/项目名.md」，与「新建项目」保持同一结构
  if (isProjectTemplateType(template.type)) {
    const projectFolder = folder ? `${folder}/${cleanTitle}` : cleanTitle;
    return normalizePath(`${projectFolder}/${cleanTitle}.md`);
  }
  return normalizePath(folder ? `${folder}/${cleanTitle}.md` : `${cleanTitle}.md`);
}

export async function createNoteFromScenarioTemplate(
  app: App,
  template: ScenarioTemplate,
  title: string,
): Promise<TFile | null> {
  const templateFile = app.vault.getAbstractFileByPath(template.path);
  if (!(templateFile instanceof TFile)) throw new Error("模板文件不存在");
  const content = await app.vault.read(templateFile);
  const now = moment();
  const cleanTitle = sanitizeNoteName(title);
  const folder = template.targetFolder.trim().replace(/^\/+|\/+$/g, "");
  const path = templateNotePath(template, cleanTitle);
  if (app.vault.getAbstractFileByPath(path)) {
    throw new Error(`已存在同名笔记：${path}`);
  }
  const created = await createNoteFromTemplate(
    app,
    path,
    content,
    {
      title: cleanTitle,
      date: now.format("YYYY-MM-DD"),
      year: now.format("YYYY"),
      month: now.format("M"),
      folder,
    },
    now,
  );
  if (!created) throw new Error("创建笔记失败");
  return created;
}

export { finishTemplaterFile };