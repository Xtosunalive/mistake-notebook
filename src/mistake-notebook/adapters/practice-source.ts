import { normalizePath, type App, TFile, type Vault } from "obsidian";
import type { NotebookState, PracticePackage } from "../types";
import { practiceRows, type PracticeInspection } from "../domain/practice-package";
import { t } from "../i18n";
import { cleanFolder, joinPath, stripBom } from "../utils";
import { generatePracticePackageMarkdown } from "./markdown";
import { frontmatter, indexedMarkdown, isVaultMarkdown } from "./paper-source";

export function practiceDirectory(paperFolder: string): string {
  if (!safePath(paperFolder)) throw new Error(t("重练卷目录路径无效"));
  return normalizePath(joinPath(paperFolder, "重练包"));
}

function safePath(path: string): boolean {
  return Boolean(path) && cleanFolder(path) === path && !/[\u0000-\u001f\u007f:]/.test(path);
}

export async function readVerifiedFile(app: App, path: string, expected: string | undefined): Promise<TFile> {
  const file = app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(file instanceof TFile)) throw new Error(t("目标文件不存在"));
  if (await app.vault.read(file) !== expected || file.path !== path || app.vault.getAbstractFileByPath(path) !== file) {
    throw new Error(t("文件内容与登记不一致，请重新读取"));
  }
  return file;
}

export function isPracticePath(path: string, directory: string): boolean {
  return path.startsWith(directory + "/") && /\.md$/i.test(path) && safePath(path);
}

export function watchPracticeFiles(app: App, paperFolder: string, manifest: string, refresh: () => void, getPacks: () => PracticePackage[]) {
  const vault = app.vault;
  const directory = practiceDirectory(paperFolder);
  const relevant = (path: string) => path === directory || path.startsWith(directory + "/")
    || directory.startsWith(path + "/") || path === manifest
    || getPacks().some(pack => [pack.studentPath, pack.answerPath].some(base => base === path || base.startsWith(path + "/")));
  const external = new Set<string>();
  const tracked = (id: unknown) => getPacks().some(pack => pack.id === id);
  const sameId = (file: { path: string }) => {
    if (!(file instanceof TFile)) return false;
    const meta = app.metadataCache?.getFileCache(file)?.frontmatter;
    const hit = tracked(meta?.practice_id);
    if (hit && !relevant(file.path)) external.add(file.path);
    return hit;
  };
  const changed = (file: { path: string }, from?: string) => {
    if (external.delete(file.path) || (from && external.delete(from))) {
      refresh();
      return;
    }
    if (relevant(file.path) || (from && relevant(from)) || sameId(file)) refresh();
  };
  const cacheRef = app.metadataCache?.on?.("changed", (file, _data, cache) => {
    if (!relevant(file.path) && tracked(cache.frontmatter?.practice_id) && !external.has(file.path)) {
      external.add(file.path);
      refresh();
    }
  });
  const events = [vault.on("create", changed), vault.on("delete", changed),
    vault.on("modify", changed), vault.on("rename", changed)];
  return () => {
    if (cacheRef) app.metadataCache.offref(cacheRef);
    events.forEach(ref => vault.offref(ref));
  };
}

// 宿主索引可能滞后，直接枚举受管目录，保留磁盘上真实的大小写。
async function readCandidates(vault: Vault, directory: string): Promise<string[]> {
  const adapter = vault.adapter;
  if (!await adapter.exists(directory)) return [];
  const candidates: string[] = [];
  async function visit(folder: string) {
    const { files, folders } = await adapter.list(folder);
    for (const path of files) {
      if (!/\.md$/i.test(path)) continue;
      if (!isPracticePath(path, folder) || !isVaultMarkdown(path)) throw new Error(t("重练卷文件路径无效"));
      candidates.push(path);
    }
    for (const sub of folders) {
      if (!sub.startsWith(folder + "/") || !safePath(sub)) {
        throw new Error(t("重练卷目录路径无效"));
      }
      await visit(sub);
    }
  }
  await visit(directory);
  return candidates;
}

export async function inspectPracticeFiles(
  app: App, paperFolder: string, state: NotebookState, packs: PracticePackage[],
  overlay?: Map<string, string>, verified?: ReadonlyMap<string, string>,
): Promise<PracticeInspection[]> {
  if (!packs.length) return [];
  const vault = app.vault;
  const directory = practiceDirectory(paperFolder);
  const ids = new Set(packs.map(pack => pack.id));
  const registeredPaths = new Set<string>();
  for (const pack of packs) registeredPaths.add(pack.studentPath).add(pack.answerPath);
  const wanted = (meta: Record<string, unknown>, path: string) =>
    typeof meta.practice_id === "string" && ids.has(meta.practice_id) || registeredPaths.has(path);
  const files = new Map<string, string>();
  try {
    const paths = new Set(await readCandidates(vault, directory));
    for (const path of paths) files.set(path, await vault.adapter.read(path));
    // 目录外通过宿主索引筛选，仅读取登记路径或命中编号的候选。
    for (const file of indexedMarkdown(app, (meta, path) =>
      !isPracticePath(path, directory) && wanted(meta, path), true, verified)) {
      if (files.has(file.path)) continue;
      const content = await vault.adapter.read(file.path);
      files.set(file.path, content);
    }
    // 已登记外部文件与备份写入后可能尚未入索引，用 adapter.exists 补漏。
    const indexedPaths = new Set([...files.keys()].map(path => path.toLowerCase()));
    for (const path of registeredPaths) {
      if (indexedPaths.has(path.toLowerCase())) continue;
      if (files.has(path) || isPracticePath(path, directory) || !isVaultMarkdown(path)) continue;
      if (!await vault.adapter.exists(path)) continue;
      const content = await vault.adapter.read(path);
      files.set(path, content);
    }
    for (const [path, content] of overlay ?? []) {
      if (!files.has(path) && isVaultMarkdown(path)) files.set(path, content);
    }
  } catch {
    return packs.map(pack => ({ pack, status: "unknown", reason: t("无法读取重练卷目录或文件，请稍后重试") }));
  }
  return inspectPracticeContents(state, packs, directory, files);
}

// v1 没有编号。只核对原路径上的完整生成内容，学生作答栏可有修改。
function matchesLegacy(
  state: NotebookState, pack: PracticePackage, student: string, answer: string, candidates: string[],
): boolean {
  const scope = frontmatter(student)?.scope_label;
  if (typeof scope !== "string") return false;
  const rows = practiceRows(state, pack);
  if (rows.some(row => row.problem || !row.entry)) return false;
  const expected = (locale: "zh" | "en" | "ko") => generatePracticePackageMarkdown({
    practice_id: pack.id, student_path: pack.studentPath, generated_at: pack.generatedAt,
    title: pack.studentPath.split("/").pop().slice(0, -3), scope_label: scope,
    entries: rows.map(row => row.entry),
  }, true, locale);
  const normalize = (text: string) => stripBom(text).replace(/\r\n?/g, "\n").trimEnd();
  const withoutAnswers = (text: string) => normalize(text).replace(
    /^\*\*((?:作答|我的作答|学生作答|Answer|My Answer|Student Answer|답안|내 답안|학생 답안)[：:])\*\*[^\n]*$/gm,
    () => "**______**",
  );
  return (["zh", "en", "ko"] as const).some(locale => {
    const generated = expected(locale);
    const studentBody = withoutAnswers(generated.student);
    const answerBody = normalize(generated.answers);
    return withoutAnswers(student) === studentBody && normalize(answer) === answerBody
      && candidates.filter(content => withoutAnswers(content) === studentBody).length === 1
      && candidates.filter(content => normalize(content) === answerBody).length === 1;
  });
}

interface Candidate {
  path: string;
  meta: Record<string, unknown>;
}

export function inspectPracticeContents(
  state: NotebookState, packs: PracticePackage[], directory: string, files: Map<string, string>,
): PracticeInspection[] {
  const byId = new Map<string, Candidate[]>();
  const legacy = new Map<string, string[]>();
  const registered = new Map<string, number>();
  for (const pack of packs) {
    for (const path of [pack.studentPath, pack.answerPath]) registered.set(path, (registered.get(path) ?? 0) + 1);
  }
  for (const [path, content] of files) {
    const meta = frontmatter(content);
    if (!meta || !isVaultMarkdown(path)) continue;
    if (typeof meta.practice_id === "string") {
      const group = byId.get(meta.practice_id) ?? [];
      group.push({ path, meta });
      byId.set(meta.practice_id, group);
    } else if (meta.schema === "mistake-notebook-practice-v1" && typeof meta.generated_at === "string"
      && isPracticePath(path, directory)) {
      const group = legacy.get(meta.generated_at) ?? [];
      group.push(content);
      legacy.set(meta.generated_at, group);
    }
  }
  return packs.map((pack): PracticeInspection => {
    const conflict = (reason: string): PracticeInspection => ({ pack, status: "conflict", reason });
    const { studentPath, answerPath } = pack;
    if (studentPath === answerPath || !isVaultMarkdown(studentPath) || !isVaultMarkdown(answerPath)) {
      return conflict(t("登记路径无效或两份文件使用了同一路径"));
    }
    const candidates = byId.get(pack.id) ?? [];
    const student = files.get(studentPath);
    const answer = files.get(answerPath);
    if (!candidates.length && student !== undefined && answer !== undefined) {
      if (isPracticePath(studentPath, directory) && isPracticePath(answerPath, directory)
        && registered.get(studentPath) === 1 && registered.get(answerPath) === 1
        && matchesLegacy(state, pack, student, answer, legacy.get(pack.generatedAt) ?? [])) {
        return { pack, status: "available", reason: "", student, answer };
      }
      return conflict(t("原路径文件与登记不符或旧卷无法唯一核对，请找回原文件或重新生成"));
    }
    const roles = new Map<string, string>();
    for (const { meta, path } of candidates) {
      if (meta.paper_id || meta.note_id || meta.topic_id) return conflict(t("同一文件登记了不同身份，请核对"));
      if (meta.schema !== "mistake-notebook-practice-v2" || meta.generated_at !== pack.generatedAt
        || meta.question_count !== pack.items.length) return conflict(t("文件版本、生成时间或题数与登记不符"));
      const role = meta.kind;
      if (role !== "student_paper" && role !== "answer_key") return conflict(t("文件角色无效"));
      if (roles.has(role)) return conflict(t("同一编号的文件存在副本，请核对后重试"));
      roles.set(role, path);
    }
    const resolvedStudent = roles.get("student_paper");
    const resolvedAnswer = roles.get("answer_key");
    if (resolvedStudent === answerPath || resolvedAnswer === studentPath) return conflict(t("重练卷和重练解析卷角色不符"));
    if (!resolvedStudent || !resolvedAnswer) {
      const wrongFile = (content: string, kind: string) => {
        const meta = frontmatter(content);
        return candidates.length > 0 || meta?.schema !== "mistake-notebook-practice-v1" || meta.kind !== kind
          || meta.generated_at !== pack.generatedAt || meta.question_count !== pack.items.length || "practice_id" in meta;
      };
      if ((!resolvedStudent && student !== undefined && wrongFile(student, "student_paper"))
        || (!resolvedAnswer && answer !== undefined && wrongFile(answer, "answer_key"))) {
        return conflict(t("原路径已被其他文件占用，请找回原文件"));
      }
      return { pack, status: "missing", reason: t("缺少重练卷或重练解析卷，请找回原文件") };
    }
    return {
      pack: { ...pack, studentPath: resolvedStudent, answerPath: resolvedAnswer },
      status: "available", reason: "", student: files.get(resolvedStudent), answer: files.get(resolvedAnswer),
    };
  });
}
