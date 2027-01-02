import { App, TFile, getFrontMatterInfo, parseYaml } from "obsidian";
import { parseBatchInput } from "../domain/parser";
import { t } from "../i18n";
import type { Paper, PaperLink, ParsedQuestion, Question } from "../types";
import { questionKey } from "../domain/question-identity";
import { cleanFolder, hash16, stemKey, stripBom } from "../utils";

export function draftId(path: string): string {
  return "paper-" + stemKey("draft:" + path).slice(3);
}

/** 只接受 vault 内相对、非隐藏、无控制字符的 .md 路径。 */
export function isVaultMarkdown(path: string): boolean {
  return Boolean(path) && cleanFolder(path) === path && /\.md$/i.test(path)
    && !/(^|\/)\.|[\u0000-\u001f\u007f:]/.test(path);
}

export class IndexPendingError extends Error {}

/** 通过索引筛选候选文件，本批已核验的内容优先于暂缺或过期的索引。 */
export function indexedMarkdown(
  app: App,
  accept: (meta: Record<string, unknown>, path: string) => boolean,
  requireReady = false,
  verified?: ReadonlyMap<string, string>,
): TFile[] {
  return app.vault.getMarkdownFiles().filter(file => {
    if (!isVaultMarkdown(file.path)) return false;
    const current = verified?.get(file.path);
    if (current !== undefined) return accept(frontmatter(current) ?? {}, file.path);
    const cache = app.metadataCache?.getFileCache(file);
    if (requireReady && (cache === null || cache === undefined)) {
      throw new IndexPendingError(t("文件索引尚未就绪，请稍后重试"));
    }
    const meta = cache?.frontmatter ?? {};
    return accept(meta, file.path);
  });
}

/** 旧宿主没有 getFrontMatterInfo 时也只读取文首的 YAML。 */
export function frontmatter(content: string): Record<string, unknown> | null {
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

export function looksLikePracticeFile(content: string): boolean {
  const meta = frontmatter(content);
  if (meta?.practice_id || meta?.kind === "student_paper" || meta?.kind === "answer_key") return true;
  if (meta?.schema === "mistake-notebook-practice-v1" || meta?.schema === "mistake-notebook-practice-v2") return true;
  // 卷头若被移到随卷笔记位置可能缺一个"-"，frontmatter 解析不到，这里按残缺卷头兜底。
  const header = stripBom(content.slice(0, 2048)).replace(/\r\n?/g, "\n").split("\n---", 1)[0];
  return /^(practice_id\s*:|schema:\s*["']?mistake-notebook-practice-)/m.test(header);
}

/** 只核对登记路径上的原卷。自定义模板可能仅在题目块登记原卷 ID。 */
export function matchesOriginal(paper: Paper, content: string, requireIdentity = false): boolean {
  const text = stripBom(content).replace(/\r\n?/g, "\n");
  const meta = frontmatter(text);
  if (/^---[ \t]*\n/.test(text) && (!meta || typeof meta !== "object" || Array.isArray(meta))) return false;
  if (meta?.practice_id || meta?.source_paper || meta?.kind === "student_paper" || meta?.kind === "answer_key") return false;
  if (meta?.paper_id && meta.paper_id !== paper.id) return false;
  if (meta?.source_hash && paper.import_key && meta.source_hash !== paper.import_key) return false;
  if (meta?.mistake_notebook_source != null && String(meta.mistake_notebook_source) !== "true") return false;
  if (meta?.paper_id === paper.id) return true;
  if (paper.markdown_contract !== "structured") {
    if (!requireIdentity || (paper.import_key && meta?.source_hash === paper.import_key)) return true;
  }
  const block = text.match(/<!-- mistake-notebook-question\nqid: [^\n]+\npaper_id: ([^\n]+)\n/);
  return block?.[1] === paper.id;
}

/** 只核对登记路径上的随卷笔记：必须同时登记本卷 paper_id 与 source_paper，其余角色一律拒绝。 */
export function matchesNotebook(paper: Paper, content: string): boolean {
  const meta = frontmatter(content);
  return meta?.paper_id === paper.id && Boolean(meta.source_paper) && !meta.notebook
    && !meta.note_id && !meta.topic_id && !looksLikePracticeFile(content);
}

export function isPaperDraft(path: string, content: string): boolean {
  const meta = frontmatter(content);
  return meta?.paper_id === draftId(path) && String(meta.mistake_notebook_source) === "true"
    && !meta.source_hash && !meta.source_paper;
}

/** 来源行的题目指纹，不区分顺序，供已关联题目比对使用。 */
export function sourceKey(item: { stem: string; options: string[] }): string {
  return hash16(questionKey(item.stem, item.options));
}

/** 来源文件的问题行指纹，含重复行，用于稳定核对原卷。 */
export function sourceRows(items: ParsedQuestion[]): { order: number; key: string }[] {
  return items.map((item) => ({ order: item.order, key: sourceKey(item) }));
}

/** 本卷按 order 排序的关联题目，关联失效的题目直接丢弃。 */
export function linkedQuestions(paperId: string, links: PaperLink[], questions: Question[]): Question[] {
  return links
    .filter(link => link.paper_id === paperId)
    .sort((a, b) => a.order - b.order)
    .flatMap(link => questions.find(question => question.qid === link.qid) ?? []);
}

// 旧手写卷来源行指纹：仅当文件内容与原卷及已关联题目都吻合时返回，否则 undefined
export function legacySourceBasis(paper: Paper, content: string, linked: Question[]): Paper["source_basis"] | undefined {
  if (!matchesOriginal(paper, content) || !matchesSource(paper, content, linked)) return undefined;
  const parsed = parseBatchInput(content);
  if (parsed.error || !parsed.items.length) return undefined;
  return { version: 1, rows: sourceRows(parsed.items) };
}

/** 按来源行指纹核对原卷：优先比对导入时记录的逐行指纹，旧数据退回已关联题目的指纹序列。 */
function matchesSource(paper: Paper, content: string, linked: Question[]): boolean {
  const parsed = parseBatchInput(content);
  if (parsed.error || !parsed.items.length) return false;
  const rows = sourceRows(parsed.items);
  if (paper.source_basis) {
    return JSON.stringify(rows) === JSON.stringify(paper.source_basis.rows);
  }
  const dedup = (keys: string[]) => keys.filter((key, index, all) => all.indexOf(key) === index);
  return JSON.stringify(dedup(rows.map(row => row.key)))
    === JSON.stringify(dedup(linked.map(sourceKey)));
}

/** 原卷或随卷笔记离线移动后，即使旧位置被其他文件占用也按身份重新定位。 */
export async function reconnectPapers(app: App, papers: Paper[]): Promise<Paper[]> {
  const missing = new Map<string, Paper>();
  const registered = new Set<string>();
  const occupied = new Map<string, TFile>();
  for (const paper of papers) {
    registered.add(paper.path);
    registered.add(paper.nb_path);
    if (!paper.import_key) continue;
    for (const path of [paper.path, paper.nb_path]) {
      const file = app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        const meta = app.metadataCache.getFileCache(file)?.frontmatter;
        if (meta?.paper_id === paper.id && Boolean(meta.source_paper) === (path === paper.nb_path)) continue;
        occupied.set(path, file);
      }
      missing.set(paper.id, paper);
    }
  }
  if (!missing.size) return papers;
  const candidates = new Map<string, string | null>();
  let found: TFile[];
  try {
    found = indexedMarkdown(app, meta => typeof meta.paper_id === "string" && missing.has(meta.paper_id), true);
  } catch (error) {
    if (error instanceof IndexPendingError) return papers;
    throw error;
  }
  for (const file of found) {
    if (registered.has(file.path)) continue;
    const cached = app.metadataCache.getFileCache(file)?.frontmatter;
    const paper = missing.get(cached?.paper_id);
    if (!paper || cached?.source_hash !== paper.import_key) continue;
    const content = await app.vault.read(file);
    if (looksLikePracticeFile(content)) continue;
    const meta = frontmatter(content);
    if (meta?.paper_id !== paper.id || meta.source_hash !== paper.import_key || String(meta.mistake_notebook_source) !== "true") continue;
    const original = meta.source_paper ? paper.nb_path : paper.path;
    if (Boolean(meta.source_paper) === Boolean(meta.notebook)) continue;
    if (app.vault.getAbstractFileByPath(original) && !occupied.has(original)) continue;
    candidates.set(original, candidates.has(original) ? null : file.path);
  }
  const paths = new Map<string, string>();
  for (const [original, path] of candidates) {
    if (!path) continue;
    const file = occupied.get(original);
    if (file) {
      const paper = papers.find(item => item.path === original || item.nb_path === original);
      if (!paper || file.path !== original) continue;
      const matches = paper.path === original ? matchesOriginal : matchesNotebook;
      const current = await app.vault.read(file);
      if (matches(paper, current) || (original === paper.nb_path && looksLikePracticeFile(current))) continue;
    } else if (await app.vault.adapter.exists(original)) continue;
    paths.set(original, path);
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

/** 删除恢复用：手写原卷与导入时不同时，统计还能找到几道题的题干，交给用户确认。 */
export function editedOriginalMatch(paper: Paper, content: string, links: PaperLink[], questions: Question[]) {
  if (paper.markdown_contract === "structured" || !matchesOriginal(paper, content)) return null;
  const stems = new Set(parseBatchInput(content).items.map(item => questionKey(item.stem, item.options)));
  const linked = links.flatMap(link => questions.find(question => question.qid === link.qid) ?? []);
  return { matched: linked.filter(question => stems.has(questionKey(question.stem, question.options))).length, total: linked.length };
}

export interface OriginalMatch { file: TFile; content: string; verified: boolean }

/** 解析试卷当前对应的原卷文件：身份核验通过的优先，登记路径上的手写卷按来源指纹标记可信度。 */
export async function locateOriginal(app: App, paper: Paper, linked: Question[]): Promise<OriginalMatch> {
  const candidates = indexedMarkdown(app, (meta, path) =>
    path !== paper.nb_path && (path === paper.path || (meta.paper_id === paper.id && !meta.source_paper)), true);
  const verified: { file: TFile; path: string; content: string }[] = [];
  let registered: { file: TFile; content: string } | null = null;
  for (const file of candidates) {
    const path = file.path;
    const content = await app.vault.read(file);
    const strict = matchesOriginal(paper, content, true);
    const registeredCandidate = !strict && path === paper.path
      && paper.markdown_contract !== "structured" && matchesOriginal(paper, content);
    if (!strict && !registeredCandidate) continue;
    const meta = frontmatter(content);
    // 两种生成文件共享卷号和指纹。自定义原卷模板可能只保留原题标题或结构块。
    if (String(meta?.mistake_notebook_source) === "true" && !meta?.notebook
      && !/^##[ \t]+Q\d+\b/m.test(content) && !/^<!-- mistake-notebook-question\r?$/m.test(content)) continue;
    if (path !== paper.path) {
      if (meta?.paper_id !== paper.id) continue;
      if (String(meta.mistake_notebook_source) !== "true") continue;
      if (paper.import_key && meta.source_hash !== paper.import_key) continue;
    }
    if (strict) verified.push({ file, path, content });
    else registered = { file, content };
  }
  if (verified.length > 1) {
    throw new Error(t("原卷存在多个同编号的文件，请核对后重试"));
  }
  const pick = verified[0];
  if (pick) {
    if (await app.vault.read(pick.file) !== pick.content || pick.file.path !== pick.path
      || app.vault.getAbstractFileByPath(pick.path) !== pick.file) {
      throw new Error(t("原卷已变化，请重新打开"));
    }
    return { file: pick.file, content: pick.content, verified: true };
  }
  if (registered) {
    return { file: registered.file, content: registered.content, verified: matchesSource(paper, registered.content, linked) };
  }
  throw new Error(t("找不到身份匹配的原卷，请核对来源"));
}

/** 打开原卷前强制身份核验，不通过直接拒绝。 */
export async function resolveOriginal(app: App, paper: Paper, linked: Question[] = []): Promise<{ file: TFile; content: string }> {
  const match = await locateOriginal(app, paper, linked);
  if (!match.verified) throw new Error(t("原卷身份无法确认，内容与导入时不一致，请核对后再打开"));
  return { file: match.file, content: match.content };
}
