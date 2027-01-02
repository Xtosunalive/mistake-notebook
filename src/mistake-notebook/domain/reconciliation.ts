import type { NotebookState, PracticePackage, ReviewConfig } from "../types";
import { t } from "../i18n";
import { rebuildDailyLog } from "../utils";
import { questionKey } from "./question-identity";
import { practiceRows, type PracticeInspection } from "./practice-package";
import type { KnowledgeNoteReconciliation, ScannedKnowledgeNote } from "./knowledge-notes";
import type { DeletedPaperRecord } from "./deletion-recovery";
import type { UndoneImport } from "./import-undo";

export interface FileStatus {
  id: string;
  path: string;
  exists: boolean;
}

export interface ReconciliationCount {
  key: string;
  label: string;
  value: number;
  expected?: number;
}

export interface ReconciliationIssue {
  key: string;
  label: string;
  count: number;
  detail: string[];
}

export interface PracticeReconciliation {
  packs: number;
  items: number;
  recorded: number;
  pending: number;
  invalid: number;
  readOnly: number;
}

export interface KnowledgeReconciliation {
  topics: number;
  registeredNotes: number;
  scannedNotes: number;
  linkedNotes: number;
  missingNotes: number;
  unclaimedNotes: number;
  conflicts: number;
  error?: string;
}

export interface ReconciliationReport {
  generatedAt: string;
  healthy: boolean;
  counts: ReconciliationCount[];
  issues: ReconciliationIssue[];
  practice: PracticeReconciliation;
  knowledge: KnowledgeReconciliation;
  pendingSave: boolean;
}

export interface ReconciliationInput {
  state: NotebookState;
  config: ReviewConfig;
  practicePackages: PracticePackage[];
  paperFiles: FileStatus[];
  notebookFiles: FileStatus[];
  scannedNotes: ScannedKnowledgeNote[];
  noteReconciliation: KnowledgeNoteReconciliation;
  practiceInspections?: PracticeInspection[];
  knowledgeError?: string;
  practiceError?: string;
  pendingSave: boolean;
  deletionRecords?: DeletedPaperRecord[];
  undoneImports?: UndoneImport[];
  generatedAt: string;
}

function issue(key: string, label: string, rows: unknown[], detail: (row: unknown) => string): ReconciliationIssue {
  return { key, label, count: rows.length, detail: rows.slice(0, 5).map(detail) };
}

function duplicates<T>(rows: T[], key: (row: T) => string): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(key(row), (counts.get(key(row)) || 0) + 1);
  return [...counts].filter(([, count]) => count > 1).map(([value]) => value);
}

export interface RestorationSourceIndexInput {
  activePairs: ReadonlyArray<{ paper_id: string; qid: string }>;
  deletionRecords?: readonly DeletedPaperRecord[];
  undoneImports?: readonly UndoneImport[];
  practicePackages?: readonly PracticePackage[];
}

// 只读来源索引：统一活跃卷题对、删除、撤销与重练登记的判定口径，
// 供对账与备份恢复共用，避免两边各自维护一套判据。
export function buildRestorationSourceIndex(input: RestorationSourceIndexInput) {
  const pairKey = (paperId: string, qid: string) => JSON.stringify([paperId, qid]);
  const activePairs = new Set(input.activePairs.map(link => pairKey(link.paper_id, link.qid)));
  const deletedPairs = new Set(
    (input.deletionRecords ?? []).flatMap(record =>
      record.paper_links.map(link => pairKey(link.paper_id, link.qid))),
  );
  const undoneAttempts = new Set(
    (input.undoneImports ?? []).flatMap(entry =>
      entry.attempt_ids.map(id => pairKey(entry.paper_id, id))),
  );
  const practiceSources = new Set<string>();
  for (const pack of input.practicePackages ?? []) {
    for (const item of pack.items) {
      practiceSources.add(JSON.stringify([pack.id, item.paperId, item.qid]));
      practiceSources.add(JSON.stringify([null, item.paperId, item.qid]));
    }
  }
  return {
    hasActivePair: (paperId: string, qid: string) => activePairs.has(pairKey(paperId, qid)),
    hasDeletedPair: (paperId: string, qid: string) => deletedPairs.has(pairKey(paperId, qid)),
    hasUndoneAttempt: (paperId: string, attemptId: string) => undoneAttempts.has(pairKey(paperId, attemptId)),
    hasPracticeSource: (practiceId: string | null, paperId: string, qid: string) =>
      practiceSources.has(JSON.stringify([practiceId, paperId, qid])),
  };
}

export function reconcileNotebookState(input: ReconciliationInput): ReconciliationReport {
  const { state } = input;
  const questionsById = new Map(state.questions.map(question => [question.qid, question]));
  const papersById = new Map(state.papers.map(paper => [paper.id, paper]));
  const validQuestionIds = new Set(questionsById.keys());
  const validPaperIds = new Set(papersById.keys());
  const linkedQuestionIds = new Set<string>();
  const danglingLinks: string[] = [];
  const validLinks = state.paper_links.filter(link => {
    const valid = validPaperIds.has(link.paper_id) && validQuestionIds.has(link.qid);
    if (valid) linkedQuestionIds.add(link.qid);
    else danglingLinks.push(`${link.paper_id} → ${link.qid}`);
    return valid;
  });
  const deletionRecords = input.deletionRecords ?? [];
  const undoneImports = input.undoneImports ?? [];
  const undoneAttemptIds = new Set<string>();
  const sourceIndex = buildRestorationSourceIndex({
    activePairs: validLinks,
    deletionRecords,
    undoneImports,
    practicePackages: input.practicePackages,
  });
  const validAttemptIds = new Set<string>();
  const historyAttempts: typeof state.attempts = [];
  const orphanAttempts: typeof state.attempts = [];
  for (const attempt of state.attempts) {
    if (validAttemptIds.has(attempt.attempt_id)) {
      orphanAttempts.push(attempt);
      continue;
    }
    validAttemptIds.add(attempt.attempt_id);
    const wasUndone = sourceIndex.hasUndoneAttempt(attempt.paper_id, attempt.attempt_id);
    if (wasUndone) {
      undoneAttemptIds.add(attempt.attempt_id);
    }
    const practiceOk = sourceIndex.hasPracticeSource(attempt.practice_id ?? null, attempt.paper_id, attempt.qid);
    if (attempt.practice_id && !practiceOk) {
      orphanAttempts.push(attempt);
      continue;
    }
    if (sourceIndex.hasActivePair(attempt.paper_id, attempt.qid)) continue;
    if (sourceIndex.hasDeletedPair(attempt.paper_id, attempt.qid) || wasUndone || practiceOk) {
      historyAttempts.push(attempt);
    } else {
      orphanAttempts.push(attempt);
    }
  }
  const orphanCards = state.cards.filter(card => !validQuestionIds.has(card.qid));
  const countWrong = (attempts: typeof state.attempts) => {
    const wrongCounts = new Map<string, number>();
    const lastSeenTs = new Map<string, string>();
    for (const attempt of attempts) {
      // 只排除“待评补评的历史记录”：补评追加到末尾造成乱序，且前面已有同题更晚 timestamp 的记录。
      const isLateBackfilledJudge = attempt.scene === "first_attempt"
        && attempt.judge_mode === "manual_mark"
        && attempt.due_after === null
        && (attempt.basis !== undefined
          || (lastSeenTs.get(attempt.qid) ?? "") > attempt.timestamp);
      if (isLateBackfilledJudge) continue;
      lastSeenTs.set(attempt.qid, (lastSeenTs.get(attempt.qid) ?? "") > attempt.timestamp ? (lastSeenTs.get(attempt.qid) ?? "") : attempt.timestamp);
      if (!attempt.is_correct) wrongCounts.set(attempt.qid, (wrongCounts.get(attempt.qid) || 0) + 1);
    }
    return wrongCounts;
  };
  const matches = (wrongCounts: Map<string, number>, card: (typeof state.cards)[number]) => {
    const expectedLapses = wrongCounts.get(card.qid) || 0;
    return card.schedule.lapses === expectedLapses
      && card.is_leech === (expectedLapses >= input.config.leech_threshold);
  };
  // 撤销导入的作答不算错；但备份恢复后卡片会重新包含它们，此时按含有效链接的口径也接受。
  const wrongCounts = countWrong(state.attempts.filter(attempt => !undoneAttemptIds.has(attempt.attempt_id)));
  const wrongCountsWithLinks = countWrong(state.attempts.filter(attempt =>
    !undoneAttemptIds.has(attempt.attempt_id) || sourceIndex.hasActivePair(attempt.paper_id, attempt.qid)));
  const scheduleMismatches = state.cards.filter(card =>
    !matches(wrongCounts, card) && !matches(wrongCountsWithLinks, card));
  const expectedDaily = rebuildDailyLog(state.attempts);
  const dailyDates = [...new Set([...Object.keys(state.daily_log), ...Object.keys(expectedDaily)])].sort();
  const dailyMismatches = dailyDates.filter(date => {
    const actual = state.daily_log[date] || { attempts: 0, correct: 0, wrong: 0 };
    const expected = expectedDaily[date] || { attempts: 0, correct: 0, wrong: 0 };
    return actual.attempts !== expected.attempts || actual.correct !== expected.correct || actual.wrong !== expected.wrong;
  });

  const practice = { packs: input.practicePackages.length, items: 0, recorded: 0, pending: 0, invalid: 0, readOnly: 0 };
  const invalidPractice: string[] = [];
  const inspections = new Map(input.practiceInspections?.map(item => [item.pack.id, item]));
  for (const pack of input.practicePackages) {
    const inspection = inspections.get(pack.id);
    const blocked = inspection && inspection.status !== "available";
    for (const row of practiceRows(state, pack)) {
      practice.items += 1;
      if (row.readOnly) {
        practice.readOnly += 1;
        continue;
      }
      if (row.attempt) practice.recorded += 1;
      else if (blocked || row.problem) {
        // 有作答记录的行不计失效，即使后续检查发现问题。
        if (row.problem) invalidPractice.push(t("{path} {heading}：{problem}", { path: pack.studentPath, heading: row.heading, problem: row.problem }));
        practice.invalid += 1;
      } else practice.pending += 1;
    }
  }

  const counts: ReconciliationCount[] = [
    { key: "papers", label: t("卷子"), value: state.papers.length },
    { key: "questions", label: t("题目"), value: state.questions.length, expected: linkedQuestionIds.size },
    { key: "paper_links", label: t("卷题关联"), value: state.paper_links.length, expected: validLinks.length },
    { key: "cards", label: t("复习卡"), value: state.cards.length, expected: state.cards.length - orphanCards.length },
    { key: "attempts", label: t("作答流水"), value: state.attempts.length, expected: state.attempts.length - orphanAttempts.length },
    { key: "rounds", label: t("复习轮次"), value: state.rounds.length },
    { key: "daily_log", label: t("每日统计"), value: Object.keys(state.daily_log).length, expected: Object.keys(expectedDaily).length },
  ];
  if (historyAttempts.length > 0) counts.push({ key: "history_attempts", label: t("已删除或撤销卷的历史作答"), value: historyAttempts.length });
  const issues: ReconciliationIssue[] = [
    issue("orphan_attempts", t("孤儿作答"), orphanAttempts, row => {
      const attempt = row as (typeof orphanAttempts)[number];
      return `${attempt.attempt_id} → ${attempt.qid}`;
    }),
    issue("orphan_cards", t("无题复习卡"), orphanCards, row => (row as (typeof orphanCards)[number]).qid),
    issue("dangling_links", t("悬空卷题关联"), danglingLinks, row => String(row)),
    issue("unlinked_questions", t("无关联题目"), state.questions.filter(question => !linkedQuestionIds.has(question.qid)),
      row => (row as (typeof state.questions)[number]).qid),
    issue("duplicate_question_ids", t("重复题目 ID"), duplicates(state.questions, question => question.qid), row => String(row)),
    issue("duplicate_stem_keys", t("重复题干指纹"), duplicates(state.questions, question => `${question.stem_key}\u0000${questionKey(question.stem, question.options)}`), row => String(row)),
    issue("duplicate_paper_ids", t("重复卷子 ID"), duplicates(state.papers, paper => paper.id), row => String(row)),
    issue("duplicate_paper_paths", t("重复原卷路径"), duplicates(state.papers, paper => paper.path), row => String(row)),
    issue("missing_papers", t("缺失原卷文件"), input.paperFiles.filter(file => !file.exists),
      row => `${(row as FileStatus).id} → ${(row as FileStatus).path}`),
    issue("missing_notebooks", t("缺失随卷错题本"), input.notebookFiles.filter(file => !file.exists),
      row => `${(row as FileStatus).id} → ${(row as FileStatus).path}`),
    issue("schedule_mismatches", t("复习卡错误次数差异"), scheduleMismatches, row => {
      const card = row as (typeof scheduleMismatches)[number];
      return t("{qid}：流水 {attempts} 次，卡片 {lapses} 次", {
        qid: card.qid,
        attempts: wrongCounts.get(card.qid) || 0,
        lapses: card.schedule.lapses,
      });
    }),
    issue("daily_log_mismatches", t("每日统计差异"), dailyMismatches, row => String(row)),
    issue("invalid_practice_items", t("失效重练题"), invalidPractice, row => String(row)),
  ];
  if (input.practiceError) {
    issues.push({ key: "practice_error", label: t("重练卷清单读取失败"), count: 1, detail: [input.practiceError] });
  }
  if (input.practiceInspections) {
    for (const [status, label] of [
      ["available", t("重练卷可用")], ["missing", t("重练卷文件缺失")],
      ["conflict", t("重练卷文件冲突")], ["unknown", t("重练卷暂时无法核验")],
    ] as const) {
      const rows = input.practiceInspections.filter(item => item.status === status);
      const key = "practice_" + status;
      counts.push({ key, label, value: rows.length });
      if (status !== "available" && rows.length) {
        const detail = rows.map(item => t("{path}：{reason}", { path: item.pack.studentPath, reason: item.reason }));
        issues.push(issue(key, label, detail, String));
      }
    }
  }
  const noteReconciliation = input.noteReconciliation;
  const knowledgeIssues = [
    ...noteReconciliation.conflicts.map(conflict => ({
      key: `knowledge_${conflict.kind}`,
      label: t("知识点笔记冲突"),
      count: 1,
      detail: [conflict.message],
    })),
    issue("knowledge_missing_notes", t("缺实体笔记的知识点"), noteReconciliation.missing, row => (row as (typeof noteReconciliation.missing)[number]).path),
    issue("knowledge_unclaimed_notes", t("未认领笔记"), noteReconciliation.unclaimed, row => (row as ScannedKnowledgeNote).file_path),
    issue("knowledge_orphan_notes", t("未知知识点笔记"), noteReconciliation.orphans, row => (row as ScannedKnowledgeNote).file_path),
    issue("knowledge_path_drift", t("笔记语义路径漂移"), noteReconciliation.drift,
      row => t("{path}，应为 {expected}", {
        path: (row as ScannedKnowledgeNote).file_path,
        expected: (row as { expected_topic_path: string }).expected_topic_path,
      })),
  ];
  if (input.knowledgeError) {
    knowledgeIssues.push({ key: "knowledge_error", label: t("知识点笔记扫描失败"), count: 1, detail: [input.knowledgeError] });
  }
  issues.push(...knowledgeIssues);

  return {
    generatedAt: input.generatedAt,
    healthy: input.pendingSave ? false : issues.every(item => !item.count),
    counts,
    issues: issues.filter(item => item.count > 0),
    practice,
    knowledge: {
      topics: (state.knowledge.topics ?? []).filter(topic => topic.status === "active").length,
      registeredNotes: (state.knowledge.notes ?? []).length,
      scannedNotes: input.scannedNotes.length,
      linkedNotes: noteReconciliation.linked.length,
      missingNotes: noteReconciliation.missing.length,
      unclaimedNotes: noteReconciliation.unclaimed.length,
      conflicts: noteReconciliation.conflicts.length,
      error: input.knowledgeError,
    },
    pendingSave: input.pendingSave,
  };
}
