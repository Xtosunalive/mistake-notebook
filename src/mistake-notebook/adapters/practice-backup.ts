import type { App } from "obsidian";
import type { CreatedMarkdown } from "./practice-files";
import type { KnowledgeNote, NotebookState, Paper, PracticePackage } from "../types";
import type { BackupEnvelope } from "../domain/backup";
import { checkPracticePackages, type PracticeInspection } from "../domain/practice-package";
import { t } from "../i18n";
import { frontmatter, isVaultMarkdown, looksLikePracticeFile, matchesNotebook, matchesOriginal } from "./paper-source";
import { stripBom } from "../utils";
import type { PendingSave } from "./transaction";
import { inspectPracticeContents, inspectPracticeFiles, isPracticePath, practiceDirectory } from "./practice-source";

function registrationKey(pack: PracticePackage): string {
  const { studentPath: _student, answerPath: _answer, ...rest } = pack;
  return JSON.stringify(rest);
}

// 共享的卷匹配：路径须等于登记的原卷或笔记本路径，且内容稳定。
function paperMatches(paper: Paper, path: string, content: string): boolean {
  return (path === paper.path && matchesOriginal(paper, content))
    || (paper.nb_path !== undefined && path === paper.nb_path && matchesNotebook(paper, content));
}

// 共享的笔记匹配：frontmatter 的 note_id/topic_id 须与登记一致（允许移动）。
function noteMatches(note: KnowledgeNote, meta: Record<string, unknown>): boolean {
  return meta.note_id === note.id && meta.topic_id === note.topic_id;
}

// 导入前仅对刚解析出的内存备份做路径对齐：若本库已有同 id 且登记一致的
// available 包，沿用其已核验路径，避免恢复旧位置产生副本。文件内容冲突
// 由后续 checkPracticeBackup 与 domain plan 检查，此处不改写磁盘。
export function alignPracticeBackup(backup: BackupEnvelope, inspections: PracticeInspection[]): void {
  const local = new Map(
    inspections.filter(item => item.status === "available").map(item => [item.pack.id, item.pack]),
  );
  for (const pack of backup.data.practice_packages) {
    const current = local.get(pack.id);
    if (!current || current.studentPath === current.answerPath) continue;
    if (registrationKey(current) !== registrationKey(pack)) continue;
    if (pack.studentPath === current.studentPath && pack.answerPath === current.answerPath) continue;
    const pair = backup.assets.filter(asset => asset.owner_id === pack.id
      && (asset.role === "practice_student" || asset.role === "practice_answer"));
    if (pair.length !== 2 || pack.studentPath === pack.answerPath) continue;
    if (pair.some(asset => !isVaultMarkdown(asset.path) ||
      asset.path !== (asset.role === "practice_student" ? pack.studentPath : pack.answerPath))) continue;
    pack.studentPath = current.studentPath;
    pack.answerPath = current.answerPath;
    for (const asset of pair) {
      asset.path = asset.role === "practice_student" ? current.studentPath : current.answerPath;
    }
  }
}

// 空附件只代表历史登记，不占用同名新卷的路径。
export async function checkPracticeBackup(
  app: App, paperFolder: string, state: NotebookState, packages: PracticePackage[], backup: BackupEnvelope,
  phase: "preview" | "written",
  created: readonly CreatedMarkdown[] = [],
): Promise<void> {
  const directory = practiceDirectory(paperFolder);
  const incoming = checkPracticePackages(backup.data.practice_packages);
  const owners = new Map(incoming.map(pack => [pack.id, pack]));
  const target = new Map(packages.map(pack => [pack.id, pack]));
  const localAttempts = new Set(state.attempts.map(row => row.attempt_id));
  for (const attempt of backup.data.attempts) {
    if (!attempt.practice_id) continue;
    const pack = owners.get(attempt.practice_id) ?? target.get(attempt.practice_id);
    if (!pack && localAttempts.has(attempt.attempt_id)) continue;
    if (!pack?.items.some(item => item.paperId === attempt.paper_id && item.qid === attempt.qid)) {
      throw new Error(t("作答的卷号或题号与重练卷登记不符"));
    }
  }
  const attempts = new Map<string, string>();
  for (const attempt of [...state.attempts, ...backup.data.attempts]) {
    if (!attempt.practice_id) continue;
    const key = JSON.stringify([attempt.practice_id, attempt.qid]);
    const prior = attempts.get(key);
    if (prior && prior !== attempt.attempt_id) throw new Error(t("同一重练卷的同一题已有不同作答记录，请核对后再导入"));
    attempts.set(key, attempt.attempt_id);
  }
  const files = new Map<string, string>();
  const roles = new Map<string, Set<string>>();
  const withFiles = new Set<string>();
  for (const asset of backup.assets) {
    if (asset.role !== "practice_student" && asset.role !== "practice_answer") {
      if (asset.content !== null && looksLikePracticeFile(asset.content)) {
        throw new Error(t("备份资产角色冲突，重练卷不能作为其他笔记导入"));
      }
      if (isPracticePath(asset.path, directory)) throw new Error(t("其他备份资产不能写入重练卷目录"));
      if (asset.content !== null) {
        const fail = (): never => { throw new Error(t("备份文件核验失败，写入期间已变化或无法读取：{path}", { path: asset.path })); };
        if (!isVaultMarkdown(asset.path)) fail();
        const meta = frontmatter(stripBom(asset.content));
        const paper = backup.data.papers.find(p => p.id === asset.owner_id);
        if (asset.role === "paper") {
          if (!paper || asset.path !== paper.path || !matchesOriginal(paper, asset.content)) fail();
        } else if (asset.role === "notebook") {
          if (!paper || paper.nb_path === undefined || asset.path !== paper.nb_path || !matchesNotebook(paper, asset.content)) fail();
        } else if (asset.role === "topic_note") {
          const note = (backup.data.knowledge.notes ?? []).find(n => n.id === asset.owner_id);
          if (!note || meta === null || !noteMatches(note, meta)) fail();
        } else fail();
      }
      continue;
    }
    const pack = owners.get(asset.owner_id);
    const expected = asset.role === "practice_student" ? pack?.studentPath : pack?.answerPath;
    if (!pack || asset.path !== expected || !isVaultMarkdown(asset.path)) {
      throw new Error(t("重练卷备份的登记、角色或路径不符"));
    }
    const seen = roles.get(pack.id) ?? new Set<string>();
    if (seen.has(asset.role)) throw new Error(t("重练卷备份包含重复角色"));
    seen.add(asset.role);
    roles.set(pack.id, seen);
    if (asset.content === null) continue;
    if (files.has(asset.path)) throw new Error(t("多份重练卷占用同一路径"));
    files.set(asset.path, asset.content);
    withFiles.add(pack.id);
  }
  for (const pack of incoming) {
    const current = target.get(pack.id);
    if (current && JSON.stringify(current) !== JSON.stringify(pack)) throw new Error(t("同一重练卷编号已有不同登记"));
    if (roles.get(pack.id)?.size !== 2 || pack.studentPath === pack.answerPath) throw new Error(t("重练卷备份的文件登记不完整"));
    if (withFiles.has(pack.id) && (!files.has(pack.studentPath) || !files.has(pack.answerPath))) {
      throw new Error(t("重练卷备份缺少配对文件"));
    }
    target.set(pack.id, pack);
  }
  if (!withFiles.size) return;

  function verify(inspections: PracticeInspection[]) {
    for (const { pack, status, reason } of inspections) {
      if (!withFiles.has(pack.id)) continue;
      const owner = owners.get(pack.id);
      if (status !== "available" || pack.studentPath !== owner.studentPath || pack.answerPath !== owner.answerPath) {
        throw new Error(t("重练卷备份核验失败：{reason}", { reason: reason || t("文件与登记路径不符") }));
      }
    }
  }

  const restored = { ...state, ...backup.data };
  verify(inspectPracticeContents(restored, incoming, directory, files));
  const overlay = phase === "preview" ? files : undefined;
  // 仅本次创建并从磁盘复读一致的文件可在宿主索引建立前参与核验。
  const verified = new Map<string, string>();
  for (const { file, path, text } of created) {
    const current = await app.vault.adapter.read(path).catch(() => null);
    if (file.path !== path || current !== text) throw new Error(t("备份文件核验失败，写入期间已变化或无法读取：{path}", { path }));
    verified.set(path, current);
  }
  verify(await inspectPracticeFiles(app, paperFolder, restored, [...target.values()], overlay, verified));
}

/** v2 恢复：仅创建缺失文件，创建前显式检查存在，已存在须全文相同（可重放）。 */
export async function restoreBackupAssets(app: App, folder: string, pending: PendingSave, create: (path: string, content: string) => Promise<unknown>): Promise<void> {
  const fail = (path: string): never => { throw new Error(t("备份文件核验失败，写入期间已变化或无法读取：{path}", { path })); };
  const metaOf = (c: string) => frontmatter(stripBom(c));
  const expected = new Map<string, (c: string) => boolean>();
  const lower = new Set<string>();
  const register = (path: unknown, check: (c: string) => boolean) => {
    if (typeof path !== "string" || !path) return;
    const key = path.toLowerCase();
    if (lower.has(key)) fail(path);
    lower.add(key);
    expected.set(path, check);
  };
  const read = async (path: string, fallback: unknown): Promise<unknown> => {
    if (!(await app.vault.adapter.exists(path))) return fallback;
    return JSON.parse(stripBom(await app.vault.adapter.read(path)));
  };

  // 纸卷：登记表取待写入文本或 papers.json（可缺）。
  const papersRaw = typeof pending.writes.papers === "string" ? JSON.parse(stripBom(pending.writes.papers)) : await read(`${folder}/papers.json`, []);
  for (const paper of papersRaw as Paper[]) {
    register(paper.path, (c) => paperMatches(paper, paper.path, c));
    if (paper.nb_path) register(paper.nb_path, (c) => paperMatches(paper, paper.nb_path as string, c));
  }

  // 知识笔记：knowledge.json 是 {notes?:[]}；同 id 只登记一次，按 note_id+topic_id 核对移动后的普通 md。
  const knowledgeRaw = typeof pending.writes.knowledge === "string" ? JSON.parse(stripBom(pending.writes.knowledge)) : await read(`${folder}/knowledge.json`, {});
  const knowledge = knowledgeRaw as { notes?: KnowledgeNote[] };
  const byId = new Map<string, KnowledgeNote>();
  for (const note of knowledge.notes ?? []) {
    if (byId.has(note.id)) fail(note.preferred_path);
    byId.set(note.id, note);
  }
  const checkNote = (c: string) => {
    const meta = metaOf(c);
    if (!(meta && typeof meta.note_id === "string")) return false;
    const note = byId.get(meta.note_id);
    return note !== undefined && noteMatches(note, meta);
  };

  // 重练包：登记表取 extras 或 practice_packages.json（可缺）；v1 无 practice_id，v2 要求准确 id，两者都核对 kind。
  const packsText = pending.extras?.find((e) => e.name === "practice_packages")?.text;
  const packs = (packsText != null ? JSON.parse(stripBom(packsText)) : await read(`${folder}/practice_packages.json`, [])) as PracticePackage[];
  for (const pack of packs) {
    const check = (kind: string) => (c: string) => {
      const meta = metaOf(c);
      if (meta?.kind !== kind) return false;
      return (meta.schema === "mistake-notebook-practice-v1" && meta.practice_id === undefined) || (meta.schema === "mistake-notebook-practice-v2" && meta.practice_id === pack.id);
    };
    register(pack.studentPath, check("student_paper"));
    register(pack.answerPath, check("answer_key"));
  }

  // 整体授权：先核实全部动作路径合法且被登记表认可，再开始任何写入。
  const files = pending.files ?? [];
  const seenFiles = new Set<string>();
  for (const file of files) {
    if (!isVaultMarkdown(file.path) || typeof file.content !== "string") fail(file.path);
    const key = file.path.toLowerCase();
    if (seenFiles.has(key)) fail(file.path);
    seenFiles.add(key);
    const check = expected.get(file.path) ?? checkNote;
    if (!check(file.content)) fail(file.path);
  }

  // 逐一执行：已存在须全文相同（不覆盖），缺失才创建，最后复读确认。
  for (const { path, content } of files) {
    if (typeof content !== "string") fail(path);
    if (await app.vault.adapter.exists(path)) {
      if ((await app.vault.adapter.read(path)) !== content) fail(path);
    } else {
      await create(path, content);
    }
    if ((await app.vault.adapter.read(path)) !== content) fail(path);
  }
}
