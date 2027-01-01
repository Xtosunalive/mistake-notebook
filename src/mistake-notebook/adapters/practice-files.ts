import { type TFile, type Vault } from "obsidian";
import { type PracticePackage } from "../types";
import { questionFingerprint } from "../domain/practice-package";
import { t } from "../i18n";
import { dayKey, joinPath, makeId, nowIso, safeFileName } from "../utils";
import { generatePracticePackageMarkdown, type PracticePackageEntry } from "./markdown";
import { practiceDirectory } from "./practice-source";

export type CreatedMarkdown = { file: TFile; path: string; text: string };

export async function rollbackCreatedFiles(
  vault: Vault, created: CreatedMarkdown[], error: Error,
): Promise<never> {
  const retained: string[] = [];
  for (const { file, path, text } of created) {
    try {
      if (file.path === path && await vault.read(file) === text) await vault.delete(file);
      else retained.push(file.path);
    } catch {
      retained.push(file.path);
    }
  }
  if (retained.length) {
    throw new Error(t("{message}。以下文件已保留，请核对：{files}", {
      message: error.message,
      files: retained.join(t("、")),
    }));
  }
  throw error;
}

export async function writePracticeFiles(
  vault: Vault, folder: string, scope: string, entries: PracticePackageEntry[],
  create: (path: string, content: string) => Promise<TFile>,
  register: (pack: PracticePackage) => Promise<void>,
): Promise<PracticePackage> {
  const generatedAt = nowIso();
  const base = `${safeFileName(scope).slice(0, 60)}-${dayKey(generatedAt)}`;
  const directory = practiceDirectory(folder);
  let studentPath: string;
  let answerPath: string;
  for (let suffix = 1; ; suffix++) {
    const name = suffix === 1 ? base : `${base}-${suffix}`;
    studentPath = joinPath(directory, `${name}.md`);
    answerPath = joinPath(directory, `${name}-${t("答案解析")}.md`);
    if (!await vault.adapter.exists(studentPath) && !await vault.adapter.exists(answerPath)) break;
  }
  const pack: PracticePackage = {
    id: makeId("practice"), generatedAt, studentPath, answerPath,
    items: entries.map(({ question, link }) => ({
      qid: question.qid, paperId: link.paper_id, order: link.order, fingerprint: questionFingerprint(question),
    })),
  };
  const content = generatePracticePackageMarkdown({
    title: studentPath.split("/").pop().slice(0, -3), scope_label: scope,
    generated_at: generatedAt, entries, student_path: studentPath,
    practice_id: pack.id,
  });
  const created: CreatedMarkdown[] = [];
  try {
    for (const [path, text] of [[studentPath, content.student], [answerPath, content.answers]]) {
      created.push({ file: await create(path, text), path, text });
    }
    await register(pack);
    return pack;
  } catch (error) {
    return rollbackCreatedFiles(vault, created, error);
  }
}
