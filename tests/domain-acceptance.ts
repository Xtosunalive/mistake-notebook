import { PracticeDraft } from "../src/mistake-notebook/domain/practice-draft";
import { practiceAnswerKeyReady, practiceChoice, practiceEnterAction, practiceFileAnswers, practiceSources } from "../src/mistake-notebook/domain/practice-package";
import assert from "node:assert/strict";
import { catalog, changeKnowledge, importPrompt, readKnowledge, topicIndex, topicNotePath, topicNoteTemplate, topicPath, topics } from "../src/mistake-notebook/domain/knowledge";
import { parseSuggestions, suggestionPrompt } from "../src/mistake-notebook/domain/topic-suggestions";
import { prepareQuestion } from "../src/mistake-notebook/domain/question-edit";
import { planImport } from "../src/mistake-notebook/domain/import-plan";
import {
  applyImportUndo,
  createImportUndoRecord,
  parseImportRegistry,
  planImportUndo,
  serializeImportRegistryText,
} from "../src/mistake-notebook/domain/import-undo";
import { choiceOptions, gradeAnswer } from "../src/mistake-notebook/domain/grading";
import { parseBatchInput } from "../src/mistake-notebook/domain/parser";
import { errorDistribution, reviewMetrics, tagStats } from "../src/mistake-notebook/domain/review";
import { dailySeries, previousSeries, rangeStats } from "../src/mistake-notebook/domain/analysis";
import { buildReviewQueue, filterQueueRows, itemsForRows, priorityQueueItems, queueCounts, queueIndex, reviewItemForQuestion, tagQueueItems } from "../src/mistake-notebook/domain/review-queue";
import {
  createReviewSession,
  restoreReviewSession,
  sessionSummary,
  toReviewSessionSnapshot,
  wrongRetryItems,
} from "../src/mistake-notebook/domain/review-session";
import {
  applyCorrect,
  applyManualMastered,
  applyWrong,
  applyArchived,
  restoreArchived,
  consolidationIntervalDays,
  consolidationLadder,
  createWrongCard,
  currentRoundStats,
  liveStatus,
  scanDueCards,
} from "../src/mistake-notebook/domain/scheduler";
import { displayAnswer, generateNotebookMarkdown, generatePaperMarkdown, generatePracticePackageMarkdown, questionHeading } from "../src/mistake-notebook/adapters/markdown";
import { DEFAULT_REVIEW_CONFIG } from "../src/mistake-notebook/settings";
import type { Attempt, Card, Knowledge, NotebookState, ParsedQuestion, Paper, Question, RoundLog } from "../src/mistake-notebook/types";
import { addDays, emptyState, hash16, joinPath, questionDisplayTitle, rebuildDailyLog, reconcileMissingPapers, safeFileName, stemKey, stripBom } from "../src/mistake-notebook/utils";
import { questionKey } from "../src/mistake-notebook/domain/question-identity";
import {
  analysisStats,
  notePreview,
  planKnowledgeChangeNotes,
  processedQids,
  receiptTopics,
  selectAnchor,
  selectComparison,
  selectPractice,
  topicNotePathOf,
} from "../src/mistake-notebook/domain/knowledge-learning";
import { parseKnowledgeNoteMeta, reconcileKnowledgeNotes, withKnowledgeNoteMeta, type ScannedKnowledgeNote } from "../src/mistake-notebook/domain/knowledge-notes";
import { reconcileNotebookState } from "../src/mistake-notebook/domain/reconciliation";
import {
  BACKUP_FORMAT_VERSION,
  createBackupEnvelope,
  isActionableBackupPlan,
  parseBackup,
  planBackupImport,
} from "../src/mistake-notebook/domain/backup";
import { matchesQuestionSearch, questionSearchFields } from "../src/mistake-notebook/domain/question-search";
import {
  applyDeletedPaperRestore,
  createDeletedPaperRecord,
  parseDeletionRegistry,
  planDeletedPaperRestore,
  serializeDeletionRegistryText,
} from "../src/mistake-notebook/domain/deletion-recovery";
import { topicPaperRows } from "../src/mistake-notebook/ui/topic-papers";
import { appendGuideToNote, buildTopicGuidePrompt } from "../src/mistake-notebook/domain/topic-guide";

let passed = 0;
function test(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

const today = "2026-12-24";

test("知识点分组按有效来源和卷内题号排列，跨卷只列一次，未关联题保留稳定题号", () => {
  const state = emptyState();
  state.papers = ["first", "second"].map(id => ({ id, title: "同名卷", path: "", nb_path: "", created_at: today }));
  const questions: Question[] = [1, 2, 3, 4, 5].map(number => ({
    qid: `id${number}`, question_no: number, title: "", type: "fill_blank", stem: `题${number}`, stem_key: String(number),
    options: [], answer: "", explain: "", tags: [],
  }));
  const link = (paper_id: string, qid: string, order: number) => ({ paper_id, qid, order, local_block_id: "" });
  state.paper_links = [link("gone", "id1", 7), link("first", "id1", 5), link("second", "id2", 1),
    link("second", "id1", 2), link("first", "id3", 2), link("gone", "id4", 8)];
  const rows = topicPaperRows(state, questions);
  assert.deepEqual(rows.map(row => [row.paper?.id, row.order, row.question.qid]), [
    ["first", 2, "id3"], ["first", 5, "id1"], ["second", 1, "id2"], [undefined, 4, "id4"], [undefined, 5, "id5"],
  ]);
  assert.deepEqual(topicPaperRows(state, questions.slice(1, 2)).map(row => row.question.qid), ["id2"]);
});

test("practiceSources 来源统计：重复与幽灵关联不计总数，删关联不改归属，删卷不可定位", () => {
  const state = emptyState();
  state.papers = ["jia", "yi"].map(id => ({ id, title: "同名卷", path: "", nb_path: "", created_at: today }));
  const make = (qid: string, no: number): Question => ({
    qid, question_no: no, title: "", type: "fill_blank", stem: `题${qid}`, stem_key: qid,
    options: [], answer: "", explain: "", tags: [],
  });
  state.questions = [...Array.from({ length: 20 }, (_, i) => make(`a${i + 1}`, i + 1)), make("b1", 21), make("b3", 22)];
  const link = (paper_id: string, qid: string, order: number) => ({ paper_id, qid, order, local_block_id: "" });
  state.paper_links = [
    ...Array.from({ length: 20 }, (_, i) => link("jia", `a${i + 1}`, i + 1)),
    link("jia", "a1", 1), link("jia", "ghost", 99),
    link("yi", "b1", 1), link("yi", "a7", 2), link("yi", "b3", 3),
  ];
  const pack = {
    id: "pack1", studentPath: "", answerPath: "", generatedAt: today,
    items: [
      { qid: "a7", paperId: "jia", order: 7, fingerprint: "f7" },
      { qid: "a15", paperId: "jia", order: 15, fingerprint: "f15" },
      { qid: "b3", paperId: "yi", order: 3, fingerprint: "f3" },
    ],
  };
  const summary = (rows: ReturnType<typeof practiceSources>) =>
    rows.map(row => [row.paperId, row.paper?.id, row.selected, row.total, row.missing]);
  assert.deepEqual(summary(practiceSources(state, pack)), [["jia", "jia", 2, 20, 0], ["yi", "yi", 1, 3, 0]]);

  state.paper_links = state.paper_links.filter(item => !(item.paper_id === "jia" && item.qid === "a7"));
  assert.deepEqual(summary(practiceSources(state, pack)), [["jia", "jia", 2, 19, 1], ["yi", "yi", 1, 3, 0]]);

  state.papers = state.papers.filter(paper => paper.id !== "yi");
  // 即使关联尚在，原卷登记已失效。
  const orphan = practiceSources(state, pack).find(row => row.paperId === "yi");
  assert.ok(orphan);
  assert.equal(orphan!.paper, undefined);
  assert.equal(orphan!.selected, 1);
  assert.equal(orphan!.missing, 1);
});

test("PracticeDraft 三方合并清空、撤销分组、重复重读冲突保留、提交后不可撤销", () => {
  const draft = new PracticeDraft(new Map<string, string>([["q1", "A"], ["q2", "B"]]), "q1");
  draft.edit("q1", "C");
  draft.edit("q1", "D", true);
  assert.equal(draft.dirty, 1);
  assert.equal(draft.canUndo, true);
  draft.undo();
  assert.equal(draft.values.get("q1"), "A");
  assert.equal(draft.canUndo, false);

  draft.edit("q2", "");
  assert.equal(draft.dirty, 1);
  draft.merge(new Map(draft.base), new Set());
  assert.equal(draft.values.get("q2"), "");
  draft.edit("q2", "X");
  const next = new Map<string, string>([["q2", "Y"], ["q3", "Z"]]);
  draft.merge(next, new Set(["q1"]));
  assert.equal(draft.values.has("q1"), false);
  assert.equal(draft.base.has("q1"), false);
  assert.equal(draft.values.get("q2"), "X");
  draft.merge(next, new Set(["q1"]));
  assert.equal(draft.conflicts.get("q2"), "Y");
  draft.merge(new Map<string, string>([["q2", "W"], ["q3", "Z"]]), new Set());
  assert.equal(draft.values.get("q2"), "X");
  assert.equal(draft.conflicts.get("q2"), "W");
  assert.equal(draft.canUndo, false);

  const fresh = new PracticeDraft(new Map<string, string>([["q1", "A"]]), "q1");
  fresh.edit("q1", "B");
  fresh.merge(new Map<string, string>([["q1", "B"]]), new Set(["q1"]));
  fresh.undo();
  assert.equal(fresh.values.has("q1"), false);
});

test("草稿清空与文件修改冲突时可保留空白、撤销并改选文件", () => {
  const draft = new PracticeDraft(new Map([["q1", "A"]]), "q1");
  draft.edit("q1", "");
  const file = new Map([["q1", "B"]]);
  draft.merge(file, new Set());
  assert.equal(draft.conflicts.get("q1"), "B");
  draft.edit("q1", "");
  draft.merge(file, new Set());
  assert.equal(draft.conflicts.size, 0);
  assert.equal(draft.values.get("q1"), "");
  assert.equal(draft.dirty, 1);
  draft.undo();
  assert.equal(draft.conflicts.get("q1"), "B");
  draft.edit("q1", "B");
  draft.merge(file, new Set());
  assert.equal(draft.values.get("q1"), "B");
  assert.equal(draft.conflicts.size, 0);
  assert.equal(draft.dirty, 0);
});

test("practiceChoice 单选非法输入和不唯一匹配", () => {
  const question = {
    qid: "c1", question_no: 1, title: "", type: "single_choice", stem: "", stem_key: "",
    options: ["A. 苹果", "B. 梨", "C. 苹果"], answer: "A", explain: "", tags: [],
  } as Question;
  assert.equal(practiceChoice(question, ""), "");
  assert.equal(practiceChoice(question, "D"), "");
  assert.equal(practiceChoice(question, "B. wrong"), "");
  assert.equal(practiceChoice(question, "Ｂ"), "B");
  assert.equal(practiceChoice(question, "苹果"), "");
  assert.equal(practiceChoice(question, "梨"), "B");
  assert.equal(practiceChoice(question, "b"), "B");

  const unique = { ...question, options: ["苹果", "梨", "香蕉"] };
  assert.equal(practiceChoice(unique, "苹果"), "A");
  const fill = { ...unique, type: "fill_blank" } as Question;
  assert.equal(practiceChoice(fill, "A"), "");
});

test("重练卷回车提交当前题，已交才切题，解析卷须全部可判题入账", () => {
  assert.equal(practiceEnterAction(false), "submit");
  assert.equal(practiceEnterAction(true), "next");
  assert.equal(practiceAnswerKeyReady([{ readOnly: false, attempt: undefined }, { readOnly: true, attempt: undefined }]), false);
  assert.equal(practiceAnswerKeyReady([{ readOnly: false, attempt: { id: "a" } }, { readOnly: true }]), true);
  assert.equal(practiceAnswerKeyReady([]), false);
  const rows = [
    { qid: "a", readOnly: false, problem: "", attempt: undefined },
    { qid: "b", readOnly: false, problem: "", attempt: undefined },
    { qid: "c", readOnly: false, problem: "", attempt: { id: "kept" } },
    { qid: "d", readOnly: true, problem: "", attempt: undefined },
  ];
  const fileValues = new Map([["a", " am "], ["b", "______"], ["c", "is"], ["d", "see"]]);
  assert.deepEqual(practiceFileAnswers(rows, fileValues, new Set(["b"])), [{ qid: "a", answer: "am" }]);
  assert.deepEqual(practiceFileAnswers(rows, new Map([["page-only", "local"]]), new Set()), []);
});

test("PIPE 解析与题型推断", () => {
  const parsed = parseBatchInput(
    [
      "He ___ in Beijing since 2020. | A. lives; B. lived; C. has lived; D. is living | C | b. | since | 语法/时态,错因/混淆",
      "She is looking forward ___ you. | | to | at | look forward to | 词汇/介词",
      "必要的 (adj.) | | necessary | necesary | ne-ces-sa-ry | 词汇/拼写",
    ].join("\n"),
  );
  assert.equal(parsed.format, "PIPE");
  assert.equal(parsed.error, null);
  assert.deepEqual(parsed.items.map((item) => item.type), ["single_choice", "fill_blank", "spelling"]);
  assert.deepEqual(parsed.items[0].tags, ["语法/时态", "错因/混淆"]);
});

test("Markdown 原卷解析与模板结构", () => {
  const parsed = parseBatchInput([
    "> [!info] 题卷分离",
    "",
    "## Q1 现在完成时",
    "",
    "He ___ in Beijing since 2020.",
    "",
    "- A. lives",
    "- B. lived",
    "- C. has lived",
    "",
    "#英语/语法/现在完成时 #错因/时态混淆",
    "",
    "> [!answer]- 答案与解析",
    "> **答案：** C",
    "> **解析：** since 加过去时间点。",
    "",
    "## Q2 拼写 environment",
    "",
    "环境 (n.)",
    "",
    "#英语/词汇/拼写",
    "",
    "> **答案：** environment",
  ].join("\n"));
  assert.equal(parsed.format, "MARKDOWN");
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(parsed.items[0].options, ["A. lives", "B. lived", "C. has lived"]);
  assert.equal(parsed.items[0].answer, "C");
  assert.deepEqual(parsed.items[0].tags, ["英语/语法/现在完成时", "错因/时态混淆"]);
  assert.equal(parsed.items[1].type, "spelling");
});

test("JSON 解析、去重与错误提示", () => {
  const parsed = parseBatchInput(
    JSON.stringify([
      { stem: "The bridge ___ in 1998.", options: ["A. built", "B. was built"], answer: "B", student_answer: "A", tags: ["语法/被动"] },
      { stem: "The bridge ___ in 1998.", options: ["A. built", "B. was built"], answer: "B" },
      { stem: "", answer: "x" },
    ]),
  );
  assert.equal(parsed.format, "JSON");
  assert.equal(parsed.items.length, 2);
  assert.equal(stemKey(parsed.items[0].stem), stemKey(parsed.items[1].stem));
  assert.notEqual(hash16("A."), hash16("a"), "文件变动检查要保留大小写和标点差异");
  assert.ok(parsed.warnings.length >= 1);
  const broken = parseBatchInput("[not json");
  assert.ok(broken.error);
});

test("规范化判分：单选、多答案填空、拼写", () => {
  const choice: Question = {
    qid: "q1",
    question_no: 1,
    title: "t",
    type: "single_choice",
    stem: "stem",
    stem_key: "k1",
    options: ["A. one", "B. two"],
    answer: "B",
    explain: "",
    tags: [],
  };
  for (const candidate of ["B", "b", "B.", "（B）", " b. "]) assert.equal(gradeAnswer(choice, candidate).ok, true);
  assert.equal(gradeAnswer(choice, "A").ok, false);
  assert.equal(gradeAnswer(choice, "B. two").ok, true);
  assert.equal(gradeAnswer(choice, "banana").ok, false, "未匹配的单词不能按首字母判对");
  const fill: Question = { ...choice, qid: "q2", type: "fill_blank", options: [], answer: "to|towards" };
  assert.equal(gradeAnswer(fill, "towards").ok, true);
  assert.equal(gradeAnswer(fill, " TO ").ok, true);
  assert.equal(gradeAnswer(fill, "").skipped, true);
  const spelling: Question = { ...choice, qid: "q3", type: "spelling", options: [], answer: "environment" };
  assert.equal(gradeAnswer(spelling, "Environment").ok, true);
});

test("答错入库、答对消除、到期重现、最终掌握", () => {
  const wrong = createWrongCard("q1", "B", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:00:00.000Z");
  assert.equal(wrong.card.in_notebook, true);
  assert.equal(wrong.card.status, "due");
  assert.equal(wrong.card.schedule.lapses, 1);
  assert.equal(wrong.card.schedule.due_date, addDays(today, 2));
  assert.equal(liveStatus(wrong.card, today), "due");

  const cleared = applyCorrect(wrong.card, "C", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:05:00.000Z");
  assert.equal(wrong.card.in_notebook, false);
  assert.equal(wrong.card.status, "scheduled");
  assert.equal(wrong.card.schedule.phase, "right_consolidate");
  assert.equal(wrong.card.schedule.remaining_appearances, 1);
  assert.equal(wrong.card.schedule.due_date, addDays(today, 5));
  assert.equal(cleared.dueAfter, addDays(today, 5));

  assert.equal(scanDueCards([wrong.card], today).length, 0);
  assert.equal(scanDueCards([wrong.card], addDays(today, 5)).length, 1);
  assert.equal(wrong.card.status, "due");
  assert.equal(wrong.card.in_notebook, true);

  applyCorrect(wrong.card, "C", DEFAULT_REVIEW_CONFIG, addDays(today, 5), "2026-12-29T10:05:00.000Z");
  assert.equal(wrong.card.status, "mastered");
  assert.equal(wrong.card.schedule.remaining_appearances, 0);
  assert.ok(wrong.card.mastered_at);
});

test("重做答错累加 lapses 并标记顽固", () => {
  const c = createWrongCard("q1", "B", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:00:00.000Z");
  applyCorrect(c.card, "C", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:01:00.000Z");
  applyWrong(c.card, "A", DEFAULT_REVIEW_CONFIG, addDays(today, 5), "2026-12-29T10:00:00.000Z");
  applyWrong(c.card, "A", DEFAULT_REVIEW_CONFIG, addDays(today, 6), "2026-12-30T10:00:00.000Z");
  assert.equal(c.card.schedule.lapses, 3);
  assert.equal(c.card.is_leech, true);
  assert.equal(c.card.schedule.streak, 0);
  assert.equal(c.card.schedule.phase, "wrong_review");
  assert.equal(c.card.status, "due");
});

test("答对不巩固时直接掌握", () => {
  const c = createWrongCard("q1", "B", { ...DEFAULT_REVIEW_CONFIG, right_repeat_count: 0 }, today);
  applyCorrect(c.card, "C", { ...DEFAULT_REVIEW_CONFIG, right_repeat_count: 0 }, today);
  assert.equal(c.card.status, "mastered");
  assert.equal(c.card.in_notebook, false);
});

test("轮次统计与普通完成记录解耦", () => {
  const state = emptyState();
  const attempts: Attempt[] = [
    {
      attempt_id: "a1", qid: "q1", timestamp: "2026-12-24T10:00:00.000Z", scene: "notebook_review", judge_mode: "auto",
      paper_id: "p", source_ref: "p#^q1", student_answer: "C", is_correct: true, action_taken: "", due_after: "2026-12-29", tags: [],
    },
    {
      attempt_id: "a2", qid: "q1", timestamp: "2026-12-24T10:01:00.000Z", scene: "notebook_review", judge_mode: "manual_mark",
      paper_id: "p", source_ref: "p#^q1", student_answer: "[独立勾错]", is_correct: false, action_taken: "", due_after: "2026-12-26", tags: [],
    },
  ];
  const rounds: RoundLog[] = [{ round_id: "r1", timestamp: "2026-12-24T10:02:00.000Z", answered: 2, correct: 1, wrong: 1 }];
  assert.deepEqual(currentRoundStats(attempts, []), { answered: 2, correct: 1, wrong: 1 });
  assert.deepEqual(currentRoundStats(attempts, rounds), { answered: 0, correct: 0, wrong: 0 });
  const card = state.cards[0];
  assert.equal(card, undefined);
});

test("指标、错误分布与 Markdown 双向链接", () => {
  const q: Question = {
    qid: "q-1", question_no: 1, title: "现在完成时", type: "single_choice", stem: "He ___ since 2020.", stem_key: stemKey("He ___ since 2020."),
    options: ["A. lives", "B. has lived"], answer: "B", explain: "现在完成时", tags: ["语法/时态"],
  };
  const paper = { id: "p1", title: "周测", path: "04-项目/英语/试卷/周测.md", nb_path: "04-项目/英语/试卷/周测-错题本.md", created_at: "2026-12-20" };
  const c = createWrongCard(q.qid, "A", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:00:00.000Z");
  const state: NotebookState = {
    ...emptyState(),
    papers: [paper],
    questions: [q],
    paper_links: [{ paper_id: paper.id, qid: q.qid, order: 1, local_block_id: "q01-0001" }],
    cards: [c.card],
    attempts: [
      {
        attempt_id: "a", qid: q.qid, timestamp: "2026-12-24T10:00:00.000Z", scene: "first_attempt", judge_mode: "auto",
        paper_id: paper.id, source_ref: "ref", student_answer: "A", is_correct: false, action_taken: "novel", due_after: addDays(today, 2), tags: ["语法/时态"],
      },
    ],
    daily_log: { [today]: { attempts: 1, correct: 0, wrong: 1 } },
  };
  assert.equal(reviewMetrics(state).accuracy, 0);
  assert.equal(errorDistribution(state)[0].tag, "语法/时态");
  const paperMd = generatePaperMarkdown(state, paper);
  const notebookMd = generateNotebookMarkdown(state, paper);
  assert.equal(questionHeading(1, q), "Q1 现在完成时");
  assert.ok(paperMd.includes("## Q1 现在完成时"));
  assert.ok(paperMd.includes("[[04-项目/英语/试卷/周测-错题本#^nb-q01-0001|查看 Q1]]"));
  assert.ok(paperMd.includes("> [!answer]- 答案与解析"));
  assert.ok(paperMd.includes("#语法/时态"));
  assert.ok(notebookMd.includes("- [ ] [[04-项目/英语/试卷/周测#^q01-0001|Q1 现在完成时]]"));
  assert.ok(notebookMd.includes("^nb-q01-0001"));
  assert.ok(notebookMd.includes("上次作答：A"));
  assert.ok(notebookMd.includes("待重做"));
  assert.ok(notebookMd.includes("> [!answer]-"));
  assert.ok(!notebookMd.includes("🔁"));
  assert.ok(paperMd.includes("mistake-notebook-question"));
  assert.ok(notebookMd.includes("mistake-notebook-review"));
  const structuredPaperTemplate = [
    "---",
    "paper_id: {{paper_id}}",
    "title: {{title}}",
    "question_count: {{total_count}}",
    "wrong_count: {{wrong_count}}",
    "source_hash: {{source_hash}}",
    "updated_at: {{updated_at}}",
    "---",
    "# {{title}}",
    "{{questions}}",
  ].join("\n");
  const structuredNotebookTemplate = [
    "---",
    "paper_id: {{paper_id}}",
    "active_count: {{active_count}}",
    "cleared_count: {{cleared_count}}",
    "mastered_count: {{mastered_count}}",
    "leech_count: {{leech_count}}",
    "---",
    "## 待重做（{{active_count}}）",
    "{{active_entries}}",
    "## 已掌握（{{mastered_count}}）",
    "{{mastered_entries}}",
  ].join("\n");
  const structuredPaper = { ...paper, markdown_contract: "structured" as const };
  const manualPaper = { ...paper, markdown_contract: "heading" as const };
  const structuredPaperMd = generatePaperMarkdown(state, structuredPaper, structuredPaperTemplate);
  const structuredNotebookMd = generateNotebookMarkdown(state, structuredPaper, structuredNotebookTemplate);
  const manualNotebookMd = generateNotebookMarkdown(state, manualPaper, structuredNotebookTemplate);
  const fixedAt = "2026-12-24T10:00:00.000Z";
  const timestampedNotebookTemplate = structuredNotebookTemplate.replace(
    "leech_count: {{leech_count}}",
    "leech_count: {{leech_count}}\nupdated_at: {{updated_at}}",
  );
  assert.equal(
    generatePaperMarkdown(state, structuredPaper, structuredPaperTemplate, fixedAt),
    generatePaperMarkdown(state, structuredPaper, structuredPaperTemplate, fixedAt),
    "原卷快照必须由调用方控制生成时间",
  );
  assert.equal(
    generateNotebookMarkdown(state, structuredPaper, structuredNotebookTemplate, fixedAt),
    generateNotebookMarkdown(state, structuredPaper, structuredNotebookTemplate, fixedAt),
    "随卷错题本快照必须由调用方控制生成时间",
  );
  assert.ok(generatePaperMarkdown(state, structuredPaper, structuredPaperTemplate, fixedAt).includes(fixedAt));
  assert.ok(generateNotebookMarkdown(state, structuredPaper, timestampedNotebookTemplate, fixedAt).includes(fixedAt));
  assert.ok(structuredPaperMd.includes("paper_id: p1"));
  assert.ok(structuredPaperMd.includes("question_count: 1"));
  assert.ok(structuredPaperMd.includes("mistake-notebook-question"));
  assert.ok(structuredPaperMd.includes("qid: q-1"));
  assert.ok(structuredPaperMd.includes("^q01-0001"));
  assert.equal(parseBatchInput(structuredPaperMd).items.length, 1);
  assert.ok(structuredNotebookMd.includes("paper_id: p1"));
  assert.ok(structuredNotebookMd.includes("active_count: 1"));
  assert.ok(structuredNotebookMd.includes("mistake-notebook-review"));
  assert.ok(structuredNotebookMd.includes("^nb-q01-0001"));
  assert.ok(structuredNotebookMd.includes("[[04-项目/英语/试卷/周测#^q01-0001|Q1 现在完成时]]"));
  assert.ok(manualNotebookMd.includes("[[04-项目/英语/试卷/周测#Q1 现在完成时|Q1 现在完成时]]"));
  assert.doesNotMatch(structuredPaperMd, /\{\{(?:paper_id|title|total_count|wrong_count|source_hash|updated_at|questions)\}\}/);
  assert.doesNotMatch(structuredNotebookMd, /\{\{(?:paper_id|active_count|cleared_count|mastered_count|leech_count|active_entries|mastered_entries)\}\}/);
  // 自定义模板：{{...}} 占位符被填充，未知占位符与 Templater 标签保持原样。
  const customMd = generatePaperMarkdown(state, paper, "# {{title}}\n\n{{questions}}\n\n<% tp.file.title %> {{unknown}}");
  assert.ok(customMd.includes("# 周测"));
  assert.ok(customMd.includes("## Q1 现在完成时"));
  assert.ok(customMd.includes("<% tp.file.title %> {{unknown}}"));
  // 答对消除后，原卷的链接仍要能落到错题本的标题锚点上。
  applyCorrect(c.card, "B", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:05:00.000Z");
  const clearedMd = generateNotebookMarkdown(state, paper);
  assert.ok(clearedMd.includes("## 巩固中（"));
  assert.ok(clearedMd.includes("多次答错"));
  assert.ok(clearedMd.includes("- [ ] [[04-项目/英语/试卷/周测#^q01-0001|Q1 现在完成时]]"));
});

test("重练包分离学生卷和答案解析，保留题库身份与原卷来源", () => {
  const q: Question = {
    qid: "q-1", question_no: 1, title: "现在完成时", type: "single_choice", stem: "He ___ since 2020.", stem_key: stemKey("He ___ since 2020."),
    options: ["A. lives", "B. has lived"], answer: "B", explain: "since 加过去时间点。", tags: ["语法/时态"],
  };
  const paper = { id: "p1", title: "周测", path: "04-项目/英语/试卷/周测.md", nb_path: "04-项目/英语/试卷/周测-错题本.md", created_at: today, markdown_contract: "structured" as const };
  const link = { paper_id: paper.id, qid: q.qid, order: 1, local_block_id: "q01-0001" };
  const input = {
    title: '薄弱"知识点"重练',
    scope_label: "周测 语法/时态",
    generated_at: `${today}T10:00:00.000Z`,
    entries: [{ question: q, paper, link: { ...link, order: 7 } },
      { question: { ...q, qid: "q-2", title: "第二题" }, paper: { ...paper, id: "p2", path: "卷二.md", title: "卷二", markdown_contract: "heading" as const }, link: { ...link, paper_id: "p2", order: 7, qid: "q-2" } }],
    student_path: "04-项目/英语/试卷/重练包/薄弱知识点重练.md",
    practice_id: "practice-abc123",
  };
  const pack = generatePracticePackageMarkdown(input);
  const legacy = generatePracticePackageMarkdown(input, true);
  assert.ok(pack.student.includes("schema: \"mistake-notebook-practice-v2\""));
  assert.ok(legacy.student.includes("schema: \"mistake-notebook-practice-v1\""));
  assert.ok(!legacy.student.includes("practice_id"));
  assert.ok(pack.student.includes("kind: \"student_paper\""));
  assert.ok(pack.student.includes("### P01 现在完成时"));
  assert.ok(pack.student.includes("题库ID：`q-1`"));
  for (const text of [pack.student, pack.answers]) {
    assert.deepEqual(text.match(/^### P\d+/gm), ["### P01", "### P02"]);
    assert.ok(text.includes('title: "薄弱\\"知识点\\"重练"'));
    assert.ok(text.includes("tags: []"));
    assert.ok(text.includes("practice_id: \"practice-abc123\""));
  }
  const body = (text: string) => text.slice(text.indexOf("### P01"));
  assert.equal(body(legacy.student), body(pack.student));
  assert.ok(pack.student.includes("来源：周测 Q7"));
  assert.ok(!pack.student.includes("[["));
  assert.ok(pack.answers.includes("[[#^mn-source-P01|周测 Q7]]"));
  assert.ok(pack.answers.includes("[[#^mn-source-P02|卷二 Q7]]"));
  assert.ok(!pack.answers.includes("[[04-项目/英语/试卷/周测"));
  assert.ok(!pack.answers.includes("[[卷二#"));
  assert.ok(legacy.answers.includes("[[04-项目/英语/试卷/周测#^q01-0001|周测 Q7]]"));
  assert.ok(legacy.answers.includes("[[卷二#Q7 第二题|卷二 Q7]]"));
  assert.ok(pack.student.includes("- B. has lived"));
  assert.ok(pack.student.includes("**作答：** ______"));
  assert.ok(!pack.student.includes("**答案：** B"));
  assert.ok(!pack.student.includes("**解析：** since"));
  assert.ok(pack.answers.includes("kind: \"answer_key\""));
  assert.ok(pack.answers.includes("**答案：** B"));
  assert.ok(pack.answers.includes("**解析：** since 加过去时间点。"));
  assert.ok(pack.answers.includes("[[#^mn-student|重练卷]]"));
  assert.ok(!pack.answers.includes("[[04-项目/英语/试卷/重练包"));
  assert.ok(legacy.answers.includes("|学生卷]]"));
});

test("答对巩固按艾宾浩斯阶梯拉长间隔，巩固次数用完转掌握", () => {
  const config = { ...DEFAULT_REVIEW_CONFIG, right_repeat_count: 2 };
  const c = createWrongCard("q1", "B", config, today, "2026-12-24T10:00:00.000Z");
  applyCorrect(c.card, "C", config, today, "2026-12-24T10:05:00.000Z");
  assert.equal(c.card.schedule.phase, "right_consolidate");
  assert.equal(c.card.schedule.remaining_appearances, 2);
  // 第一次巩固用基准间隔。
  assert.equal(c.card.schedule.due_date, addDays(today, 5));

  assert.equal(scanDueCards([c.card], addDays(today, 4)).length, 0);
  assert.equal(scanDueCards([c.card], addDays(today, 5)).length, 1);
  applyCorrect(c.card, "C", config, addDays(today, 5), "2026-12-29T10:05:00.000Z");
  assert.equal(c.card.status, "scheduled");
  assert.equal(c.card.schedule.remaining_appearances, 1);
  // 第二次巩固间隔翻倍：5 天变成 10 天。
  assert.equal(c.card.schedule.interval_days, 10);
  assert.equal(c.card.schedule.due_date, addDays(today, 15));

  assert.equal(scanDueCards([c.card], addDays(today, 14)).length, 0);
  assert.equal(scanDueCards([c.card], addDays(today, 15)).length, 1);
  applyCorrect(c.card, "C", config, addDays(today, 15), "2027-01-08T10:05:00.000Z");
  assert.equal(c.card.status, "mastered");
  assert.equal(c.card.schedule.remaining_appearances, 0);
  assert.equal(c.card.in_notebook, false);
});

test("巩固间隔按次数翻倍并有上限", () => {
  const config = { ...DEFAULT_REVIEW_CONFIG };
  assert.deepEqual(consolidationLadder(config, 4), [5, 10, 20, 40]);
  assert.equal(consolidationIntervalDays({ ...config, right_delay_days: 30 }, 4), 60);
  assert.equal(consolidationIntervalDays({ ...config, right_delay_days: 0 }, 2), 0);
});

test("逾期未扫的卡片补扫回待做，归档卡片不再重现", () => {
  const c = createWrongCard("q1", "A", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:00:00.000Z");
  applyCorrect(c.card, "B", DEFAULT_REVIEW_CONFIG, today, "2026-12-24T10:05:00.000Z");
  assert.equal(liveStatus(c.card, today), "scheduled");
  // 到期当天即使还没扫描，也应显示为待做，而不是等到下一次刷新才提醒。
  assert.equal(liveStatus(c.card, addDays(today, 5)), "due");
  assert.equal(scanDueCards([c.card], addDays(today, 4)).length, 0);
  assert.equal(scanDueCards([c.card], addDays(today, 9)).length, 1);
  assert.equal(c.card.in_notebook, true);
  assert.equal(c.card.status, "due");

  c.card.status = "archived";
  assert.equal(liveStatus(c.card, addDays(today, 30)), "archived");
  assert.equal(scanDueCards([c.card], addDays(today, 30)).length, 0);
});

test("复习卡归档保留计划，恢复按到期日现算回原集合", () => {
  const config = { ...DEFAULT_REVIEW_CONFIG, right_repeat_count: 2 };
  const card = createWrongCard("q1", "A", config, today).card;
  applyCorrect(card, "B", config, today);
  const schedule = structuredClone(card.schedule);

  applyArchived(card, "2026-12-24T10:00:00.000Z");
  assert.equal(card.status, "archived");
  assert.equal(card.in_notebook, false);
  assert.equal(card.archived_at, "2026-12-24T10:00:00.000Z");
  assert.deepEqual(card.schedule, schedule);

  restoreArchived(card, addDays(today, 4));
  assert.equal(card.status, "scheduled");
  assert.equal(card.in_notebook, false);

  applyArchived(card);
  restoreArchived(card, addDays(today, 5));
  assert.equal(card.status, "due");
  assert.equal(card.in_notebook, true);

  applyArchived(card);
  card.schedule.remaining_appearances = 0;
  restoreArchived(card, addDays(today, 30));
  assert.equal(card.status, "mastered");
  assert.equal(card.in_notebook, false);
});

test("首次答错按策略生成 x 天出现 x 次", () => {
  const config = { ...DEFAULT_REVIEW_CONFIG, wrong_delay_days: 1, wrong_repeat_count: 3 };
  const c = createWrongCard("q1", "A", config, today, "2026-12-24T10:00:00.000Z");
  assert.equal(c.card.schedule.due_date, addDays(today, 1));
  assert.equal(c.card.schedule.interval_days, 1);
  assert.equal(c.card.schedule.remaining_appearances, 3);
  assert.equal(c.card.schedule.total_planned_appearances, 3);
  assert.equal(c.card.schedule.phase, "wrong_review");
  assert.equal(c.card.schedule.lapses, 1);

  const transition = applyWrong(c.card, "B", config, addDays(today, 1), "2026-12-25T10:00:00.000Z");
  assert.equal(c.card.schedule.lapses, 2);
  assert.equal(c.card.schedule.remaining_appearances, 3);
  assert.equal(c.card.schedule.due_date, addDays(today, 2));
  assert.equal(c.card.last_student_answer, "B");
  assert.ok(transition.actionTaken.includes("1 天后进入 3 次重做周期"));
});

test("PIPE 容错：注释忽略、短行跳过、缺标答保留并提示", () => {
  const parsed = parseBatchInput(
    ["# 这是说明行", "只有两列 | A. x", "He ___ in Beijing. | A. lives; B. lived | |  | 缺标答仍保留 | 语法/时态"].join("\n"),
  );
  assert.equal(parsed.format, "PIPE");
  assert.equal(parsed.error, null);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].answer, "");
  assert.equal(parsed.items[0].type, "single_choice");
  assert.equal(parsed.warnings.length, 2);
  const blank = parseBatchInput("   \n  ");
  assert.deepEqual(blank, { items: [], format: "empty", error: null, warnings: [] });
});

function attemptOf(qid: string, timestamp: string, correct: boolean, tags: string[] = []): Attempt {
  return {
    attempt_id: `${qid}-${timestamp}`,
    qid,
    timestamp,
    scene: "first_attempt",
    judge_mode: "manual_mark",
    paper_id: "p1",
    source_ref: "q1",
    student_answer: correct ? "C" : "B",
    is_correct: correct,
    action_taken: "",
    due_after: null,
    tags,
  };
}

test("导入 JSON 格式错误时提示如何修正", () => {
  assert.match(parseBatchInput('[{"stem": "unfinished"').error, /JSON 格式有误.*括号/);
});

test("手动判分历史显示可读文字", () => {
  assert.equal(displayAnswer("[独立勾对]"), "手动标记答对");
  assert.equal(displayAnswer("[独立勾错]"), "手动标记答错");
  assert.equal(displayAnswer("B"), "B");
});

test("相邻区间对比次数和正确率百分点，无作答时跳过正确率对比", () => {
  const state = emptyState();
  state.attempts = [
    attemptOf("q1", addDays(today, -7), false),
    attemptOf("q2", addDays(today, -7), false),
    attemptOf("q1", today, true),
    attemptOf("q2", today, false),
    attemptOf("q3", today, true),
  ];
  const current = dailySeries(state, today, 7);
  const previous = previousSeries(state, today, 7);
  const stats = rangeStats(current, previous);
  assert.equal(stats.totalDelta, 1);
  assert.equal(stats.wrongDelta, -1);
  assert.equal(stats.accuracyDelta, 67);
  assert.equal(rangeStats(current, []).accuracyDelta, null);
  assert.equal(rangeStats([], previous).accuracyDelta, null);
});

test("学习分析按真实日期聚合：空白日也算，概览与明细同口径", () => {
  const state = emptyState();
  state.attempts = [
    attemptOf("q1", "2026-12-22T09:00:00.000Z", false),
    attemptOf("q1", "2026-12-23T09:00:00.000Z", true),
    attemptOf("q2", "2026-12-24T09:00:00.000Z", false),
  ];
  const series = dailySeries(state, today, 7);
  assert.equal(series.length, 7);
  assert.equal(series[series.length - 1].date, today);
  assert.equal(series.filter((point) => point.attempts === 0).length, 4, "没作答的日期必须保留为空白点");

  const stats = rangeStats(series, previousSeries(state, today, 7));
  assert.equal(stats.total, 3);
  assert.equal(stats.dailyAverage, 0.4, "均值按全部 7 天计算，包括未作答的日期");
  assert.equal(rangeStats([], []).dailyAverage, 0);
  assert.equal(stats.correct, 1);
  assert.equal(stats.wrong, 2);
  assert.equal(stats.accuracy, 33);
  assert.equal(stats.activeDays, 3);
  assert.equal(stats.streak, 3);
  assert.equal(stats.best?.date, "2026-12-22", "峰值日取当天作答量最大的一天，并列时取最早");
  assert.equal(stats.prevTotal, 0, "上一等长区间没有记录时应明确为 0");
  assert.equal(stats.totalDelta, 3, "区间对比只保留绝对题数差值");
});

test("原卷源文件缺失时同步清理卷子、关联与孤立题目卡片", () => {
  const state = emptyState();
  state.papers = [
    { id: "p1", title: "卷一", path: "papers/a.md", nb_path: "papers/a-错题本.md", created_at: today },
    { id: "p2", title: "卷二", path: "papers/b.md", nb_path: "papers/b-错题本.md", created_at: today },
  ];
  state.questions = [
    { qid: "q1", question_no: 1, title: "only p1", type: "fill_blank", stem: "s1", stem_key: "k1", options: [], answer: "a", explain: "", tags: [] },
    { qid: "q2", question_no: 2, title: "shared", type: "fill_blank", stem: "s2", stem_key: "k2", options: [], answer: "b", explain: "", tags: [] },
  ];
  state.paper_links = [
    { paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" },
    { paper_id: "p1", qid: "q2", order: 2, local_block_id: "b2" },
    { paper_id: "p2", qid: "q2", order: 1, local_block_id: "b3" },
  ];
  state.cards = [
    { qid: "q1", status: "due", in_notebook: true, is_leech: false, last_student_answer: "", schedule: { phase: "wrong_review", due_date: today, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 0, lapses: 0, last_attempt_at: null, last_result: null }, cleared_at: null, mastered_at: null, archived_at: null },
    { qid: "q2", status: "due", in_notebook: true, is_leech: false, last_student_answer: "", schedule: { phase: "wrong_review", due_date: today, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 0, lapses: 0, last_attempt_at: null, last_result: null }, cleared_at: null, mastered_at: null, archived_at: null },
  ];
  const result = reconcileMissingPapers(state, (_paperId, path) => path !== "papers/a.md");
  assert.deepEqual(result.removedPaperIds, ["p1"]);
  assert.deepEqual(result.removedQids, ["q1"], "仍被卷二引用的 q2 必须保留");
  assert.deepEqual(state.papers.map((paper) => paper.id), ["p2"]);
  assert.deepEqual(state.questions.map((question) => question.qid), ["q2"]);
  assert.deepEqual(state.cards.map((card) => card.qid), ["q2"]);
  assert.deepEqual(state.paper_links.map((link) => link.paper_id), ["p2"]);
});

test("列表题干图片替换为别名或图片占位", () => {
  assert.equal(questionDisplayTitle("![[img.png]]下列说法正确的是"), `图片 下列说法正确的是`);
  assert.equal(questionDisplayTitle("题干 ![[pic.png|示意图]] 继续"), "题干 示意图 继续");
  assert.equal(questionDisplayTitle("普通题干描述。"), "普通题干描述。");
  assert.equal(questionDisplayTitle("前文 ![123](a.png) 后文"), `前文 图片 后文`);
  assert.equal(questionDisplayTitle("题干 ![[shot.png|200x100]] 后续"), "题干 图片 后续");
});

test("主观题判分跳过、显式填空退出与单选主观冲突拒绝", () => {
  const subjective = prepareQuestion({
    stem: "简述并联电阻的计算方法。",
    answer: "先算并联电阻，再算串联电阻。",
    options: [],
    explain: "",
    tags: ["物理"],
    type: "subjective",
  });
  assert.equal(subjective.type, "subjective");
  assert.equal(gradeAnswer(subjective, "先算并联电阻").skipped, true);

  const fill = prepareQuestion({
    stem: "请完成推导：并联总电阻的倒数等于各支路电阻倒数之和，即 1/R = ______（写出完整公式并说明）。",
    answer: "1/R1 + 1/R2",
    options: [],
    explain: "",
    tags: ["物理"],
    type: "fill_blank",
  });
  assert.equal(fill.type, "fill_blank");

  const conflicted = prepareQuestion({
    stem: "1 + 1 = ?",
    answer: "A",
    options: ["A. 2", "B. 3"],
    explain: "",
    tags: ["数学"],
    type: "subjective",
  });
  assert.equal(conflicted.type, "single_choice");
});

test("每日统计重建保留全部作答", () => {
  const state = emptyState();
  state.questions = [
    { qid: "q1", question_no: 1, title: "t", type: "fill_blank", stem: "s1", stem_key: "k1", options: [], answer: "a", explain: "", tags: ["语法"] },
  ];
  state.attempts = [
    attemptOf("q1", "2026-12-23T09:00:00.000Z", true),
    attemptOf("q9", "2026-12-23T10:00:00.000Z", false),
    attemptOf("q9", "2026-12-24T10:00:00.000Z", false),
  ];
  state.daily_log = { "2026-01-01": { attempts: 9, correct: 9, wrong: 0 } };
  state.knowledge = { paths: [], causes: { "q9-2026-12-23T10:00:00.000Z": ["时态混淆"], "q1-2026-12-23T09:00:00.000Z": ["拼写"] } };
  assert.deepEqual(rebuildDailyLog(state.attempts), {
    "2026-12-23": { attempts: 2, correct: 1, wrong: 1 },
    "2026-12-24": { attempts: 1, correct: 0, wrong: 1 },
  });
  assert.equal(state.attempts.length, 3);
  assert.equal(Object.keys(state.knowledge.causes).length, 2);
});

test("只读对账现算真身与派生差额", () => {
  const state = emptyState();
  state.questions = [
    { qid: "q1", question_no: 1, title: "t", type: "fill_blank", stem: "s1", stem_key: "k1", options: [], answer: "a", explain: "", tags: ["语法"] },
  ];
  state.papers = [{ id: "p1", title: "卷", path: "p.md", nb_path: "n.md", created_at: today }];
  state.paper_links = [{ paper_id: "p1", qid: "q1", order: 1, local_block_id: "b" }];
  state.attempts = [attemptOf("q1", "2026-12-24T09:00:00.000Z", false)];
  state.cards = [{
    qid: "q1", status: "due", in_notebook: true, is_leech: false, last_student_answer: "B",
    schedule: { phase: "wrong_review", due_date: today, interval_days: 2, remaining_appearances: 2, total_planned_appearances: 2, streak: 0, lapses: 1, last_attempt_at: null, last_result: false },
    cleared_at: null, mastered_at: null, archived_at: null,
  }];
  state.daily_log = rebuildDailyLog(state.attempts);
  const noteReconciliation = {
    knowledge: state.knowledge, linked: [], missing: [], unclaimed: [], orphans: [], conflicts: [], drift: [],
  };
  const input = {
    state,
    config: DEFAULT_REVIEW_CONFIG,
    practicePackages: [],
    paperFiles: [{ id: "p1", path: "p.md", exists: true }],
    notebookFiles: [{ id: "p1", path: "n.md", exists: true }],
    scannedNotes: [] as ScannedKnowledgeNote[],
    noteReconciliation,
    pendingSave: false,
    generatedAt: "2026-12-24T10:00:00.000Z",
  };
  const healthy = reconcileNotebookState(input);
  assert.equal(healthy.healthy, true);
  assert.deepEqual(healthy.issues, []);

  const strayAttempt = { ...state.attempts[0], paper_id: "gone" };
  const strayInput = { ...input, state: { ...state, attempts: [strayAttempt] } };
  const undone = {
    import_id: "i1", paper_id: "gone", attempt_ids: [strayAttempt.attempt_id], undone_at: input.generatedAt,
  };
  const withHistory = reconcileNotebookState({ ...strayInput, undoneImports: [undone] });
  assert.equal(withHistory.counts.find(item => item.key === "history_attempts")?.value, 1);

  for (const undoneImports of [[], [{ ...undone, paper_id: "p1" }]]) {
    const orphaned = reconcileNotebookState({ ...strayInput, undoneImports });
    assert.equal(orphaned.issues.find(issue => issue.key === "orphan_attempts")?.count, 1);
  }

  const mismatched = reconcileNotebookState({
    ...input,
    state: {
      ...state,
      attempts: [...state.attempts, attemptOf("gone", "2026-12-24T10:01:00.000Z", false)],
      daily_log: {},
    },
    paperFiles: [{ id: "p1", path: "p.md", exists: false }],
    pendingSave: true,
  });
  assert.equal(mismatched.healthy, false);
  assert.equal(mismatched.pendingSave, true);
  assert.ok(mismatched.issues.find(item => item.key === "orphan_attempts")?.count === 1);
  assert.ok(mismatched.issues.find(item => item.key === "missing_papers")?.count === 1);
  assert.ok(mismatched.issues.find(item => item.key === "daily_log_mismatches"));
});

test("作答按标签快照统计：题目删除后薄弱知识点与错因仍保留，题目在时跟随最新标签", () => {
  const state = emptyState();
  state.attempts = [
    { ...attemptOf("q1", "2026-12-23T09:00:00.000Z", false, ["英语/语法/时态"]), attempt_id: "a1" },
    { ...attemptOf("q1", "2026-12-24T09:00:00.000Z", true, ["英语/语法/时态"]), attempt_id: "a2" },
  ];
  const stats = tagStats(state, "2026-12-20", "2026-12-24");
  assert.deepEqual(stats.find(item => item.tag === "英语/语法/时态"), { tag: "英语/语法/时态", attempts: 2, wrong: 1, questions: 1, rate: 50 });
  assert.deepEqual(stats.map(item => item.tag), ["英语", "英语/语法", "英语/语法/时态"], "父节点含下级：每次作答同时计入各级父节点，题目去重，并列时按名称排序");
  assert.deepEqual(errorDistribution(state), [{ tag: "英语/语法/时态", count: 1 }]);
  state.questions = [
    { qid: "q1", question_no: 1, title: "t", type: "fill_blank", stem: "s1", stem_key: "k1", options: [], answer: "a", explain: "", tags: ["英语/语法/新标签"] },
  ];
  const renamed = tagStats(state, "2026-12-20", "2026-12-24");
  assert.deepEqual(renamed.map(item => item.tag), ["英语", "英语/语法", "英语/语法/新标签"], "题目在时各级父行都跟随最新标签");
  assert.equal(errorDistribution(state)[0].tag, "英语/语法/新标签");
});

test("Windows 路径归一化、保留设备名与非法文件名清洗", () => {
  assert.equal(joinPath("04-项目\\英语\\试卷", "周测\\第1周.md"), "04-项目/英语/试卷/周测/第1周.md");
  assert.equal(safeFileName("CON"), "_CON");
  assert.equal(safeFileName("aux.md"), "_aux.md");
  assert.equal(safeFileName("com1"), "_com1");
  assert.equal(safeFileName("LPT9"), "_LPT9");
  assert.equal(safeFileName("周测\x00第1周. . "), "周测-第1周");
  const longWithTrailingDot = `${"a".repeat(99)}. tail`;
  assert.equal(safeFileName(longWithTrailingDot).endsWith("."), false);
  assert.equal(safeFileName(longWithTrailingDot).endsWith(" "), false);
  assert.equal(stripBom("\uFEFF{\"ok\":true}"), "{\"ok\":true}");
});

test("UTF-8 BOM 与 CRLF 换行兼容（JSON / Markdown / PIPE）", () => {
  const jsonWithBom = `\uFEFF[\r\n  {"stem":"The bridge ___ in 1998.","answer":"was built"}\r\n]`;
  const parsedJson = parseBatchInput(jsonWithBom);
  assert.equal(parsedJson.format, "JSON");
  assert.equal(parsedJson.error, null);
  assert.equal(parsedJson.items.length, 1);

  const mdWithBom = `\uFEFF## Q1 虚拟语气\r\nIf I ___ you, I would go.\r\n- A. am\r\n- B. were\r\n> **答案：** B\r\n#语法/虚拟语气\r\n`;
  const parsedMd = parseBatchInput(mdWithBom);
  assert.equal(parsedMd.format, "MARKDOWN");
  assert.equal(parsedMd.items.length, 1);
  assert.equal(parsedMd.items[0].answer, "B");

  const pipeWithCr = "\uFEFFHe ___ here. | | lives | live | 三单 | 语法/时态\rShe ___ home. | | went | go | 过去式 | 语法/时态";
  const parsedPipe = parseBatchInput(pipeWithCr);
  assert.equal(parsedPipe.format, "PIPE");
  assert.equal(parsedPipe.items.length, 2);
});

test("首页队列口径：默认列表、状态筛选、标签/搜索交集与练习子集一致", () => {
  const state = emptyState();
  state.papers = [
    { id: "p1", title: "卷一", path: "a.md", nb_path: "a-nb.md", created_at: today },
    { id: "p2", title: "卷二", path: "b.md", nb_path: "b-nb.md", created_at: today },
  ];
  state.questions = [
    { qid: "q1", question_no: 1, title: "t1", type: "single_choice", stem: "现在完成时 since 用法", stem_key: "k1", options: [], answer: "C", explain: "", tags: ["语法/时态"] },
    { qid: "q2", question_no: 2, title: "t2", type: "single_choice", stem: "Bridge PASSIVE voice", stem_key: "k2", options: ["search-option"], answer: "search-answer", explain: "search-explain", tags: ["语法/被动"] },
    { qid: "q3", question_no: 3, title: "t3", type: "fill_blank", stem: "过去完成时 by then", stem_key: "k3", options: [], answer: "had done", explain: "", tags: ["语法/时态"] },
    { qid: "q4", question_no: 4, title: "t4", type: "fill_blank", stem: "已经掌握的题", stem_key: "k4", options: [], answer: "x", explain: "", tags: ["语法/时态"] },
    { qid: "q5", question_no: 5, title: "t5", type: "fill_blank", stem: "没有关联卷子的题", stem_key: "k5", options: [], answer: "x", explain: "", tags: ["语法/时态"] },
    { qid: "q6", question_no: 6, title: "t6", type: "fill_blank", stem: "已归档的题", stem_key: "k6", options: [], answer: "x", explain: "", tags: ["语法/时态"] },
  ];
  state.paper_links = [
    { paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" },
    { paper_id: "p2", qid: "q2", order: 1, local_block_id: "b2" },
    { paper_id: "p1", qid: "q3", order: 2, local_block_id: "b3" },
    { paper_id: "p1", qid: "q4", order: 3, local_block_id: "b4" },
    { paper_id: "p1", qid: "q6", order: 4, local_block_id: "b6" },
  ];
  const makeCard = (qid: string, status: "due" | "scheduled" | "mastered", dueDate: string, lapses: number, inNotebook: boolean, isLeech = false) => ({
    qid,
    status,
    in_notebook: inNotebook,
    is_leech: isLeech,
    last_student_answer: "",
    schedule: { phase: status === "due" ? "wrong_review" as const : "right_consolidate" as const, due_date: dueDate, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 0, lapses, last_attempt_at: null, last_result: null },
    cleared_at: null,
    mastered_at: null,
    archived_at: null,
  });
  state.cards = [
    makeCard("q1", "due", today, 3, true, true),
    makeCard("q2", "scheduled", today, 0, false),
    makeCard("q3", "due", addDays(today, 1), 0, true),
    makeCard("q4", "mastered", addDays(today, 5), 0, false),
    makeCard("q5", "due", today, 0, true),
    { ...makeCard("q6", "mastered", addDays(today, 3), 0, false), status: "archived", archived_at: today },
  ];
  state.attempts.push({ ...attemptOf("q1", `${today}T10:00:00.000Z`, false, ["语法/时态"]), attempt_id: "search-attempt" });
  state.knowledge.causes["search-attempt"] = ["search-cause"];

  const queue = buildReviewQueue(state);
  assert.deepEqual(queue.map((item) => item.qid), ["q1", "q2", "q3"], "队列排除已掌握与无关联卷子的卡片");
  assert.deepEqual(queue.map((item) => item.paperId), ["p1", "p2", "p1"]);
  assert.deepEqual(queueCounts(state), { review: 3, scheduled: 1, leech: 1, mastered: 1, archived: 1 });

  state.paper_links.push({ paper_id: "p2", qid: "q1", order: 4, local_block_id: "b5" });
  const index = queueIndex(state);
  assert.deepEqual(queueCounts(state, index), queueCounts(state));
  const filtered = filterQueueRows(state, "review", "语法/时态", "完成", index);
  assert.deepEqual(itemsForRows(state, filtered, index), [queue[0], queue[2]], "筛选开练仍按原顺序取首次挂载的卷子");
  const reviewRows = filterQueueRows(state, "review", "all", "");
  assert.deepEqual(itemsForRows(state, reviewRows), queue, "首页默认列表与开始复习队列顺序必须一致");
  assert.deepEqual(filterQueueRows(state, "scheduled", "all", "").map((row) => row.card.qid), ["q2"]);
  assert.deepEqual(filterQueueRows(state, "leech", "all", "").map((row) => row.card.qid), ["q1"]);
  assert.deepEqual(filterQueueRows(state, "mastered", "all", "").map((row) => row.card.qid), ["q4"]);
  assert.deepEqual(filterQueueRows(state, "archived", "all", "").map((row) => row.card.qid), ["q6"]);
  assert.deepEqual(filterQueueRows(state, "review", "语法/时态", "完成").map((row) => row.card.qid), ["q1", "q3"]);
  assert.deepEqual(filterQueueRows(state, "review", "all", "passive").map((row) => row.card.qid), ["q2"], "题干搜索不区分大小写");
  assert.deepEqual(filterQueueRows(state, "review", "all", "search-option").map((row) => row.card.qid), ["q2"], "队列搜索覆盖选项");
  assert.deepEqual(filterQueueRows(state, "review", "all", "search-answer").map((row) => row.card.qid), ["q2"], "队列搜索覆盖答案");
  assert.deepEqual(filterQueueRows(state, "review", "all", "search-explain").map((row) => row.card.qid), ["q2"], "队列搜索覆盖解析");
  assert.deepEqual(filterQueueRows(state, "review", "all", "search-cause").map((row) => row.card.qid), ["q1"], "队列搜索覆盖关联错因");
  assert.deepEqual(filterQueueRows(state, "review", "all", "卷一").map((row) => row.card.qid), ["q1", "q3"], "队列搜索覆盖卷子名");
  assert.deepEqual(filterQueueRows(state, "mastered", "all", "第 3 题").map((row) => row.card.qid), ["q4"], "队列搜索覆盖卷内题号");
  assert.equal(matchesQuestionSearch(state, state.questions[0], ""), true);
  assert.equal(matchesQuestionSearch(state, state.questions[0], "SEARCH-CAUSE"), true, "搜索不区分大小写");
  assert.ok(questionSearchFields(state, state.questions[0]).includes("1"), "搜索字段必须包含全局题号");

  assert.deepEqual(tagQueueItems(state, "语法/时态").map((item) => item.qid), ["q1", "q3"]);
  assert.deepEqual(priorityQueueItems(state, "leech", today).map((item) => item.qid), ["q1"]);
  assert.deepEqual(priorityQueueItems(state, "returned", today).map((item) => item.qid), ["q2"]);
  assert.deepEqual(priorityQueueItems(state, "active", today).map((item) => item.qid), ["q1"]);
  assert.deepEqual(reviewItemForQuestion(state, "q4"), { qid: "q4", paperId: "p1" }, "详情练这题不要求卡片仍在复习队列");
  assert.equal(reviewItemForQuestion(state, "q5"), null, "无关联卷子不能进入会话");
  state.cards[2].is_leech = true;
  state.cards[2].schedule.lapses = 6;
  state.cards[4].is_leech = true;
  assert.deepEqual(priorityQueueItems(state, "leech", today), [queue[2], queue[0]], "反复错按错误次数开练，过滤无挂载题");
});

test("复习会话快照恢复：校验失效题、越界与损坏回退", () => {
  const state = emptyState();
  state.papers = [
    { id: "p1", title: "卷一", path: "a.md", nb_path: "a-nb.md", created_at: today },
    { id: "p2", title: "卷二", path: "b.md", nb_path: "b-nb.md", created_at: today },
  ];
  state.questions = [
    { qid: "q1", question_no: 1, title: "t1", type: "single_choice", stem: "题干一", stem_key: "k1", options: [], answer: "A", explain: "", tags: [] },
    { qid: "q2", question_no: 2, title: "t2", type: "single_choice", stem: "题干二", stem_key: "k2", options: [], answer: "B", explain: "", tags: [] },
    { qid: "q3", question_no: 3, title: "t3", type: "fill_blank", stem: "题干三", stem_key: "k3", options: [], answer: "x", explain: "", tags: [] },
  ];
  state.paper_links = [
    { paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" },
    { paper_id: "p2", qid: "q2", order: 1, local_block_id: "b2" },
    { paper_id: "p1", qid: "q3", order: 2, local_block_id: "b3" },
  ];
  const items = [
    { qid: "q1", paperId: "p1" },
    { qid: "q2", paperId: "p2" },
    { qid: "q3", paperId: "p1" },
  ];
  const paused = createReviewSession(items);
  paused.index = 1;
  paused.drafts = { q2: "B", q3: "C" };
  const snapshot = toReviewSessionSnapshot(paused);
  const roundTrip = restoreReviewSession(state, JSON.parse(JSON.stringify(snapshot)));
  assert.ok(roundTrip);
  assert.equal(roundTrip.index, 1);
  assert.equal(roundTrip.submitted, false);
  assert.equal(roundTrip.drafts.q2, "B");
  assert.equal(roundTrip.drafts.q3, "C");

  const prunedState = { ...state, paper_links: state.paper_links.filter((link) => !(link.qid === "q2" && link.paper_id === "p2")) };
  const pruned = restoreReviewSession(prunedState, snapshot);
  assert.ok(pruned);
  assert.deepEqual(pruned.items.map((item) => item.qid), ["q1", "q3"]);
  assert.equal(pruned.index, 1, "当前题失效后在校验后的合法题中重新定位");
  assert.equal(pruned.drafts.q2, undefined, "失效题的草稿一并丢弃");
  assert.equal(pruned.drafts.q3, "C");

  const lost = restoreReviewSession(prunedState, {
    ...snapshot, submitted: true, submittedAnswer: "D", previousAnswer: "A", result: true, outcomes: { q2: "correct" },
  });
  assert.ok(lost);
  assert.equal(lost.items[lost.index].qid, "q3");
  assert.equal(lost.drafts.q3, "C");
  assert.equal(lost.submitted, false);
  assert.equal(lost.submittedAnswer, "");
  assert.equal(lost.result, null);
  assert.equal(lost.previousAnswer, "");
  assert.deepEqual(lost.outcomes, {});

  const submitted = createReviewSession(items);
  submitted.index = 0;
  submitted.submitted = true;
  submitted.result = false;
  submitted.submittedAnswer = "D";
  submitted.previousAnswer = "B";
  submitted.outcomes = { q1: "wrong" };
  const restoredSubmitted = restoreReviewSession(state, toReviewSessionSnapshot(submitted));
  assert.ok(restoredSubmitted);
  assert.equal(restoredSubmitted.submitted, true);
  assert.equal(restoredSubmitted.result, false);
  assert.equal(restoredSubmitted.submittedAnswer, "D");
  assert.equal(restoredSubmitted.previousAnswer, "B");
  assert.equal(restoredSubmitted.outcomes.q1, "wrong");

  assert.equal(restoreReviewSession(state, { ...snapshot, version: 2 }), null, "版本不符直接失效");
  assert.equal(restoreReviewSession(state, { ...snapshot, index: 9 }), null, "越界下标直接失效");
  assert.equal(restoreReviewSession(state, "bad"), null, "损坏快照直接失效");
  assert.equal(restoreReviewSession(state, { ...snapshot, items: [{ qid: "nope", paperId: "nope" }] }), null, "全部失效时丢弃会话");
});

test("会话汇总与错题再练只统计本轮处理结果", () => {
  const state = emptyState();
  state.papers = [{ id: "p1", title: "卷一", path: "a.md", nb_path: "a-nb.md", created_at: today }];
  state.questions = [
    { qid: "q1", question_no: 1, title: "t1", type: "single_choice", stem: "题干一", stem_key: "k1", options: [], answer: "A", explain: "", tags: [] },
    { qid: "q2", question_no: 2, title: "t2", type: "single_choice", stem: "题干二", stem_key: "k2", options: [], answer: "B", explain: "", tags: [] },
    { qid: "q3", question_no: 3, title: "t3", type: "fill_blank", stem: "题干三", stem_key: "k3", options: [], answer: "x", explain: "", tags: [] },
  ];
  state.paper_links = [
    { paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" },
    { paper_id: "p1", qid: "q2", order: 2, local_block_id: "b2" },
    { paper_id: "p1", qid: "q3", order: 3, local_block_id: "b3" },
  ];
  const session = createReviewSession([
    { qid: "q1", paperId: "p1" },
    { qid: "q2", paperId: "p1" },
    { qid: "q3", paperId: "p1" },
  ]);
  session.outcomes = { q1: "wrong", q2: "correct", q3: "skipped" };
  assert.deepEqual(sessionSummary(session), { total: 3, processed: 3, remaining: 0, correct: 1, wrong: 1, skipped: 1, mastered: 0 });
  assert.deepEqual(wrongRetryItems(state, session), [{ qid: "q1", paperId: "p1" }]);

  session.outcomes = { q1: "wrong", q2: "mastered" };
  assert.deepEqual(sessionSummary(session), { total: 3, processed: 2, remaining: 1, correct: 0, wrong: 1, skipped: 0, mastered: 1 }, "未处理题计为剩余，不进入完成统计");
  assert.deepEqual(wrongRetryItems(state, session), [{ qid: "q1", paperId: "p1" }]);
  const brokenState = { ...state, paper_links: state.paper_links.filter((link) => link.qid !== "q1") };
  assert.deepEqual(wrongRetryItems(brokenState, session), [], "关联卷子失效的错题不再进入重练");
});

test("手动已掌握：移出待复习并停排，不伪造作答历史", () => {
  const { card } = createWrongCard("q1", "A", DEFAULT_REVIEW_CONFIG, today);
  const before = {
    last_result: card.schedule.last_result,
    last_attempt_at: card.schedule.last_attempt_at,
    total_planned_appearances: card.schedule.total_planned_appearances,
  };
  const transition = applyManualMastered(card, "2026-12-26T10:00:00+08:00");
  assert.equal(transition.dueAfter, null);
  assert.match(transition.actionTaken, /手动标记已掌握/);
  assert.equal(card.status, "mastered");
  assert.equal(card.in_notebook, false);
  assert.equal(card.mastered_at, "2026-12-26T10:00:00+08:00");
  assert.equal(card.cleared_at, "2026-12-26T10:00:00+08:00");
  assert.equal(card.schedule.remaining_appearances, 0);
  assert.equal(card.schedule.last_result, before.last_result, "不伪造判分结果");
  assert.equal(card.schedule.last_attempt_at, before.last_attempt_at, "不伪造作答时间");
  assert.equal(card.schedule.total_planned_appearances, before.total_planned_appearances);
  assert.equal(liveStatus(card, today), "mastered");
});

test("questionKey 区分符号与选项，归一化等价的题相同", () => {
  assert.notEqual(questionKey("y = x", []), questionKey("y = -x", []));
  assert.notEqual(questionKey("a[0]", []), questionKey("a(0)", []));
  assert.notEqual(questionKey("1 + 1 = ?", ["A. 2", "B. 3"]), questionKey("1 + 1 = ?", ["A. 2", "B. 4"]));
  assert.notEqual(questionKey("1 + 1 = ?", ["A. 2", "B. 3"]), questionKey("1 + 1 = ?", ["A. 3", "B. 2"]));
  assert.equal(questionKey("1. 题", []), questionKey("题", []));
  assert.equal(questionKey("题", ["A. 甲", "B. 乙"]), questionKey("题", ["甲", "乙"]));
  assert.equal(questionKey("f(x)", []), questionKey("f（x）", []));
  assert.equal(questionKey("甲 乙", []), questionKey("甲乙", []));
  assert.notEqual(questionKey("1 - x = 0", []), questionKey("x = 0", []));
  assert.notEqual(questionKey("3.14 是圆周率吗", []), questionKey("14 是圆周率吗", []));
  assert.notEqual(questionKey("1:2 等于多少", []), questionKey("2 等于多少", []));
  assert.notEqual(questionKey("12、13 谁最大", []), questionKey("13 谁最大", []));
  assert.notEqual(questionKey("12) 13 之间取值", []), questionKey("13 之间取值", []));
  assert.notEqual(questionKey("题", ["12.", "13."]), questionKey("题", ["", ""]));
  assert.notEqual(questionKey("", ["12.", "13."]), questionKey("", ["13.", "12."]));
  assert.equal(questionKey(" 1. 题 ", []), questionKey("题", []));
});

test("planImport 对同批 y=x 与 y=-x 都接收且不跳过", () => {
  const item = (order: number, stem: string, answer: string) => ({
    order, stem, options: [] as string[], type: "fill_blank" as const, answer, student_answer: "", explain: "", tags: [] as string[],
  });
  const plan = planImport([], [item(1, "y = x", "x"), item(2, "y = -x", "-x")]);
  assert.equal(plan.accepted.length, 2);
  assert.equal(plan.skipped, 0);
});

test("同题复用标答和选项，本批重复行跳过判分", () => {
  const [item] = parseBatchInput("I ___ here | A. am; B. is | B | B").items;
  const old = { ...item, answer: "A", qid: "old", question_no: 1, title: "test", stem_key: stemKey(item.stem) };
  const plan = planImport([old], [item, { ...item, order: 2 }]);
  assert.equal(plan.warnings.length, 2);
  assert.equal(plan.reused, 1);
  assert.equal(plan.wrong, 1);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.rows[0].result?.ok, false);
  assert.equal(plan.rows[1].result, null);
});

test("导入预览遇到删掉的卷子里的题目时提示先恢复，题库已有的题不提示", () => {
  const items = parseBatchInput("I ___ here. | | am\nShe ___ home. | | went").items;
  const question = { ...items[0], qid: "q1", question_no: 1, title: "", stem_key: stemKey(items[0].stem) };
  const record = {
    format_version: 1, paper: { id: "p1", title: "旧卷", path: "p.md", nb_path: "n.md", created_at: today },
    questions: [question], paper_links: [], cards: [], deleted_at: "2026-12-30T00:00:00.000Z", source_version: "",
  };
  const plan = planImport([], items, [record]);
  assert.equal(plan.warnings.length, 1);
  assert.match(plan.warnings[0], /第 1 题在已删除的卷子「旧卷」里/);
  assert.deepEqual(planImport([question], items, [record]).warnings, []);
});

test("无编号、全角编号、文字标答及导出后重读使用相同选项", () => {
  const [item] = parseBatchInput(JSON.stringify([{
    stem: "Animal?", options: ["cat", "cow"], answer: "cow",
  }])).items;
  assert.deepEqual(choiceOptions(item.options).map(option => option.key), ["A", "B"]);
  assert.equal(gradeAnswer(item, "B").ok, true);
  assert.equal(gradeAnswer(item, "cat").ok, false);
  assert.equal(gradeAnswer({ ...item, options: ["Ａ．cat", "Ｂ）cow"] }, "（Ｂ）").ok, true);
  const state = emptyState();
  const paper = { id: "p", title: "test", path: "p.md", nb_path: "n.md", created_at: today };
  state.questions.push({ ...item, title: "test", qid: "q", question_no: 1, stem_key: stemKey(item.stem) });
  state.paper_links.push({ qid: "q", paper_id: "p", order: 1, local_block_id: "q1" });
  const [restored] = parseBatchInput(generatePaperMarkdown(state, paper)).items;
  assert.equal(restored.stem, item.stem);
  assert.equal(gradeAnswer(restored, "B").ok, true);
});

test("拒绝多余列，保留 Markdown 解析续行并跳过围栏示例", () => {
  const pipe = parseBatchInput("I ___ here. | | was|am | am | 例句 | 语法");
  assert.equal(pipe.items.length, 0);
  assert.match(pipe.warnings[0], /第 1 行超过 6 列/);
  const md = parseBatchInput(["~~~md", "## Q1 示例", "~~~", "## Q2 真题", "I ___ here.",
    "> **答案：** am", "> **解析：** 第一行", "> 第二行", "#语法"].join("\r"));
  assert.equal(md.items.length, 1);
  assert.equal(md.items[0].explain, "第一行\n第二行");
});

test("趋势和知识点均按本地自然日，兼容只有日期的旧流水", () => {
  const state = emptyState();
  state.questions = [{ qid: "q", question_no: 1, title: "t", type: "spelling", stem: "s", stem_key: "k", options: [], answer: "a", explain: "", tags: ["tag"] }];
  state.attempts = [
    attemptOf("q", new Date(2026, 11, 24, 0, 30).toISOString(), false),
    attemptOf("q", new Date(2026, 11, 24, 23, 30).toISOString(), false),
    attemptOf("q", today, true),
  ];
  const [point] = dailySeries(state, today, 1);
  assert.equal(point.attempts, 3);
  const [tag] = tagStats(state, today, today);
  assert.equal(tag.wrong, 2);
  assert.equal(tag.questions, 1);
});

test("知识点切换答错次数与错误率，兼容重复标签、并列和历史流水", () => {
  const state = emptyState();
  const add = (tag: string, wrong: number, total: number) => {
    state.questions.push({ qid: tag, title: tag, question_no: state.questions.length + 1, type: "spelling",
      stem: tag, stem_key: tag, options: [], answer: "a", explain: "", tags: [tag, tag] });
    for (let i = 0; i < total; i++) state.attempts.push(attemptOf(tag, today, i >= wrong));
  };
  add("A", 10, 100);
  add("B", 9, 10);
  add("C", 9, 12);
  add("D", 0, 1);
  state.attempts.push(attemptOf("B", addDays(today, -7), false));
  const counts = tagStats(state, today, today, "wrong");
  assert.deepEqual(counts.map(tag => [tag.tag, tag.wrong, tag.attempts]), [["A", 10, 100], ["C", 9, 12], ["B", 9, 10]]);
  const rates = tagStats(state, today, today, "rate");
  assert.deepEqual(rates.map(tag => [tag.tag, tag.rate]), [["B", 90], ["C", 75], ["A", 10]]);
  add("E", 100, 201);
  add("F", 1, 2);
  assert.deepEqual(tagStats(state, today, today, "rate").slice(2, 4).map(tag => tag.tag), ["F", "E"]);
});

test("未分类和错因不参与知识点排行，父级按题去重且合并后重算历史", () => {
  const state = emptyState();
  const item = parseBatchInput("Secret ___ | | am").items[0];
  const tags = [["语法/过去", "语法/现在", "错因/时态"], ["未分类"], ["错因/粗心"], ["知识点"]];
  state.questions = tags.map((names, index) => ({ ...item, title: "test", qid: String(index), question_no: index + 1, stem_key: String(index), tags: names }));
  state.attempts = state.questions.map(question => attemptOf(question.qid, today, false));
  const groups = topicIndex(state);
  assert.equal(groups.get("语法").wrong, 1);
  assert.equal(groups.get("未分类").questions.length, 3);
  assert.deepEqual(tagStats(state, today, today).map(tag => tag.tag), ["语法", "语法/过去", "语法/现在"], "两个子标签各出一行，父级「语法」按题去重后合并为一行；未分类、模板占位与错因不入榜");
  const named = changeKnowledge(state, { kind: "create", path: "词汇/介词" });
  const moved = changeKnowledge(named, { kind: "move", from: "语法", to: "英语/时态" });
  const merged = changeKnowledge(moved, { kind: "merge", from: "英语/时态/现在", to: "英语/时态/过去" });
  assert.deepEqual(merged.questions[0].tags, ["英语/时态/过去", "错因/时态"]);
  assert.deepEqual(tagStats(merged, today, today).map(tag => [tag.tag, tag.wrong]), [["英语", 1], ["英语/时态", 1], ["英语/时态/过去", 1]], "合并后各级父行同口径重算，均只含同一道题");
  assert.equal(merged.attempts, state.attempts);
  assert.equal(topicIndex(merged).get("词汇/介词").total, 0);
  assert.throws(() => changeKnowledge(named, { kind: "move", from: "语法", to: "语法/子级" }), /下级/);
  assert.throws(() => changeKnowledge(named, { kind: "move", from: "语法", to: "词汇" }), /已存在/);
  const collisionBase = { ...named, knowledge: { ...named.knowledge, paths: ["英语/A-B"] } };
  assert.throws(() => changeKnowledge(collisionBase, { kind: "create", path: "英语/A:B" }), /知识点笔记路径冲突/);
  assert.deepEqual(collisionBase.knowledge.paths, ["英语/A-B"]);
  assert.throws(() => topicPath("错因/时态"));
  assert.throws(() => topicPath("英语//时态"));
  assert.equal(topicPath("#英语 / 时态"), "英语/时态");
  assert.match(importPrompt(merged, "json"), /JSON 数组/);
  assert.match(importPrompt(merged, "text"), /题干 .*标签/);
  assert.match(importPrompt(merged, "json"), /词汇\/介词/);
  assert.doesNotMatch(importPrompt(merged, "text"), /Secret|未分类|错因\/时态/);
  const added = changeKnowledge(merged, { kind: "add", path: "词汇/介词", qids: ["0", "1", "2"] });
  assert.deepEqual(added.questions[1].tags, ["词汇/介词"]);
  const removed = changeKnowledge(added, { kind: "remove", path: "词汇", qids: ["0", "1", "2"] });
  assert.deepEqual(removed.questions[2].tags, ["错因/粗心"]);
  assert.deepEqual(topics(removed.questions[2].tags), []);
  assert.deepEqual(removed.questions[1].tags, ["未分类"]);
  assert.deepEqual(catalog(removed), catalog(merged));
  assert.throws(() => changeKnowledge(added, { kind: "remove", path: "词汇", qids: ["0", "missing"] }));
});

test("暂停后按作答 ID 恢复错因入口，旧快照和失效 ID 不推断对应关系", () => {
  const state = emptyState();
  const item = parseBatchInput("I ___ here. | | am").items[0];
  state.questions = [{ ...item, qid: "q", question_no: 1, title: "t", stem_key: "k" }];
  state.papers = [{ id: "p1", title: "t", path: "p.md", nb_path: "n.md", created_at: today }];
  state.paper_links = [{ qid: "q", paper_id: "p1", order: 1, local_block_id: "q1" }];
  state.attempts = [attemptOf("q", today, false)];
  const session = createReviewSession([{ qid: "q", paperId: "p1" }]);
  session.submitted = true;
  session.result = false;
  const snapshot = toReviewSessionSnapshot(session);
  assert.equal(restoreReviewSession(state, snapshot)?.attemptId, undefined);
  session.attemptId = state.attempts[0].attempt_id;
  assert.equal(restoreReviewSession(state, toReviewSessionSnapshot(session))?.attemptId, session.attemptId);
  assert.equal(restoreReviewSession(state, { ...snapshot, attemptId: "stale" })?.attemptId, undefined);
});

test("AI 只取未分类题的必要字段，乱序和部分返回按原题核对，整批防止过期覆盖", () => {
  const state = emptyState();
  const item = parseBatchInput("We ___ here. | | are | private-student-answer").items[0];
  state.questions = [["未分类"], ["错因/粗心"], ["语法/已分类"]].map((tags, i) => ({
    ...item, stem: item.stem + i, qid: "private-id" + i, question_no: 9 - i, title: "test", tags, stem_key: String(i),
  }));
  const prompt = suggestionPrompt(state.questions, catalog(state));
  assert.doesNotMatch(prompt, /private-|student_answer|错因\/粗心|here\.2/);
  const items = JSON.parse(prompt.split("待分类题目 ").pop());
  assert.equal(items.length, 2);
  const rows = items.map(({ id }, i) => ({ id, tags: ["英语/语法/" + i] }));
  const parse = (input: unknown[]) => parseSuggestions("```json\n" + JSON.stringify(input) + "\n```", state.questions);
  const entries = parse([...rows].reverse());
  assert.deepEqual(entries.map(e => e.question.question_no), [9, 8]);
  assert.deepEqual(parse([rows[1]]), [entries[1]]);
  assert.deepEqual(parse([rows[0], { ...rows[1], tags: [] }]), [entries[0]]);
  for (const bad of [{ id: "unknown" }, { tags: ["错因/猜测"] }, { tags: ["英语//语法"] }, { tags: "语法" }, { tags: [1] }]) {
    assert.throws(() => parse([{ ...rows[0], ...bad }]));
  }
  assert.throws(() => parse([rows[0], rows[0]]));
  const changed = changeKnowledge(state, { kind: "suggest", entries });
  assert.deepEqual(changed.questions.map(q => q.tags), [["英语/语法/0"], ["英语/语法/1", "错因/粗心"], ["语法/已分类"]]);
  assert.throws(() => changeKnowledge(changed, { kind: "suggest", entries }), /已更新/);
  const newer = structuredClone(state);
  newer.questions[1].answer = "changed";
  assert.throws(() => changeKnowledge(newer, { kind: "suggest", entries }), /已更新/);
  assert.deepEqual(newer.questions[0].tags, ["未分类"]);
});

test("单题录入校验标答和选项，跨卷练习按指定卷子定位并支持无卡暂停", () => {
  const input = { stem: "We ___ here.", options: ["A. am", "B. are"], answer: "B", explain: "", tags: [] };
  assert.throws(() => prepareQuestion({ ...input, answer: "C" }));
  assert.throws(() => prepareQuestion({ ...input, options: ["am"] }));
  const item = prepareQuestion(input);
  assert.equal(item.type, "single_choice");
  assert.deepEqual(item.tags, ["未分类"]);
  const state = emptyState();
  state.questions = [{ ...item, title: "t", qid: "q", question_no: 1, stem_key: "k" }];
  state.papers = ["p1", "p2"].map(id => ({ id, title: id, path: id + ".md", nb_path: id + "-nb.md", created_at: today }));
  state.paper_links = state.papers.map(p => ({ qid: "q", paper_id: p.id, order: 1, local_block_id: "b" }));
  const selected = reviewItemForQuestion(state, "q", "p2");
  assert.deepEqual(selected, { qid: "q", paperId: "p2" });
  assert.equal(reviewItemForQuestion(state, "q", "missing"), null);
  const snapshot = toReviewSessionSnapshot(createReviewSession([selected]));
  assert.deepEqual(restoreReviewSession(state, snapshot).items, [selected]);
});

test("AI 复核按勾选替换已有分类，保留错因，拒绝过期复核和虚假置信标识", () => {
  const state = emptyState();
  const item = parseBatchInput("She ___ here. | | is").items[0];
  const q = { ...item, title: "test", question_no: 1, qid: "q1", stem_key: "key", tags: ["英语/动词", "错因/粗心"] };
  state.questions = [q];
  const prompt = suggestionPrompt([q], catalog(state), "review");
  assert.doesNotMatch(prompt, /错因\/粗心/);
  const [input] = JSON.parse(prompt.split("待分类题目 ").pop());
  assert.deepEqual(input.current, ["英语/动词"]);
  const response = JSON.stringify([{ id: input.id, tags: ["英语/语法/主谓一致"], confident: "true" }]);
  assert.throws(() => parseSuggestions(response, [q]), /标识/);
  const entries = parseSuggestions(response, [q], "review");
  assert.equal(entries[0].confident, false);
  assert.throws(() => changeKnowledge(state, { kind: "suggest", entries }));
  const next = changeKnowledge(state, { kind: "suggest", review: true, entries });
  assert.deepEqual(next.questions[0].tags, ["英语/语法/主谓一致", "错因/粗心"]);
  assert.throws(() => changeKnowledge(next, { kind: "suggest", review: true, entries }), /更新/);
  assert.deepEqual(q.tags, ["英语/动词", "错因/粗心"]);
});

test("知识点笔记按层级落到知识点目录，骨架固定三段且来源留空", () => {
  assert.equal(topicNotePath("英语/语法/时态"), "知识点/英语/语法/时态.md");
  assert.equal(topicNotePath("英语/语法/现在完成时"), "知识点/英语/语法/现在完成时.md");
  assert.equal(topicNotePath("数学/二次函数:图像"), "知识点/数学/二次函数-图像.md");
  assert.equal(topicNotePath("英语/unit 1"), "知识点/英语/unit 1.md");
  assert.equal(topicNotePath(""), "知识点/未分类.md");
  const note = topicNoteTemplate("英语/语法/现在完成时");
  assert.match(note, /^# 现在完成时\n\n来源：\n\n## 简介\n\n## 要点\n\n## 说明与思考\n$/);
});

// ---- 知识点学习 K02–K08：按需求清单剧本 A–I 用虚构题库验收 ----
const TAG = "英语/时态/现在完成时与一般过去时辨析";

function learningState(): NotebookState {
  const state = emptyState();
  state.papers = ["p1", "p2"].map(id => ({ id, title: id, path: id + ".md", nb_path: id + "-nb.md", created_at: today }));
  const question = (qid: string, no: number, explain: string): Question => ({
    qid, question_no: no, title: qid, type: "single_choice", stem: `stem ${no}`, stem_key: `k${no}`,
    options: ["A. lived", "B. have lived"], answer: "A", explain, tags: [TAG],
  });
  // 11 本轮答错（跨两卷复用同一 qid）；12 过去答对有解析；13 未作答；14 以前答错当前待复习。
  state.questions = [question("q11", 11, ""), question("q12", 12, "解析 12"), question("q13", 13, ""), question("q14", 14, "")];
  state.paper_links = [
    { paper_id: "p1", qid: "q11", order: 1, local_block_id: "b1" },
    { paper_id: "p2", qid: "q11", order: 4, local_block_id: "b1x" },
    { paper_id: "p1", qid: "q12", order: 2, local_block_id: "b2" },
    { paper_id: "p1", qid: "q13", order: 3, local_block_id: "b3" },
    { paper_id: "p1", qid: "q14", order: 5, local_block_id: "b4" },
  ];
  const schedule = (due: string) => ({ phase: "wrong_review" as const, due_date: due, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 0, lapses: 1, last_attempt_at: null, last_result: null });
  const card = (qid: string, status: "due" | "scheduled" | "mastered" = "due") => ({
    qid, status, in_notebook: status === "due", is_leech: false, last_student_answer: "", schedule: schedule(today), cleared_at: null, mastered_at: null, archived_at: null,
  });
  state.cards = [card("q11"), card("q12", "scheduled"), card("q14"), card("q13")];
  state.attempts = [
    attemptOf("q11", "2026-12-20T10:00:00.000Z", true, [TAG]),
    attemptOf("q11", "2026-12-24T10:00:00.000Z", false, [TAG]),
    attemptOf("q12", "2026-12-22T10:00:00.000Z", true, [TAG]),
    attemptOf("q14", "2026-12-19T10:00:00.000Z", false, [TAG]),
  ];
  return state;
}

test("K02 锚题按来处选定：答题用本次反馈，汇总用本轮最后一道错题，分析用范围内最近错误", () => {
  const state = learningState();
  const session = createReviewSession([{ qid: "q11", paperId: "p1" }, { qid: "q12", paperId: "p1" }]);
  session.outcomes = { q11: "wrong", q12: "correct" };
  const currentAttempt = state.attempts[1];
  const fromReview = selectAnchor(state, TAG, "review", { question: state.questions[0], attempt: currentAttempt });
  assert.equal(fromReview.kind, "anchor");
  if (fromReview.kind === "anchor") {
    assert.equal(fromReview.anchor.question.qid, "q11");
    assert.equal(fromReview.anchor.attempt, currentAttempt, "答题进入时必须带本次作答，不拼接其他次记录");
  }
  const fromReceipt = selectAnchor(state, TAG, "receipt", { session });
  if (fromReceipt.kind === "anchor") {
    assert.equal(fromReceipt.anchor.question.qid, "q11");
    assert.equal(fromReceipt.anchor.attempt, null, "本轮判分没有可靠流水对应时只给题目与判定");
  } else assert.fail("汇总应有锚题");
  // 会话仍停在已提交的错题上时，attemptId 能可靠对应，才带出本次作答与错因。
  const linked = { ...session, index: 0, submitted: true, attemptId: currentAttempt.attempt_id };
  const fromLinked = selectAnchor({ ...state, knowledge: { paths: [], causes: { [currentAttempt.attempt_id]: ["只看了时间长度"] } } }, TAG, "receipt", { session: linked });
  if (fromLinked.kind === "anchor") {
    assert.equal(fromLinked.anchor.attempt?.attempt_id, currentAttempt.attempt_id, "可靠对应时带出本轮作答");
  } else assert.fail("可靠对应时应有锚题");
  const moved = { ...linked, index: 1, submitted: false };
  const fromMoved = selectAnchor(state, TAG, "receipt", { session: moved });
  if (fromMoved.kind === "anchor") assert.equal(fromMoved.anchor.attempt, null, "会话已推进时不再拼接旧 attemptId");
  else assert.fail("会话推进后仍应有锚题");
  const fromAnalysis = selectAnchor(state, TAG, "analysis", { range: { start: "2026-12-18", end: "2026-12-24" } });
  if (fromAnalysis.kind === "anchor") assert.equal(fromAnalysis.anchor.attempt?.attempt_id, currentAttempt.attempt_id);
  else assert.fail("分析应有锚题");
  const outside = selectAnchor(state, TAG, "analysis", { range: { start: "2026-12-18", end: "2026-12-18" } });
  assert.equal(outside.kind, "no_attempt", "日期范围外没有错误作答时无锚题");
  const localFirstDay = selectAnchor(state, TAG, "analysis", { range: { start: "2026-12-24", end: "2026-12-24" } });
  assert.ok(localFirstDay.kind === "anchor" && localFirstDay.anchor.attempt?.attempt_id === currentAttempt.attempt_id, "分析锚题首日按本地自然日 dayKey 判定，与统计口径一致");
  assert.equal(selectAnchor(state, TAG, "review").kind, "no_attempt");
  assert.equal(selectAnchor(state, TAG, "receipt").kind, "no_attempt");
  // 管理入口：节点范围内最近一次错误作答；父级路径也能命中子标签。
  const fromTopic = selectAnchor(state, "英语/时态", "topic");
  if (fromTopic.kind === "anchor") assert.equal(fromTopic.anchor.question.qid, "q11");
  else assert.fail("管理父节点应命中最近一次错误");
  // 历史题已移除：保留可核实的记录并注明，不提供跳转。
  const removedState = { ...state, questions: state.questions.filter(q => q.qid !== "q11"), paper_links: state.paper_links.filter(l => l.qid !== "q11") };
  const fromRemoved = selectAnchor(removedState, TAG, "analysis", { range: { start: "2026-12-18", end: "2026-12-24" } });
  assert.ok(fromRemoved.kind === "anchor" && fromRemoved.anchor.removed === true && fromRemoved.anchor.attempt?.qid === "q11", "原题移除后仍保留最近一次错误作答并标注 removed");
  assert.equal(selectComparison(removedState, TAG, fromRemoved.kind === "anchor" ? fromRemoved.anchor : null)?.question.qid, "q12", "移除的锚题不影响对照选择");
});

test("K03 对照题：精确同标签、不同 qid、有过作答；跨卷同题只算一道；优先判定不同且有解析", () => {
  const state = learningState();
  const anchor = { question: state.questions[0], attempt: state.attempts[1] };
  const comparison = selectComparison(state, TAG, anchor);
  assert.ok(comparison);
  assert.equal(comparison.question.qid, "q12", "锚题答错，优先选答对过且有解析的 12，而不是另一卷的 11");
  assert.equal(comparison.attempt.attempt_id, state.attempts[2].attempt_id);
  assert.equal(selectComparison(state, "英语/时态", anchor)?.question.qid, "q12", "父节点下锚题与候选共享同一子标签时仍可对照");
  const directAnchor = { question: { ...state.questions[0], tags: ["英语/时态"] }, attempt: state.attempts[1] };
  assert.equal(selectComparison(state, "英语/时态", directAnchor), null, "锚题直接挂父节点、候选挂在子节点时不拼对照");
  assert.equal(selectComparison(state, TAG, null), null, "无锚题不选对照");
  // 没有判定不同的题时优先有解析；再把解析去掉就按最近作答倒序。
  const onlyWrong = { ...state, questions: state.questions.filter(q => q.qid !== "q12"), attempts: state.attempts.filter(a => a.qid !== "q12") };
  const fallback = selectComparison(onlyWrong, TAG, anchor);
  assert.equal(fallback?.question.qid, "q14");
  const noExplain = { ...onlyWrong, questions: onlyWrong.questions.map(q => ({ ...q, explain: "" })) };
  assert.equal(selectComparison(noExplain, TAG, anchor)?.question.qid, "q14");
  // 排除集合（本轮未完成的题）生效。
  assert.equal(selectComparison(state, TAG, anchor, new Set(["q12"]))?.question.qid, "q14");
  assert.equal(selectComparison(state, "不存在", anchor), null);
});

test("K05a 临时加练：单题会话与原会话互不串改，加练草稿不进原快照，原提交态与队列原样保留", () => {
  const state = learningState();
  const original = createReviewSession([{ qid: "q11", paperId: "p1" }, { qid: "q14", paperId: "p1" }]);
  original.index = 0;
  original.submitted = true;
  original.result = false;
  original.submittedAnswer = "B";
  original.previousAnswer = "A";
  original.attemptId = state.attempts[1].attempt_id;
  original.outcomes = { q11: "wrong" };
  original.drafts = { q14: "A" };
  const before = JSON.stringify(toReviewSessionSnapshot(original));
  const pending = new Set(original.items
    .filter((item, index) => index !== original.index && (!original.outcomes[item.qid] || original.outcomes[item.qid] === "skipped"))
    .map((item) => item.qid));
  assert.deepEqual([...pending], ["q14"], "已答对照题不进入加练排除集");
  const picked = selectPractice(state, TAG, pending, "q11");
  assert.ok(picked.kind === "candidate" && picked.candidate.item.qid === "q13", "临时加练选到未作答题 13");
  if (picked.kind !== "candidate") return;
  const extra = createReviewSession([picked.candidate.item]);
  assert.deepEqual(extra.items.map((item) => item.qid), ["q13"], "加练只含候选一题");
  assert.equal(extra.submitted, false);
  extra.drafts.q13 = "A";
  extra.submitted = true;
  extra.result = true;
  extra.outcomes = { q13: "correct" };
  assert.equal(JSON.stringify(toReviewSessionSnapshot(original)), before, "原会话快照不因加练草稿或提交而改变");
  const restored = restoreReviewSession(state, toReviewSessionSnapshot(original));
  assert.ok(restored);
  assert.equal(restored.submitted, true, "回到原题仍是已提交反馈");
  assert.equal(restored.result, false);
  assert.equal(restored.drafts.q14, "A", "原会话未提交草稿保留");
  assert.deepEqual(restored.outcomes, { q11: "wrong" }, "原队列结果不被加练推进");
  const summary = sessionSummary(original);
  assert.equal(summary.processed, 1);
  assert.equal(summary.remaining, 1);
  assert.equal(summary.wrong, 1);
});

test("K05 换一道试试：先未作答题，再待复习队列；排除锚题/对照/已掌握/归档/本轮整轮；无候选不放宽", () => {
  const state = learningState();
  const exclude = new Set(["q11", "q12"]);
  const fresh = selectPractice(state, TAG, exclude);
  assert.equal(fresh.kind, "candidate");
  if (fresh.kind === "candidate") {
    assert.equal(fresh.candidate.kind, "unseen");
    assert.equal(fresh.candidate.item.qid, "q13");
    assert.equal(fresh.candidate.question.qid, "q13");
  }
  // 剧本 C：移除 13 后退到待复习题 14；再移除 14 则无候选。
  const without13 = { ...state, questions: state.questions.filter(q => q.qid !== "q13"), cards: state.cards.filter(c => c.qid !== "q13"), paper_links: state.paper_links.filter(l => l.qid !== "q13") };
  const due = selectPractice(without13, TAG, exclude);
  assert.equal(due.kind, "candidate");
  if (due.kind === "candidate") assert.equal(due.candidate.kind, "due", "没有未作答题时提示「另一道待复习题」，不称为新题");
  const only11 = {
    ...without13,
    questions: without13.questions.filter(q => q.qid !== "q14" && q.qid !== "q12"),
    cards: without13.cards.filter(c => c.qid !== "q14" && c.qid !== "q12"),
    paper_links: without13.paper_links.filter(l => l.qid !== "q14" && l.qid !== "q12"),
    attempts: without13.attempts.filter(a => a.qid !== "q12"),
  };
  const none = selectPractice(only11, TAG, exclude);
  assert.equal(none.kind, "none", "不能把锚题 11 包装成换题");
  assert.equal(selectPractice(only11, TAG, new Set(), "q11").kind, "none", "换题必须显式排除锚题");
  // 已掌握 / 已归档题排除；没有卷子关联的题不能开练。
  const mastered13 = { ...state, cards: state.cards.map(c => c.qid === "q13" ? { ...c, status: "mastered" as const } : c) };
  const afterMastered = selectPractice(mastered13, TAG, exclude);
  assert.ok(afterMastered.kind === "candidate" && afterMastered.candidate.question.qid !== "q13", "已掌握的未作答题不可开练");
  const noLink13 = { ...state, paper_links: state.paper_links.filter(l => l.qid !== "q13") };
  const afterNoLink = selectPractice(noLink13, TAG, exclude);
  assert.equal(afterNoLink.kind === "candidate" && afterNoLink.candidate.question.qid === "q14", true, "没有卷子关联的未作答题不可开练，退到待复习题");
  // 整轮排除（汇总进入时含跳过）：13 被跳过后不能再选。
  const round = { items: [{ qid: "q11", paperId: "p1" }, { qid: "q13", paperId: "p1" }], outcomes: { q11: "wrong", q13: "skipped" } as Record<string, "wrong" | "skipped">, index: 1 };
  const excluded = processedQids(round);
  assert.deepEqual([...excluded].sort(), ["q11", "q13"]);
  const afterRound = selectPractice(state, TAG, new Set([...excluded, "q12"]));
  assert.ok(afterRound.kind === "candidate" && afterRound.candidate.kind === "due" && afterRound.candidate.question.qid === "q14",
    "从汇总进入时排除整轮出现过的题（含跳过）与当前对照题，退到待复习题 14，而不是 11 或 13");
  assert.equal(selectPractice(only11, TAG, excluded).kind, "none", "只剩 11 时无候选，不能把 11 包装成换题");
  const outsideRound = selectPractice(state, TAG, excluded);
  assert.ok(outsideRound.kind === "candidate" && outsideRound.candidate.question.qid === "q12", "不在本轮的未作答题仍可作为换题");
  assert.equal(selectPractice(state, "英语", new Set(), undefined, true).kind, "candidate", "analysis / topic 含下级时上级节点可换题");
  assert.equal(selectPractice(state, "英语", new Set()).kind, "none", "review / receipt 精确匹配时上级节点不拼子项");
  // 已展示未提交的当前题也排除。
  assert.equal(processedQids({ ...round, index: 0, outcomes: {} }).has("q11"), true);
});

test("K04 本轮错过的知识点：只取判错题、多标签分别出现、同题同组只算一次、按最后错题序号倒序", () => {
  const state = learningState();
  state.questions[0] = { ...state.questions[0], tags: [TAG, "英语/词汇/for"] };
  state.questions[1] = { ...state.questions[1], tags: [TAG] };
  const session = createReviewSession([{ qid: "q11", paperId: "p1" }, { qid: "q12", paperId: "p1" }, { qid: "q13", paperId: "p1" }]);
  session.outcomes = { q11: "wrong", q12: "wrong", q13: "skipped" };
  const topics = receiptTopics(state, session);
  assert.deepEqual(topics.map(t => t.tag), [TAG, "英语/词汇/for"], "12 后错，T 组最后错题序号最大排前；同题按标签原顺序");
  assert.equal(topics[0].wrongCount, 2);
  assert.equal(topics[0].question.qid, "q12", "锚题为该组最后一道错题");
  assert.equal(topics[1].wrongCount, 1);
  assert.deepEqual(receiptTopics(state, { ...session, outcomes: { q11: "skipped", q12: "mastered" } }), [], "跳过与手动已掌握不算知识点错误");
  const unclassified = { ...state, questions: state.questions.map(q => ({ ...q, tags: ["未分类"] })) };
  assert.deepEqual(receiptTopics(unclassified, session), [], "未分类不显示此区");
});

test("K06 分析口径：节点范围按日期区间，父级含下级且与薄弱排行同口径，无作答为 0 次不是 0%", () => {
  const state = learningState();
  state.questions[3] = { ...state.questions[3], tags: [TAG, "英语/时态/过去式"] };
  const stats = analysisStats(state, TAG, { start: "2026-12-18", end: "2026-12-24" });
  assert.deepEqual(stats, { attempts: 4, wrong: 2, rate: 50 });
  const parent = analysisStats(state, "英语/时态", { start: "2026-12-18", end: "2026-12-24" });
  assert.deepEqual(parent, { attempts: 4, wrong: 2, rate: 50 }, "父节点含下级：子标签作答全部计入，与精确标签行一致");
  const row = tagStats(state, "2026-12-18", "2026-12-24").find(item => item.tag === "英语/时态");
  assert.deepEqual([row?.attempts, row?.wrong, row?.questions], [4, 2, 3], "薄弱排行父级行与学习卡统计一致，题目按 qid 去重（11 跨两卷只算一道）");
  assert.deepEqual(analysisStats(state, "不存在", { start: "2026-12-18", end: "2026-12-24" }), { attempts: 0, wrong: 0, rate: 0 });
});

test("S2 父节点统一含下级：分析行、练习队列、锚题、相关题、待练与换题候选同一口径，对照不跨子项", () => {
  const state = emptyState();
  state.papers = [{ id: "p1", title: "卷一", path: "p1.md", nb_path: "p1-nb.md", created_at: today }];
  state.knowledge = { paths: ["语法/时态"], causes: {} };
  const question = (qid: string, no: number, tags: string[], explain = ""): Question => ({
    qid, question_no: no, title: qid, type: "single_choice", stem: `stem ${no}`, stem_key: `k${no}`,
    options: ["A", "B"], answer: "A", explain, tags,
  });
  state.questions = [
    question("q11", 11, ["语法/时态/现在完成时"], "解析 11"),
    question("q12", 12, ["语法/时态/一般过去时"], "解析 12"),
    question("q13", 13, ["语法/时态"], ""),
    question("q14", 14, ["语法/被动"], "解析 14"),
  ];
  state.paper_links = state.questions.map((item, index) => ({ paper_id: "p1", qid: item.qid, order: index + 1, local_block_id: `b${index}` }));
  const schedule = (due: string) => ({ phase: "wrong_review" as const, due_date: due, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 0, lapses: 1, last_attempt_at: null, last_result: null });
  const card = (qid: string) => ({ qid, status: "due" as const, in_notebook: true, is_leech: false, last_student_answer: "", schedule: schedule(today), cleared_at: null, mastered_at: null, archived_at: null });
  state.cards = state.questions.map(item => card(item.qid));
  state.attempts = [
    attemptOf("q11", "2026-12-22T10:00:00.000Z", false, ["语法/时态/现在完成时"]),
    attemptOf("q12", "2026-12-23T10:00:00.000Z", false, ["语法/时态/一般过去时"]),
    attemptOf("q13", "2026-12-24T10:00:00.000Z", false, ["语法/时态"]),
    attemptOf("q14", "2026-12-24T09:00:00.000Z", false, ["语法/被动"]),
  ];
  const range = { start: "2026-12-18", end: "2026-12-24" };

  const rows = tagStats(state, range.start, range.end);
  const parent = rows.find(item => item.tag === "语法/时态");
  assert.deepEqual([parent?.attempts, parent?.wrong, parent?.questions, parent?.rate], [3, 3, 3, 100]);
  assert.deepEqual(rows.filter(item => item.tag === "语法").map(item => [item.attempts, item.questions]), [[4, 4]], "再上级目录「语法」含「语法/被动」在内共 4 题，不混入其他顶层分支");
  assert.deepEqual(analysisStats(state, "语法/时态", range), { attempts: 3, wrong: 3, rate: 100 }, "学习卡统计与薄弱行同口径");

  assert.deepEqual(tagQueueItems(state, "语法/时态").map(item => item.qid), ["q11", "q12", "q13"]);
  assert.deepEqual(tagQueueItems(state, "语法/时态/现在完成时").map(item => item.qid), ["q11"], "叶子节点仍只含自己");

  const anchor = selectAnchor(state, "语法/时态", "analysis", { range });
  assert.ok(anchor.kind === "anchor" && anchor.anchor.question.qid === "q13" && anchor.anchor.attempt?.qid === "q13");
  const picked = anchor.kind === "anchor" ? anchor.anchor : null;
  assert.equal(selectComparison(state, "语法/时态", picked), null, "父节点锚题不与子节点题硬凑对照");
  const sibling = { ...state, questions: [...state.questions, question("q15", 15, ["语法/时态/现在完成时"], "解析 15")], attempts: [...state.attempts, attemptOf("q15", "2026-12-21T10:00:00.000Z", true, ["语法/时态/现在完成时"])] };
  const childAnchor = selectAnchor(sibling, "语法/时态/现在完成时", "analysis", { range });
  assert.ok(childAnchor.kind === "anchor" && childAnchor.anchor.question.qid === "q11");
  assert.equal(selectComparison(sibling, "语法/时态/现在完成时", childAnchor.kind === "anchor" ? childAnchor.anchor : null)?.question.qid, "q15", "同子节点题可作对照");

  const practice = selectPractice(state, "语法/时态", new Set(["q13"]), "q13", true);
  assert.ok(practice.kind === "candidate" && practice.dueCount === 2, "父节点换题候选含两道子题");
  assert.ok(practice.kind === "candidate" && ["q11", "q12"].includes(practice.candidate.question.qid));
  assert.equal(selectPractice(state, "语法/时态", new Set(["q13"]), "q13").kind, "none", "精确匹配时父节点没有直接挂载的其他题可换");
});

test("K07 笔记摘要：要点优先、跳过标题与来源、模板空态、非模板取首段、120 字截断", () => {
  assert.equal(topicNotePathOf("英语/时态/现在完成时"), "知识点/英语/时态/现在完成时.md");
  const template = topicNoteTemplate("英语/时态/现在完成时");
  assert.equal(notePreview(template), "", "纯模板显示为空，不冒充讲解");
  const note = "# 现在完成时\n\n来源：\n\n## 简介\n\n分清已结束和仍持续。\n\n## 要点\n\n先找时间终点。\n- 第二条\n\n## 说明与思考\n\n以前只看 for。\n";
  assert.equal(notePreview(note), "先找时间终点。", "优先取要点第一条非空");
  assert.equal(notePreview(note.replace("先找时间终点。", "")), "第二条", "要点第一条为空时取下一条");
  assert.equal(notePreview("# 标题\n\n来源：\n\n## 简介\n\n分清。\n"), "分清。", "没有要点时退到简介");
  assert.equal(notePreview("# 自定义\n\n**加粗** 与 [[链接]] 和 ![图](x.png)\n\n第二段"), "加粗 与 链接 和 图", "非模板笔记取首段正文并转纯文本");
  assert.equal(notePreview(""), "");
  const long = "# t\n\n## 要点\n\n" + "长".repeat(200);
  assert.equal(notePreview(long).length, 121);
  assert.ok(notePreview(long).endsWith("…"), "截断明确标识");
  assert.equal(notePreview("# t\n\n## 要点\n\n" + "短".repeat(120)), "短".repeat(120));
  assert.equal(notePreview("# t\r\n\r\n## 要点\r\n\r\nCRLF 正文"), "CRLF 正文", "兼容 CRLF");
});

test("K08 稳定 ID：旧库迁移、frontmatter 解析、对账冲突与移动合并身份保持", () => {
  const legacy: Knowledge = { paths: ["英语/时态"], causes: {} };
  const migrated = readKnowledge(legacy);
  const topic = migrated.topics?.[0];
  assert.ok(topic?.id.startsWith("top_"), "旧路径启动时补齐 topic_id");
  assert.deepEqual(migrated.notes, [], "首次迁移不虚构笔记登记");

  const markdown = "\uFEFF---\r\n自定义: 保留\r\nnote_id: n_old\r\ntopic_id: top_old\r\ntopic_path: 英语/旧位置\r\n---\r\n\r\n# 正文\r\n\r\n内容不能改。";
  const meta = parseKnowledgeNoteMeta(markdown);
  assert.deepEqual(meta, { note_id: "n_old", topic_id: "top_old", topic_path: "英语/旧位置" });
  const updated = withKnowledgeNoteMeta(markdown, { note_id: "n_old", topic_id: "top_new", topic_path: "英语/新位置" });
  assert.match(updated, /自定义: 保留/);
  assert.match(updated, /topic_id: "top_new"/);
  assert.match(updated, /内容不能改。/, "frontmatter 更新不改正文");

  const linkedState: NotebookState = {
    ...learningState(),
    knowledge: {
      paths: ["英语/时态"],
      causes: {},
      topics: [{ id: "top_1", path: "英语/时态", created_at: "2026-01-01T00:00:00.000Z", status: "active" }],
      notes: [{ id: "n_1", topic_id: "top_1", preferred_path: "知识点/英语/时态.md", last_seen_path: "知识点/旧目录.md", last_seen_at: null, created_at: "2026-01-01T00:00:00.000Z" }],
    },
  };
  const scanned: ScannedKnowledgeNote[] = [{ file_path: "知识点/新目录.md", note_id: "n_1", topic_id: "top_1", topic_path: "英语/时态" }];
  const result = reconcileKnowledgeNotes(linkedState, scanned, "2026-12-27T00:00:00.000Z");
  assert.deepEqual(result.linked, [{ note_id: "n_1", topic_id: "top_1", topic_path: "英语/时态", preferred_path: "知识点/英语/时态.md", last_seen_path: "知识点/新目录.md", external: true }]);
  assert.equal(result.missing.length, 0);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.drift, []);

  const duplicateScan = [scanned[0], { ...scanned[0], file_path: "知识点/副本.md" }];
  const duplicate = reconcileKnowledgeNotes(linkedState, duplicateScan, "2026-12-27T00:00:00.000Z");
  assert.ok(duplicate.conflicts.some(issue => issue.kind === "duplicate_note_id"), "重复 note_id 冲突");

  const mismatchScan = [{ ...scanned[0], topic_id: "top_other" }];
  const mismatch = reconcileKnowledgeNotes(linkedState, mismatchScan, "2026-12-27T00:00:00.000Z");
  assert.ok(mismatch.conflicts.some(issue => issue.kind === "ownership_mismatch"), "topic_id 所有权不一致冲突");

  const moved = changeKnowledge(linkedState, { kind: "move", from: "英语/时态", to: "英语/语法/现在完成时" });
  assert.equal(moved.knowledge.topics?.[0].id, "top_1", "移动保留 topic_id");
  assert.equal(moved.knowledge.notes?.[0].preferred_path, "知识点/英语/语法/现在完成时.md", "移动更新首选路径缓存");
  assert.equal(moved.knowledge.notes?.[0].id, "n_1", "移动不改 note_id");

  const duplicateMessage = reconcileKnowledgeNotes(linkedState, duplicateScan, "2026-12-27T00:00:00.000Z")
    .conflicts.find(issue => issue.kind === "duplicate_note_id");
  assert.match(duplicateMessage?.message || "", /知识点\/新目录\.md、知识点\/副本\.md/, "重复 note_id 必须列出文件路径");

  const parentPaths = ["英语/时态", "英语/时态/现在", "英语/时态/过去"];
  const parentState: NotebookState = {
    ...learningState(),
    knowledge: {
      paths: parentPaths,
      causes: {},
      topics: parentPaths.map((path, index) => ({ id: `top_${index + 1}`, path, created_at: today, status: "active" as const })),
      notes: [{
        id: "n_child", topic_id: "top_2", preferred_path: "知识点/英语/时态/现在.md",
        last_seen_path: "知识点/英语/时态/现在.md", last_seen_at: null, created_at: today,
      }],
    },
  };
  const renamed = changeKnowledge(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" });
  assert.deepEqual(
    renamed.knowledge.topics?.map(topic => [topic.id, topic.path, topic.status]),
    [["top_1", "英语/语法", "active"], ["top_2", "英语/语法/现在", "active"], ["top_3", "英语/语法/过去", "active"]],
    "移动父节点时每个子实体都按 topic_id 续接，不能归档",
  );
  assert.equal(renamed.knowledge.notes?.[0].topic_id, "top_2");
  assert.equal(renamed.knowledge.notes?.[0].preferred_path, "知识点/英语/语法/现在.md");

  const existingNotes = new Set(["知识点/英语/语法/现在.md", "知识点/英语/时态/现在.md"]);
  const conflicts = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, existingNotes, {
    scanned: [{ file_path: "知识点/英语/时态/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" }],
  });
  assert.ok(conflicts.some(conflict => conflict.kind === "target_exists" && conflict.path === "知识点/英语/语法/现在.md"));
  assert.ok(!conflicts.some(conflict => conflict.path === "知识点/英语/时态/现在.md"), "身份匹配的标准位置源笔记可以随移动迁移");
  const resumedNotes = new Set(["知识点/英语/语法/现在.md"]);
  const resumed = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, resumedNotes, {
    scanned: [{ file_path: "知识点/英语/语法/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" }],
  });
  assert.deepEqual(resumed, [], "中止后目标已按身份写入时，同一移动可以安全重试");
  const duplicateId = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, resumedNotes, {
    scanned: [
      { file_path: "知识点/英语/语法/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" },
      { file_path: "知识点/英语/语法/现在 副本.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" },
    ],
  });
  assert.ok(duplicateId.some(conflict => conflict.kind === "target_exists"), "同一笔记ID出现副本时仍要阻断");
  const duplicateSource = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, new Set(["知识点/英语/时态/现在.md"]), {
    scanned: [
      { file_path: "知识点/英语/时态/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" },
      { file_path: "现在 副本.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" },
    ],
  });
  assert.deepEqual(duplicateSource.map(conflict => conflict.path), ["知识点/英语/时态/现在.md", "现在 副本.md"], "副本在别处时也要阻断并列出两份");
  const reusedOld = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, new Set([...resumedNotes, "知识点/英语/时态/现在.md"]), {
    scanned: [{ file_path: "知识点/英语/语法/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" }],
  });
  assert.ok(reusedOld.some(conflict => conflict.kind === "target_exists"), "旧路径仍被占用时不得视为已完成");
  const mergeWithoutTargetNote = planKnowledgeChangeNotes(parentState, { kind: "merge", from: "英语/时态/现在", to: "英语/时态/过去" }, existingNotes, {
    scanned: [{ file_path: "知识点/英语/时态/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" }],
  });
  const targetMissing = mergeWithoutTargetNote.find(conflict => conflict.kind === "missing" && /目标知识点没有笔记/.test(conflict.detail));
  assert.ok(targetMissing);
  assert.match(targetMissing.detail, /题库 → 知识点管理/);
  assert.match(targetMissing.detail, /知识点笔记区认领或新建/);

  const unclaimedBranch = planKnowledgeChangeNotes(parentState, { kind: "move", from: "英语/时态", to: "英语/语法" }, new Set([
    "知识点/英语/时态/现在.md",
    "知识点/英语/时态/旧手记.md",
  ]), {
    scanned: [
      { file_path: "知识点/英语/时态/现在.md", note_id: "n_child", topic_id: "top_2", topic_path: "英语/时态/现在" },
      { file_path: "知识点/英语/时态/旧手记.md", note_id: null, topic_id: null, topic_path: null },
    ],
  });
  const unclaimedNote = unclaimedBranch.find(conflict => conflict.kind === "unregistered" && conflict.path === "知识点/英语/时态/旧手记.md");
  assert.ok(unclaimedNote);
  assert.match(unclaimedNote.detail, /题库 → 知识点管理/);
  assert.match(unclaimedNote.detail, /知识点笔记区认领/);
});

test("完整备份往返、幂等预检、冲突不新增与过期提示", () => {
  const state = emptyState();
  state.papers = [{ id: "p1", title: "备份卷", path: "papers/备份卷.md", nb_path: "papers/备份卷-错题本.md", created_at: today }];
  state.questions = [{
    qid: "q1", question_no: 1, title: "", type: "fill_blank", stem: "I ___ here.", stem_key: "i-here",
    options: [], answer: "am", explain: "", tags: [],
  }];
  state.paper_links = [{ paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" }];
  state.cards = [createWrongCard("q1", "is", DEFAULT_REVIEW_CONFIG, today).card];
  const timestamp = new Date().toISOString();
  state.attempts = [{
    attempt_id: "a1", qid: "q1", timestamp, scene: "first_attempt", judge_mode: "auto", paper_id: "p1",
    source_ref: "papers/备份卷.md#^q1", student_answer: "is", is_correct: false, action_taken: "", due_after: today, tags: [],
  }];
  state.knowledge.causes = { a1: ["英语/时态"] };
  const assets = [
    { role: "paper" as const, owner_id: "p1", path: "papers/备份卷.md", content: "原卷" },
    { role: "notebook" as const, owner_id: "p1", path: "papers/备份卷-错题本.md", content: "错题本" },
  ];
  const backup = createBackupEnvelope({ state, packages: [], assets, exportedAt: timestamp, sourceVersion: "2.5.0" });
  const parsed = parseBackup(JSON.stringify(backup, null, 2));
  assert.deepEqual(parsed, backup);

  const idempotent = planBackupImport({ state, packages: [], backup, files: Object.fromEntries(assets.map(item => [item.path, item.content])), deletionRecords: [], undoneImports: [] });
  assert.equal(idempotent.valid, true);
  assert.equal(isActionableBackupPlan(idempotent), false);
  assert.equal(idempotent.counts.papers.unchanged, 1);
  assert.equal(idempotent.counts.questions.unchanged, 1);
  assert.equal(idempotent.counts.assets.unchanged, 2);
  assert.deepEqual(idempotent.selection.papers, []);

  const conflictState = structuredClone(state);
  conflictState.questions[0].answer = "was";
  const conflictFiles = Object.fromEntries(assets.map(item => [item.path, item.content]));
  const conflict = planBackupImport({ state: conflictState, packages: [], backup, files: conflictFiles, deletionRecords: [], undoneImports: [] });
  assert.equal(conflict.counts.questions.conflicts, 1);
  assert.equal(conflict.counts.papers.added, 0);
  assert.equal(isActionableBackupPlan(conflict), false);
  assert.deepEqual(conflict.selection.assets, []);

  // S：作答被篡改指向另一个不存在的卷，随卷本缺失时拒绝作答且不接纳依赖的错因与错题卡。
  const tampered = structuredClone(backup);
  tampered.data.attempts[0].paper_id = "p_missing";
  const rejected = planBackupImport({
    state: emptyState(), packages: [], backup: tampered,
    files: {}, deletionRecords: [], undoneImports: [],
  });
  assert.deepEqual(rejected.selection.attempts, []);
  assert.equal(rejected.selection.causes.includes("a1"), false);
  assert.deepEqual(rejected.selection.cards, []);

  // R：预检目标原卷被另一份正文占用不能写，随卷本缺失时孤立随卷本不得写入。
  const occupied = planBackupImport({
    state: emptyState(), packages: [], backup,
    files: { "papers/备份卷.md": "被占用的原卷" },
    deletionRecords: [], undoneImports: [],
  });
  assert.equal(occupied.counts.papers.conflicts, 1);
  assert.deepEqual(occupied.selection.assets, []);

  // F：伪造随卷本所有者指向其他卷时，该资产被拒，卷不新增，资产无接纳。
  const forged = structuredClone(backup);
  forged.assets = forged.assets.map(item =>
    item.role === "notebook" ? { ...item, owner_id: "p_other" } : item,
  );
  const orphan = planBackupImport({
    state: emptyState(), packages: [], backup: forged,
    files: {}, deletionRecords: [], undoneImports: [],
  });
  assert.equal(orphan.counts.papers.added, 0);
  assert.equal(orphan.counts.assets.added, 0);
  assert.deepEqual(orphan.selection.assets, []);

  const staleAt = new Date(Date.now() - 91 * 86400000).toISOString();
  const staleBackup = { ...structuredClone(backup), exported_at: staleAt };
  const stale = planBackupImport({ state: emptyState(), packages: [], backup: staleBackup, files: {}, deletionRecords: [], undoneImports: [] });
  assert.equal(stale.stale, true);
  assert.match(stale.messages[0], /91 天/);
  assert.equal(stale.selection.causes.includes("a1"), true);

  const newer = { ...structuredClone(backup), format_version: BACKUP_FORMAT_VERSION + 1 };
  assert.throws(() => parseBackup(JSON.stringify(newer)), /较新/);
});

test("删除恢复登记可快照、预检、按条合并且冲突不覆盖", () => {
  const state = emptyState();
  state.papers = [{ id: "p1", title: "删除卷", path: "papers/删除卷.md", nb_path: "papers/删除卷-错题本.md", created_at: today, import_key: "key-1" }];
  state.questions = [{
    qid: "q1", question_no: 1, title: "", type: "fill_blank", stem: "I ___ here.", stem_key: "i-here",
    options: [], answer: "am", explain: "", tags: [],
  }];
  state.paper_links = [{ paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" }];
  const card = createWrongCard("q1", "is", DEFAULT_REVIEW_CONFIG, today).card;
  state.cards = [card];
  const timestamp = "2026-12-30T00:00:00.000Z";
  state.attempts = [{
    attempt_id: "a1", qid: "q1", timestamp, scene: "first_attempt", judge_mode: "auto", paper_id: "p1",
    source_ref: "papers/删除卷.md#^q1", student_answer: "is", is_correct: false, action_taken: "", due_after: today, tags: [],
  }];
  state.daily_log = rebuildDailyLog(state.attempts);
  const record = createDeletedPaperRecord(state, "p1", "2026-12-30T08:00:00.000Z", "2.7.1");
  assert.ok(record);
  assert.deepEqual(parseDeletionRegistry(serializeDeletionRegistryText([record])).records, [record]);

  const deleted = structuredClone(state);
  const removed = reconcileMissingPapers(deleted, id => id !== "p1");
  assert.deepEqual(removed, { removedPaperIds: ["p1"], removedQids: ["q1"] });
  assert.deepEqual([deleted.papers.length, deleted.questions.length, deleted.paper_links.length, deleted.cards.length], [0, 0, 0, 0]);
  assert.equal(deleted.attempts.length, 1);
  assert.deepEqual(deleted.daily_log, state.daily_log);

  const missingSource = planDeletedPaperRestore(deleted, record, null);
  assert.equal(missingSource.valid, false);
  assert.match(missingSource.error, /原卷/);
  const ready = planDeletedPaperRestore(deleted, record, "---\nsource_hash: key-1\n---\n原卷");
  assert.equal(ready.valid, true);
  assert.deepEqual([ready.paper.added, ready.questions.added, ready.paper_links.added, ready.cards.added], [1, 1, 1, 1]);
  const restoredAt = "2026-12-30T09:00:00.000Z";
  const applied = applyDeletedPaperRestore(deleted, record, ready, restoredAt);
  const restored = applied.next;
  assert.equal(applied.leftover, null);
  assert.deepEqual(restored.papers, state.papers);
  assert.deepEqual(restored.questions, state.questions);
  assert.deepEqual(restored.paper_links, state.paper_links);
  assert.deepEqual(restored.cards, state.cards);
  assert.deepEqual(restored.attempts, state.attempts);
  assert.deepEqual(restored.daily_log, state.daily_log);

  const repeat = applyDeletedPaperRestore(restored, record, planDeletedPaperRestore(restored, record, "原卷"), restoredAt);
  assert.equal(repeat.paper.added, 0);
  assert.equal(repeat.questions.added, 0);
  assert.equal(repeat.paper_links.added, 0);
  assert.equal(repeat.cards.added, 0);
  assert.deepEqual(repeat.next, restored);

  const conflictState = structuredClone(deleted);
  conflictState.questions = [{ ...structuredClone(state.questions[0]), qid: "q-other", answer: "was" }];
  const conflict = planDeletedPaperRestore(conflictState, record, "原卷");
  assert.equal(conflict.valid, false);
  assert.match(conflict.error, /题干指纹/);
  assert.throws(() => applyDeletedPaperRestore(conflictState, record, conflict, restoredAt,
    { version: conflict.version, useDeletedProgress: false }), /题干指纹/, "阻断项不能靠选择绕过");

  const reentered = structuredClone(deleted);
  const currentCard = createWrongCard("q1", "was", DEFAULT_REVIEW_CONFIG, today).card;
  reentered.questions = [{ ...structuredClone(state.questions[0]), question_no: 9, answer: "was" }];
  reentered.cards = [currentCard];
  const changed = planDeletedPaperRestore(reentered, record, "原卷");
  assert.equal(changed.valid, false);
  assert.deepEqual(changed.messages, []);
  assert.deepEqual(changed.differences.map(item => item.kind), ["question", "card"]);
  assert.deepEqual([changed.questions.conflicts, changed.cards.conflicts], [["q1"], ["q1"]]);
  assert.throws(() => applyDeletedPaperRestore(reentered, record, changed, restoredAt), /查看差异/);
  assert.throws(() => applyDeletedPaperRestore(reentered, record, changed, restoredAt,
    { version: "过期版本", useDeletedProgress: true }), /已变化/);

  const kept = applyDeletedPaperRestore(reentered, record, changed, restoredAt,
    { version: changed.version, useDeletedProgress: false });
  assert.deepEqual(kept.next.questions, reentered.questions);
  assert.deepEqual(kept.next.cards, [currentCard]);
  assert.deepEqual(kept.next.paper_links, state.paper_links);
  assert.equal(kept.leftover?.restored_at, restoredAt);
  assert.deepEqual(kept.leftover?.questions, record.questions);
  assert.deepEqual(kept.leftover?.cards, record.cards);
  assert.deepEqual(parseDeletionRegistry(serializeDeletionRegistryText([kept.leftover!])).records, [kept.leftover]);

  const reverted = applyDeletedPaperRestore(reentered, record, changed, restoredAt,
    { version: changed.version, useDeletedProgress: true });
  assert.equal(reverted.replacedCards, 1);
  assert.deepEqual(reverted.next.cards, record.cards);
  assert.deepEqual(reverted.next.questions, reentered.questions, "换回复习进度不改题目内容");
  assert.deepEqual(reverted.leftover?.cards, [currentCard], "换下来的卡片留在登记里");

  const replacedPaper = structuredClone(deleted);
  replacedPaper.papers = [{ ...structuredClone(state.papers[0]), title: "同一编号的新卷" }];
  const blocked = planDeletedPaperRestore(replacedPaper, record, "原卷");
  assert.match(blocked.messages.join(), /缺少部分原题/);
  assert.throws(() => applyDeletedPaperRestore(replacedPaper, record, blocked, restoredAt,
    { version: blocked.version, useDeletedProgress: false }), /缺少部分原题/);

  const renamed = structuredClone(state);
  renamed.papers[0].title = "改过标题的卷子";
  const renamedPlan = planDeletedPaperRestore(renamed, record, "原卷");
  assert.deepEqual([renamedPlan.messages, renamedPlan.differences.map(item => item.kind)], [[], ["paper"]]);
  const renamedResult = applyDeletedPaperRestore(renamed, record, renamedPlan, restoredAt,
    { version: renamedPlan.version, useDeletedProgress: false });
  assert.deepEqual(renamedResult.next, renamed);
  assert.equal(renamedResult.leftover?.restored_at, restoredAt);

  assert.deepEqual(parseDeletionRegistry("not-json").records, []);
  assert.match(parseDeletionRegistry("not-json").errors[0], /解析失败/);
  const newer = serializeDeletionRegistryText([record]).replace('"format_version": 1', '"format_version": 2');
  assert.match(parseDeletionRegistry(newer).errors[0], /较新或无效/);
});

test("导入撤销登记保留作答并按条回滚派生状态", () => {
  const oldQuestion: Question = { qid: "q-old", question_no: 1, title: "", type: "fill_blank", stem: "I ___ here.", stem_key: "i-here", options: [], answer: "am", explain: "", tags: ["语法"] };
  const newQuestion: Question = { ...oldQuestion, qid: "q-new", question_no: 2, stem: "She ___ here.", stem_key: "she-here" };
  const oldPaper: Paper = { id: "p-old", title: "旧卷", path: "papers/old.md", nb_path: "papers/old-nb.md", created_at: today };
  const paper: Paper = { id: "p-import", title: "新导入", path: "papers/new.md", nb_path: "papers/new-nb.md", created_at: today, import_key: "key" };
  const oldCard: Card = { qid: "q-old", status: "scheduled", in_notebook: true, is_leech: false, last_student_answer: "was", schedule: { phase: "right_consolidate", due_date: today, interval_days: 2, remaining_appearances: 1, total_planned_appearances: 2, streak: 1, lapses: 1, last_attempt_at: null, last_result: true }, cleared_at: null, mastered_at: null, archived_at: null };
  const importedOldCard: Card = { ...oldCard, status: "due", last_student_answer: "is", schedule: { ...oldCard.schedule, phase: "wrong_review", due_date: today, interval_days: 1, remaining_appearances: 2, total_planned_appearances: 2, streak: 0, last_result: false } };
  const importedNewCard: Card = { ...importedOldCard, qid: "q-new" };
  const attempt = (id: string, qid: string): Attempt => ({
    attempt_id: id, qid, timestamp: `${today}T10:00:00.000Z`, scene: "first_attempt", judge_mode: "auto", paper_id: paper.id,
    source_ref: `${paper.path}#^q`, student_answer: "is", is_correct: false, action_taken: "", due_after: today, tags: ["语法"],
  });
  const before = emptyState();
  before.papers = [oldPaper];
  before.questions = [oldQuestion];
  before.cards = [oldCard];
  const after = structuredClone(before);
  after.papers.push(paper);
  after.questions.push(newQuestion);
  after.paper_links = [
    { paper_id: paper.id, qid: oldQuestion.qid, order: 1, local_block_id: "b1" },
    { paper_id: paper.id, qid: newQuestion.qid, order: 2, local_block_id: "b2" },
  ];
  after.cards = [importedOldCard, importedNewCard];
  const attempts = [attempt("a-old", oldQuestion.qid), attempt("a-new", newQuestion.qid)];
  after.attempts = attempts;
  after.knowledge = { ...after.knowledge, causes: { "a-old": ["错因/粗心"] } };
  const record = createImportUndoRecord(before, after, {
    paper, newQuestionIds: [newQuestion.qid], affectedQuestionIds: [oldQuestion.qid, newQuestion.qid],
    attempts, sourcePath: paper.path, sourceBefore: "导入前原卷", createdAt: `${today}T11:00:00.000Z`,
    sourceVersion: "2.8.0", importId: "import-1", sourceAfter: "插件导入后的原卷",
    notebookAfter: `${paper.id}\n插件导入后的错题本`,
  });
  assert.equal(record.paper_links.length, 2);
  assert.deepEqual(parseImportRegistry(serializeImportRegistryText([record], [])).records, [record]);

  const sourceNow = "插件导入后的原卷";
  const notebookNow = `${paper.id}\n插件导入后的错题本`;
  const rolledBack = structuredClone(after);
  // 模拟设备时钟回拨：导入后新增的正确作答时间戳早于导入时间，撤销仍必须被拒绝
  rolledBack.attempts.push({
    ...attempt("a-rolled", newQuestion.qid),
    timestamp: "2001-01-01T00:00:00.000Z",
    student_answer: "am",
    is_correct: true,
  });
  assert.equal(planImportUndo(rolledBack, record, { source: sourceNow, notebook: notebookNow }).valid, false);

  const plan = planImportUndo(after, record, { source: sourceNow, notebook: notebookNow });
  assert.equal(plan.valid, true, plan.error);
  assert.equal(plan.attempts_kept, 2);
  assert.equal(plan.source.action, "restore");
  assert.equal(plan.notebook.action, "remove");
  const undone = applyImportUndo(after, record, plan);
  assert.deepEqual(undone.papers, [oldPaper]);
  assert.deepEqual(undone.paper_links, []);
  assert.deepEqual(undone.questions, [oldQuestion], "跨卷共用题必须保留");
  assert.deepEqual(undone.cards, [oldCard]);
  assert.deepEqual(undone.knowledge.causes, {});
  assert.deepEqual(undone.attempts, attempts);

  const changedCard = structuredClone(after);
  changedCard.cards[0].status = "mastered";
  assert.equal(planImportUndo(changedCard, record, { source: sourceNow, notebook: notebookNow }).valid, false);
  const changedNotebook = planImportUndo(after, record, { source: sourceNow, notebook: "人工修改" });
  assert.equal(changedNotebook.valid, false);
  assert.equal(changedNotebook.error, "随卷错题本已被修改，已阻止撤销");
  const changedSource = planImportUndo(after, { ...record, source_before: null }, { source: "人工修改原卷", notebook: notebookNow });
  assert.equal(changedSource.valid, false);
  assert.equal(changedSource.error, "原卷已被修改，已阻止撤销");
  const changedBoth = planImportUndo(after, { ...record, source_before: null }, { source: "人工修改原卷", notebook: "人工修改" });
  assert.equal(changedBoth.error, "原卷已被修改，已阻止撤销；随卷错题本已被修改，已阻止撤销");
  assert.equal(parseImportRegistry("broken").errors[0].includes("解析失败"), true);
  const newer = serializeImportRegistryText([record], []).replace('"format_version": 1', '"format_version": 2');
  assert.match(parseImportRegistry(newer).errors[0], /较新或无效/);
});

function guideStem(stem: string): string {
  const state = {
    questions: [{ qid: "qx", question_no: 1, type: "single_choice", stem, options: [], answer: "x", explain: "", tags: ["数学"] }],
    attempts: [{ qid: "qx", is_correct: false }],
  } as unknown as NotebookState;
  return buildTopicGuidePrompt(state, "数学").prompt.split("Stem: ")[1].split("\n   Answer")[0];
}

test("AI 讲解请求：题干正文、公式和代码原样发送", () => {
  for (const stem of [
    "funcs[i](x)",
    "区间 [0,1](闭区间)",
    "求 a/b 的值",
    "矩阵 A[i][j]\n[j]: 1/2",
    "矩阵 [[1,2]]",
    "读取 x[[1]]",
    "补全代码\n```py\ndef f(x):\n    if x:\n        return d[x](x)  # [图](a.png)\n```\n行内 `open(\"a.md\")`",
    "def g():\n    return  1\n\n\n\n结束",
  ]) {
    assert.equal(guideStem(stem), stem);
  }
});

test("AI 讲解请求：图片、双链语法和带协议或扩展名的链接地址不发出", () => {
  const cases: [string, string][] = [
    ["看![图](私人/图(1).png)后", "看后"],
    ["看![[私人/照片.png]]后", "看后"],
    ['看<img src="私人/照片.png">后', "看后"],
    ["见 [[私人/日记]] 与 [[私人/日记.md#节|笔记]]", "见 日记 与 笔记"],
    ["见 [甲](私人/日记.md) [乙](https://a.test/k?x=1 \"标题\")", "见 甲 乙"],
    ["见 [丙](<私人/旧 日记.md> (标题)) [丁[1]](obsidian://open?vault=v)", "见 丙 丁[1]"],
    ['见 <a href="私人/日记.md">戊</a>', "见 戊"],
    ["见 [己][r]\n[r]: 私人/日记.md", "见 [己][r]\n"],
    ["打开 https://a.test/p，或 file:///Users/me/a.md。", "打开 ，或 。"],
    ["对[独立勾错]错[勾对]", "对错"],
  ];
  for (const [stem, expected] of cases) {
    assert.equal(guideStem(stem), expected, stem);
  }
});

test("appendGuideToNote 讲解正下方紧跟批注视为已存在；旧章节行是讲解的前缀扩展时仍追加", () => {
  const base = "# 语法";
  const merged = appendGuideToNote(base, "1. 核心概念", "2027-03-01");
  const withComment = merged + "用户批注\n";
  assert.equal(appendGuideToNote(withComment, "1. 核心概念", "2027-03-02"), withComment, "正下方隔一个换行的批注不应导致重复追加");
  const oldGuide = appendGuideToNote(base, "1. 核心概念扩展\n2. 避坑", "2027-03-03");
  const again = appendGuideToNote(oldGuide, "1. 核心概念", "2027-03-04");
  assert.notEqual(again, oldGuide, "部分前缀讲解仍应追加");
  assert.ok(again.includes("（2027-03-04）"));
});

test("AI 讲解请求：常见扩展名补全、查询串与锚点、数字下标、srcset、全角标点网址", () => {
  const cases: [string, string][] = [
    ["见 [题](a.zip)", "见 题"],
    ["听 [曲](a.flac) 看 [片](b.mkv) 读 [数](c.json)", "听 曲 看 片 读 数"],
    ["见 [题](a.pdf?v=1)", "见 题"],
    ["见 [题](a.pdf?v=1#p)", "见 题"],
    ["读 [书](a.tex)", "读 书"],
    ["题1[解析](答案.pdf)", "题1解析"],
    ["见 [课件](a.ppt) 与 [源码](main.cpp)", "见 课件 与 源码"],
    ["A[[a.md|注]]", "A注"],
    ['<img srcset="a.png">', ""],
    ["print([[1]])", "print([[1]])"],
    ["金额 $5 见 [图](a.png) 与 $10", "金额 $5 见 图 与 $10"],
    ["https://a.test：求导", "：求导"],
    ["见 https://a.test《书》与 https://b.test「注」。", "见 《书》与 「注」。"],
    ["<https://x/a(b)/c>", ""],
  ];
  for (const [stem, expected] of cases) {
    assert.equal(guideStem(stem), expected, stem);
  }
});

test("appendGuideToNote 行尾两个空格的 Markdown 换行后接批注仍判已存在", () => {
  const base = "# 语法";
  const merged = appendGuideToNote(base, "1. 要点", "2027-05-01");
  const withHardBreak = merged + "  \n用户批注\n";
  assert.equal(appendGuideToNote(withHardBreak, "1. 要点", "2027-05-02"), withHardBreak, "行尾双空格换行后的批注不应导致重复追加");
  const withBlank = merged + "  \n\n用户批注\n";
  assert.equal(appendGuideToNote(withBlank, "1. 要点", "2027-05-03"), withBlank, "行尾双空格换行后隔空行接批注也不应重复追加");
});

test("questionKey 忽略末尾句号但保留问号", () => {
  assert.notStrictEqual(questionKey("You know.", []), questionKey("You know?", []));
  assert.strictEqual(questionKey("题。", []), questionKey("题", []));
});

test("planImport 优先匹配 stem_key 相同的旧题", () => {
  const stemA = "１．题";
  const stemB = "题";
  const q1: Question = { qid: "q-old1", stem: stemA, stem_key: stemKey(stemA), options: [], type: "single_choice", answer: "甲", question_no: 1, title: "", explain: "", tags: [] };
  const q2: Question = { qid: "q-old2", stem: stemB, stem_key: stemKey(stemB), options: [], type: "single_choice", answer: "乙", question_no: 1, title: "", explain: "", tags: [] };
  const plan = planImport([q1, q2], [{ order: 1, stem: stemA, options: [], type: "single_choice", answer: "丙", student_answer: "", explain: "", tags: [] }]);
  assert.strictEqual(plan.rows[0].existing?.answer, "甲");
});

test("混合批次主观题待评：题库题型优先、空白原答不算、题型不一致给提示", () => {
  const base = parseBatchInput("I ___ here | A. am; B. is | B | B").items[0];
  const bank: Question[] = [
    { ...base, qid: "q1", question_no: 1, title: "t", stem: "I ___ here.", stem_key: stemKey("I ___ here."), answer: "am", type: "fill_blank", tags: [], options: ["A. am", "B. is"] },
    { ...base, qid: "q2", question_no: 2, title: "t2", stem: "求电阻", stem_key: stemKey("求电阻"), answer: "6Ω", type: "fill_blank", tags: [], options: [] },
  ];
  const items = [
    { ...base, order: 1, type: "subjective", stem: "I ___ here.", stem_key: stemKey("I ___ here."), options: [], answer: "am", tags: ["错因/粗心"] },
    { ...base, order: 2, student_answer: "A" },
    { ...base, order: 3, type: "subjective", stem: "求电容", stem_key: stemKey("求电容"), options: [], student_answer: "   " },
    { ...base, order: 4, type: "subjective", stem: "求电阻", stem_key: stemKey("求电阻"), answer: "6Ω", options: [], student_answer: "" },
  ];
  const plan = planImport(bank, items as ParsedQuestion[]);
  const rows = plan.rows;
  const pending = rows.find(row => row.item.order === 1);
  assert.equal(pending.pending, true);
  assert.equal(pending.result, null);
  assert.deepEqual(pending.causes, ["粗心"]);
  assert.equal(rows.find(row => row.item.order === 2).pending, false);
  assert.notEqual(rows.find(row => row.item.order === 2).result, null);
  const blank = rows.find(row => row.item.order === 3);
  assert.equal(blank.pending, false);
  const mismatch = rows.find(row => row.item.order === 4);
  assert.equal(mismatch.pending, false);
  assert.ok(plan.warnings.some(warning => /题型/.test(warning)));
});
console.log(`\nDomain acceptance passed: ${passed} tests`);
