import type { App, TFile } from "obsidian";

/**
 * Templater 插件（templater-obsidian）的轻量接线。
 *
 * 已安装并启用 Templater 时，把含 `<% ... %>` 的模板内容交给它解析，
 * 支持完整 Templater 语法（含用户脚本函数与光标定位）。
 * 插件内不重复实现 Templater 语法解析。
 */

interface TemplaterInstance {
  create_running_config?: (
    templateFile: TFile | undefined,
    targetFile: TFile,
    runMode: number,
  ) => unknown;
  parse_template?: (config: unknown, content: string) => Promise<string>;
}

interface TemplaterEditorHandler {
  jump_to_next_cursor_location?: (
    file?: TFile | null,
    force?: boolean,
  ) => Promise<void>;
}

interface TemplaterPluginLike {
  templater?: TemplaterInstance;
  editor_handler?: TemplaterEditorHandler;
}

/** 获取已启用插件列表中的 Templater 实例；未安装 / 未启用时返回 null */
export function getTemplaterPlugin(app: App): TemplaterPluginLike | null {
  const plugin = (app as any).plugins?.plugins?.["templater-obsidian"];
  if (!plugin || !plugin.templater) return null;
  return plugin as TemplaterPluginLike;
}

/** 当前 Templater 是否提供按目标文件解析模板所需的方法 */
export function canRenderWithTemplater(app: App): boolean {
  const templater = getTemplaterPlugin(app)?.templater;
  return (
    !!templater &&
    typeof templater.create_running_config === "function" &&
    typeof templater.parse_template === "function"
  );
}

/** 模板内容是否包含 Templater 标签 */
export function hasTemplaterTag(content: string): boolean {
  return /<%[\s\S]*?%>/.test(content);
}

/**
 * 用 Templater 解析模板内容。targetFile 用于解析 tp.file.* 等与当前笔记相关的变量。
 * 未启用或解析失败时返回 null，Templater 标签保持原样。
 */
export async function renderWithTemplater(
  app: App,
  content: string,
  targetFile: TFile,
): Promise<string | null> {
  const templater = getTemplaterPlugin(app)?.templater;
  if (
    !templater ||
    typeof templater.create_running_config !== "function" ||
    typeof templater.parse_template !== "function"
  ) {
    return null;
  }
  try {
    const config = templater.create_running_config(undefined, targetFile, 0);
    if (!config) return null;
    const rendered = await templater.parse_template(config, content);
    return typeof rendered === "string" ? rendered : null;
  } catch (err) {
    console.warn("J Dashboard: Templater 渲染失败，模板标签保持原样", err);
    return null;
  }
}

/** 在笔记打开后调用 Templater 的光标定位，清理 `<% tp.file.cursor(...) %>` 标记 */
export async function finishTemplaterFile(app: App, file: TFile | null | undefined): Promise<void> {
  if (!file) return;
  const handler = getTemplaterPlugin(app)?.editor_handler;
  const jump = handler?.jump_to_next_cursor_location;
  if (typeof jump !== "function") return;
  try {
    await jump.call(handler, file, true);
  } catch (err) {
    // 光标定位失败不影响笔记创建
  }
}
