import assert from "node:assert/strict";
import { catalog, changeKnowledge, importPrompt, topicIndex, topicNotePath, topicNoteTemplate, topicPath, topics } from "../src/mistake-notebook/domain/knowledge";
import { parseSuggestions, suggestionPrompt } from "../src/mistake-notebook/domain/topic-suggestions";
import { prepareQuestion } from "../src/mistake-notebook/domain/question-edit";
import { planImport } from "../src/mistake-notebook/domain/import-plan";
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
  consolidationIntervalDays,
  consolidationLadder,
  createWrongCard,
  currentRoundStats,
  liveStatus,
  scanDueCards,
} from "../src/mistake-notebook/domain/scheduler";
import { displayAnswer, generateNotebookMarkdown, generatePaperMarkdown, questionHeading } from "../src/mistake-notebook/adapters/markdown";
import { DEFAULT_REVIEW_CONFIG } from "../src/mistake-notebook/settings";
import type { Attempt, NotebookState, Question, RoundLog } from "../src/mistake-notebook/types";
import { addDays, emptyState, hash16, joinPath, pruneOrphanAttempts, rebuildDailyLog, reconcileMissingPapers, safeFileName, stemKey, stripBom } from "../src/mistake-notebook/utils";

let passed = 0;
function test(name: string, run: () => void): void {
  run();
  passed += 1;
  console.log(`PASS ${passed}: ${name}`);
}

const today = "2026-12-24";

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

test("每日统计可由流水重建，孤儿清理移除无题作答与逐次错因", () => {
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
  const result = pruneOrphanAttempts(state);
  assert.equal(result.removedCount, 2);
  assert.deepEqual(state.attempts.map((attempt) => attempt.qid), ["q1"]);
  assert.deepEqual(state.daily_log, { "2026-12-23": { attempts: 1, correct: 1, wrong: 0 } });
  assert.deepEqual(Object.keys(state.knowledge.causes), ["q1-2026-12-23T09:00:00.000Z"]);
  assert.equal(pruneOrphanAttempts(state).removedCount, 0);
});

test("作答按标签快照统计：题目删除后薄弱知识点与错因仍保留，题目在时跟随最新标签", () => {
  const state = emptyState();
  state.attempts = [
    { ...attemptOf("q1", "2026-12-23T09:00:00.000Z", false, ["英语/语法/时态"]), attempt_id: "a1" },
    { ...attemptOf("q1", "2026-12-24T09:00:00.000Z", true, ["英语/语法/时态"]), attempt_id: "a2" },
  ];
  const stats = tagStats(state, "2026-12-20", "2026-12-24");
  assert.deepEqual(stats.map((item) => [item.tag, item.attempts, item.wrong, item.questions]), [["英语/语法/时态", 2, 1, 1]]);
  assert.deepEqual(errorDistribution(state), [{ tag: "英语/语法/时态", count: 1 }]);
  state.questions = [
    { qid: "q1", question_no: 1, title: "t", type: "fill_blank", stem: "s1", stem_key: "k1", options: [], answer: "a", explain: "", tags: ["英语/语法/新标签"] },
  ];
  assert.equal(tagStats(state, "2026-12-20", "2026-12-24")[0].tag, "英语/语法/新标签");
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
    { qid: "q2", question_no: 2, title: "t2", type: "single_choice", stem: "Bridge PASSIVE voice", stem_key: "k2", options: [], answer: "B", explain: "", tags: ["语法/被动"] },
    { qid: "q3", question_no: 3, title: "t3", type: "fill_blank", stem: "过去完成时 by then", stem_key: "k3", options: [], answer: "had done", explain: "", tags: ["语法/时态"] },
    { qid: "q4", question_no: 4, title: "t4", type: "fill_blank", stem: "已经掌握的题", stem_key: "k4", options: [], answer: "x", explain: "", tags: ["语法/时态"] },
    { qid: "q5", question_no: 5, title: "t5", type: "fill_blank", stem: "没有关联卷子的题", stem_key: "k5", options: [], answer: "x", explain: "", tags: ["语法/时态"] },
  ];
  state.paper_links = [
    { paper_id: "p1", qid: "q1", order: 1, local_block_id: "b1" },
    { paper_id: "p2", qid: "q2", order: 1, local_block_id: "b2" },
    { paper_id: "p1", qid: "q3", order: 2, local_block_id: "b3" },
    { paper_id: "p1", qid: "q4", order: 3, local_block_id: "b4" },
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
  ];

  const queue = buildReviewQueue(state);
  assert.deepEqual(queue.map((item) => item.qid), ["q1", "q2", "q3"], "队列排除已掌握与无关联卷子的卡片");
  assert.deepEqual(queue.map((item) => item.paperId), ["p1", "p2", "p1"]);
  assert.deepEqual(queueCounts(state), { review: 3, scheduled: 1, leech: 1, mastered: 1 });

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
  assert.deepEqual(filterQueueRows(state, "review", "语法/时态", "完成").map((row) => row.card.qid), ["q1", "q3"]);
  assert.deepEqual(filterQueueRows(state, "review", "all", "passive").map((row) => row.card.qid), ["q2"], "题干搜索不区分大小写");

  assert.deepEqual(tagQueueItems(state, "语法/时态").map((item) => item.qid), ["q1", "q3"]);
  assert.deepEqual(priorityQueueItems(state, "leech", today).map((item) => item.qid), ["q1"]);
  assert.deepEqual(priorityQueueItems(state, "returned", today).map((item) => item.qid), ["q2"]);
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
  assert.equal(tagStats(state, today, today).length, 2);
  const named = changeKnowledge(state, { kind: "create", path: "词汇/介词" });
  const moved = changeKnowledge(named, { kind: "move", from: "语法", to: "英语/时态" });
  const merged = changeKnowledge(moved, { kind: "merge", from: "英语/时态/现在", to: "英语/时态/过去" });
  assert.deepEqual(merged.questions[0].tags, ["英语/时态/过去", "错因/时态"]);
  assert.deepEqual(tagStats(merged, today, today).map(tag => [tag.tag, tag.wrong]), [["英语/时态/过去", 1]]);
  assert.equal(merged.attempts, state.attempts);
  assert.equal(topicIndex(merged).get("词汇/介词").total, 0);
  assert.throws(() => changeKnowledge(named, { kind: "move", from: "语法", to: "语法/子级" }), /下级/);
  assert.throws(() => changeKnowledge(named, { kind: "move", from: "语法", to: "词汇" }), /已存在/);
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

console.log(`\nDomain acceptance passed: ${passed} tests`);
