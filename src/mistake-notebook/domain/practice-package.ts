import type { NotebookState, PracticePackage, Question } from "../types";
import { t } from "../i18n";
import { choiceKey, gradeAnswer, canAutoGrade } from "./grading";
import { hash16 } from "../utils";
import type { ReviewSessionItem } from "./review-queue";

export type PracticeStatus = "available" | "missing" | "conflict" | "unknown";

export interface PracticeInspection {
  pack: PracticePackage;
  status: PracticeStatus;
  reason: string;
  student?: string;
  answer?: string;
}

export interface PracticeAnswer {
  qid: string;
  answer: string;
}

export function practiceHeading(index: number): string {
  return `P${String(index + 1).padStart(2, "0")}`;
}

export function questionFingerprint(question: Question): string {
  return hash16(JSON.stringify([question.type, question.stem, question.options, question.answer]));
}

function sourceLookup(state: NotebookState) {
  const questions = new Map(state.questions.map(question => [question.qid, question]));
  const papers = new Map(state.papers.map(paper => [paper.id, paper]));
  const links = new Map(state.paper_links.map(link => [JSON.stringify([link.paper_id, link.qid]), link]));
  return ({ qid, paperId }: ReviewSessionItem) => {
    const question = questions.get(qid);
    const paper = papers.get(paperId);
    const link = links.get(JSON.stringify([paperId, qid]));
    return question && paper && link ? { question, paper, link } : null;
  };
}

export function practiceEntries(state: NotebookState, items: ReviewSessionItem[]) {
  if (!items.length) throw new Error(t("请先选择要重练的题目"));
  if (new Set(items.map(item => item.qid)).size !== items.length) throw new Error(t("重练卷不能重复选题"));
  const lookup = sourceLookup(state);
  const entries = items.map((item, index) => {
    const entry = lookup(item);
    if (!entry) throw new Error(t("{heading} 的题目或原卷关联已失效，请重新选题", { heading: practiceHeading(index) }));
    return entry;
  });
  const gradable = entries.filter(entry => canAutoGrade(entry.question));
  if (!gradable.length) throw new Error(t("无可自动判分题"));
  return gradable;
}

export function checkPracticePackages(value: PracticePackage[]): PracticePackage[] {
  const invalid = () => { throw new Error(t("重练卷清单损坏，请检查 practice_packages.json")); };
  if (!Array.isArray(value)) invalid();
  const ids = new Set<string>();
  for (const pack of value) {
    if (!pack || typeof pack.id !== "string" || !pack.id || ids.has(pack.id) || typeof pack.studentPath !== "string"
      || typeof pack.answerPath !== "string" || typeof pack.generatedAt !== "string" || !Array.isArray(pack.items)
      || !pack.items.length || pack.items.some(item => !item || typeof item.qid !== "string" || !item.qid
        || typeof item.paperId !== "string" || !item.paperId || !Number.isInteger(item.order) || typeof item.fingerprint !== "string")
      || new Set(pack.items.map(item => item.qid)).size !== pack.items.length) invalid();
    ids.add(pack.id);
  }
  return value;
}

export function practiceRows(state: NotebookState, pack: PracticePackage) {
  const lookup = sourceLookup(state);
  const recorded = new Map(state.attempts.filter(attempt => attempt.practice_id === pack.id).map(attempt => [attempt.qid, attempt]));
  return pack.items.map((item, index) => {
    const entry = lookup(item);
    const attempt = recorded.get(item.qid);
    const problem = !entry ? t("题目或原卷关联已失效")
      : entry.link.order !== item.order || questionFingerprint(entry.question) !== item.fingerprint ? t("题目或答案已变更，请重新生成")
      : entry.question.type === "single_choice" && !practiceChoice(entry.question, entry.question.answer)
        ? t("单选题标答无法唯一对应选项，请核对原题") : "";
    return { item, heading: practiceHeading(index), entry, attempt, problem, readOnly: Boolean(entry && !canAutoGrade(entry.question)) };
  });
}

export function paperQuestionIds(state: NotebookState): Map<string, Set<string>> {
  const questions = new Set(state.questions.map(question => question.qid));
  const result = new Map<string, Set<string>>();
  for (const paper of state.papers) {
    if (!result.has(paper.id)) result.set(paper.id, new Set());
  }
  for (const link of state.paper_links) {
    const ids = result.get(link.paper_id);
    if (ids && questions.has(link.qid)) ids.add(link.qid);
  }
  return result;
}

export function practiceSources(state: NotebookState, pack: PracticePackage, counts = paperQuestionIds(state)) {
  const papers = new Map(state.papers.map(paper => [paper.id, paper]));
  const selected = new Map<string, Set<string>>();
  for (const item of pack.items) {
    const ids = selected.get(item.paperId) ?? new Set<string>();
    ids.add(item.qid);
    selected.set(item.paperId, ids);
  }
  return [...selected].map(([paperId, ids]) => ({
    paperId,
    paper: papers.get(paperId),
    selected: ids.size,
    missing: [...ids].filter(qid => !counts.get(paperId)?.has(qid)).length,
    total: counts.get(paperId)?.size ?? 0,
  }));
}

export function practiceChoice(question: Question, value: string): string {
  return question.type === "single_choice" ? choiceKey(question.options, value, "exact") : "";
}

export function practiceRevision(inspection: PracticeInspection): string {
  return hash16(JSON.stringify([inspection.pack, inspection.student, inspection.answer]));
}

/** 软件内未交的当前题回车即提交，已交才切到下一题。 */
export function practiceEnterAction(submitted: boolean): "submit" | "next" {
  return submitted ? "next" : "submit";
}

/** 解析卷只在全部可判题都有本包记录后可打开。 */
export function practiceAnswerKeyReady(rows: ReadonlyArray<{ readOnly: boolean; attempt?: unknown }>): boolean {
  const gradable = rows.filter(row => !row.readOnly);
  return gradable.length > 0 && gradable.every(row => Boolean(row.attempt));
}

/** 交回只取学生卷已填且未交的答案。空白、占位、冲突、只读和已交都不入账。 */
export function practiceFileAnswers(
  rows: ReadonlyArray<{ qid: string; attempt?: unknown; readOnly: boolean; problem: string }>,
  fileValues: ReadonlyMap<string, string>,
  conflicts: ReadonlySet<string>,
): PracticeAnswer[] {
  const answers: PracticeAnswer[] = [];
  for (const row of rows) {
    const filled = (fileValues.get(row.qid) ?? "").trim();
    if (row.attempt || row.readOnly || row.problem || conflicts.has(row.qid) || !filled || filled === "______") continue;
    answers.push({ qid: row.qid, answer: filled });
  }
  return answers;
}

/** 删除只结束一份重练卷。缺文件只去登记；可用卷只删那一对已核验文件。冲突和无法核验直接拒绝。 */
export function planPracticeRemoval(
  inspections: PracticeInspection[],
  packages: PracticePackage[],
  practiceId: string,
  protectedPaths: readonly string[],
): { removeFiles: string[] } {
  if (packages.filter(pack => pack.id === practiceId).length !== 1) throw new Error(t("重练卷编号不唯一，已停止"));
  const matches = inspections.filter(item => item.pack.id === practiceId);
  if (matches.length !== 1) throw new Error(t("重练卷编号不唯一，已停止"));
  const current = matches[0];
  if (current.status !== "missing" && current.status !== "available") {
    throw new Error(t("这份重练卷无法核对，不能删除"));
  }
  if (current.status === "missing") return { removeFiles: [] };
  const studentPath = current.pack.studentPath;
  const answerPath = current.pack.answerPath;
  const blocked = new Set(protectedPaths.map(path => path.toLowerCase()));
  for (const pack of packages) {
    if (pack.id === practiceId) continue;
    blocked.add(pack.studentPath.toLowerCase());
    blocked.add(pack.answerPath.toLowerCase());
  }
  if (!studentPath || !answerPath || studentPath.toLowerCase() === answerPath.toLowerCase()
    || blocked.has(studentPath.toLowerCase()) || blocked.has(answerPath.toLowerCase())) {
    throw new Error(t("重练卷路径不唯一，已停止"));
  }
  return { removeFiles: [studentPath, answerPath] };
}

export function checkedAnswers(state: NotebookState, pack: PracticePackage, answers: PracticeAnswer[]) {
  if (!Array.isArray(answers) || !answers.length) throw new Error(t("请至少提交一道已作答的题"));
  if (answers.some(answer => !answer || Object.keys(answer).some(key => key !== "qid" && key !== "answer") || typeof answer.qid !== "string" || !answer.qid
    || typeof answer.answer !== "string" || !answer.answer.trim() || answer.answer.trim() === "______")) throw new Error(t("答案不能为空或格式无效"));
  const selected = new Map(answers.map(answer => [answer.qid, answer.answer]));
  if (selected.size !== answers.length) throw new Error(t("提交题目重复或无效"));
  const rows = practiceRows(state, pack).filter(row => selected.has(row.item.qid));
  if (rows.length !== answers.length) throw new Error(t("存在不属于此重练卷的题目"));
  const validated = rows.map(({ item, heading, entry, attempt, problem, readOnly }) => {
    if (attempt) throw new Error(t("{heading} 已提交，请重新打开重练卷", { heading }));
    if (problem) throw new Error(`${heading} ${problem}`);
    if (readOnly) throw new Error(t("主观题仅供查看"));
    const raw = selected.get(item.qid)!.trim();
    if (entry.question.type === "single_choice" && !practiceChoice(entry.question, raw)) {
      throw new Error(t("{heading} 单选答案必须是有效选项键或唯一匹配的选项全文", { heading }));
    }
    return { ...entry, answer: raw };
  });
  return validated.map(entry => {
    const grade = gradeAnswer(entry.question, entry.answer);
    if (grade.skipped) throw new Error(t("答案不能为空"));
    return { ...entry, correct: grade.ok };
  });
}
