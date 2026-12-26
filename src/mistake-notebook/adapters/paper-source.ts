import { getFrontMatterInfo, parseYaml } from "obsidian";
import { stemKey, stripBom } from "../utils";

export function draftId(path: string): string {
  return "paper-" + stemKey("draft:" + path).slice(3);
}

/** 旧宿主没有 getFrontMatterInfo 时也只读取文首的 YAML。 */
export function isPaperDraft(path: string, content: string): boolean {
  const text = stripBom(content).replace(/\r\n?/g, "\n");
  if (!text.startsWith("---\n")) return false;
  try {
    const yaml = typeof getFrontMatterInfo === "function"
      ? getFrontMatterInfo(text).frontmatter
      : text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1];
    if (!yaml) return false;
    const meta = parseYaml(yaml);
    return meta?.paper_id === draftId(path) && String(meta.mistake_notebook_source) === "true"
      && !meta.source_hash && !meta.source_paper;
  } catch {
    return false;
  }
}

export function movedPath(path: string, from: string, to: string): string {
  if (path === from || path.startsWith(from + "/")) return to + path.slice(from.length);
  return path;
}
