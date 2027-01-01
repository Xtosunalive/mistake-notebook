import type { App } from "obsidian";
import type { CreatedMarkdown } from "./practice-files";
import type { NotebookState, PracticePackage } from "../types";
import type { BackupEnvelope } from "../domain/backup";
import { checkPracticePackages, type PracticeInspection } from "../domain/practice-package";
import { t } from "../i18n";
import { isVaultMarkdown, looksLikePracticeFile } from "./paper-source";
import { inspectPracticeContents, inspectPracticeFiles, isPracticePath, practiceDirectory } from "./practice-source";

function registrationKey(pack: PracticePackage): string {
  const { studentPath: _student, answerPath: _answer, ...rest } = pack;
  return JSON.stringify(rest);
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
