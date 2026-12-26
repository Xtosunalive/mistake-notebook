import { App, getFrontMatterInfo, parseYaml } from "obsidian";
import type { Paper } from "../types";
import { stemKey, stripBom } from "../utils";

export function draftId(path: string): string {
  return "paper-" + stemKey("draft:" + path).slice(3);
}

/** 旧宿主没有 getFrontMatterInfo 时也只读取文首的 YAML。 */
function frontmatter(content: string): Record<string, unknown> | null {
  const text = stripBom(content).replace(/\r\n?/g, "\n");
  if (!text.startsWith("---\n")) return null;
  try {
    const yaml = typeof getFrontMatterInfo === "function"
      ? getFrontMatterInfo(text).frontmatter
      : text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
    return yaml ? parseYaml(yaml) : null;
  } catch {
    return null;
  }
}

export function isPaperDraft(path: string, content: string): boolean {
  const meta = frontmatter(content);
  return meta?.paper_id === draftId(path) && String(meta.mistake_notebook_source) === "true"
    && !meta.source_hash && !meta.source_paper;
}

/** 只在路径缺失时查询宿主索引。再读候选文件头核对身份，多个匹配时保留原路径。 */
export async function reconnectPapers(app: App, papers: Paper[]): Promise<Paper[]> {
  const missing = new Map<string, Paper>();
  const registered = new Set<string>();
  for (const paper of papers) {
    registered.add(paper.path);
    registered.add(paper.nb_path);
    if (paper.import_key && (!app.vault.getAbstractFileByPath(paper.path) || !app.vault.getAbstractFileByPath(paper.nb_path))) {
      missing.set(paper.id, paper);
    }
  }
  if (!missing.size) return papers;
  const candidates = new Map<string, string | null>();
  for (const file of app.vault.getMarkdownFiles()) {
    if (registered.has(file.path)) continue;
    const cached = app.metadataCache.getFileCache(file)?.frontmatter;
    const paper = missing.get(cached?.paper_id);
    if (!paper || cached?.source_hash !== paper.import_key) continue;
    const meta = frontmatter(await app.vault.read(file).catch(() => ""));
    if (meta?.paper_id !== paper.id || meta.source_hash !== paper.import_key || String(meta.mistake_notebook_source) !== "true") continue;
    const original = meta.source_paper ? paper.nb_path : paper.path;
    if (Boolean(meta.source_paper) === Boolean(meta.notebook)) continue;
    if (app.vault.getAbstractFileByPath(original)) continue;
    candidates.set(original, candidates.has(original) ? null : file.path);
  }
  const paths = new Map<string, string>();
  for (const [original, path] of candidates) {
    if (path && !(await app.vault.adapter.exists(original))) paths.set(original, path);
  }
  if (!paths.size) return papers;
  return papers.map(paper => ({
    ...paper,
    path: paths.get(paper.path) ?? paper.path,
    nb_path: paths.get(paper.nb_path) ?? paper.nb_path,
  }));
}

export function movedPath(path: string, from: string, to: string): string {
  if (path === from || path.startsWith(from + "/")) return to + path.slice(from.length);
  return path;
}
