import type { Attempt, Card, NotebookState, Question } from "../types";
import { t } from "../i18n";
import { belongsTo, topics } from "./knowledge";
import { buildReviewQueue, type ReviewSessionItem } from "./review-queue";
import type { SessionOutcome } from "./review-session";
import { dayKey, safeFileName } from "../utils";

export const TOPIC_NOTE_SECTION_KEYS = { 简介: "简介", 要点: "要点", 说明与思考: "说明与思考" } as const;

/** 学习卡从哪里打开：决定锚题、主动作和返回目标。 */
export type LearningSource = "review" | "receipt" | "analysis" | "topic" | "detail";

export interface AnchorQuestion {
  question: Question;
  /** 能可靠对应到的作答；没有就不显示日期、作答和错因。 */
  attempt: Attempt | null;
  /** 作答之后题目被移除时为 true；此时只展示可核实的记录。 */
  removed?: boolean;
  /** 当前题库答案 / 解析相对作答时是否已变化；用于标注「当前答案」。 */
  changed?: boolean;
}

export interface ComparisonQuestion {
  question: Question;
  attempt: Attempt;
}

export type PracticeKind = "unseen" | "due";

export interface PracticeCandidate {
  kind: PracticeKind;
  item: ReviewSessionItem;
  question: Question;
}

export type PracticeResult =
  | { kind: "candidate"; candidate: PracticeCandidate; dueCount: number }
  | { kind: "none"; dueCount: number };

export interface ReceiptTopic {
  tag: string;
  /** 本轮该标签最后一道答错的题，作为打开学习卡的锚题。 */
  question: Question;
  wrongCount: number;
}

export interface ReceiptTopics {
  topics: ReceiptTopic[];
}

/** 本轮已处理题号集合（含跳过、手动已掌握、已展示未提交），离开汇总前临时保留给 K05 排除。 */
export function processedQids(
  session: { items: ReviewSessionItem[]; outcomes: Record<string, SessionOutcome>; index: number },
): Set<string> {
  const result = new Set<string>();
  for (const item of session.items) {
    if (session.outcomes[item.qid]) result.add(item.qid);
  }
  const current = session.items[session.index];
  if (current) result.add(current.qid);
  return result;
}

function questionById(state: NotebookState): Map<string, Question> {
  return new Map(state.questions.map((question) => [question.qid, question]));
}

function latestAttempt(state: NotebookState, qid: string): Attempt | null {
  let latest: Attempt | null = null;
  for (const attempt of state.attempts) {
    if (attempt.qid !== qid) continue;
    if (!latest || attempt.timestamp > latest.timestamp) latest = attempt;
  }
  return latest;
}

/** 本轮最后一道答错的题；只认 outcomes，不读全库流水。 */
export function lastWrongInRound(
  state: NotebookState,
  session: { items: ReviewSessionItem[]; outcomes: Record<string, SessionOutcome>; index?: number; attemptId?: string; submitted?: boolean },
  tag: string,
): AnchorQuestion | null {
  const questions = questionById(state);
  for (let index = session.items.length - 1; index >= 0; index -= 1) {
    const item = session.items[index];
    if (session.outcomes[item.qid] !== "wrong") continue;
    const question = questions.get(item.qid);
    if (!question || !question.tags.includes(tag)) continue;
    // 只有会话仍停在这道已提交的题时，attemptId 才可靠对应；否则只给题目与判定，不拼接其他次记录。
    const attempt = session.submitted && session.index === index && session.attemptId
      ? state.attempts.find((entry) => entry.attempt_id === session.attemptId && entry.qid === item.qid) ?? null
      : null;
    return { question, attempt };
  }
  return null;
}

export type AnchorResult =
  | { kind: "anchor"; anchor: AnchorQuestion }
  | { kind: "no_attempt" };

/**
 * 锚题按来处选定，不用「历史错误最多」替代「刚刚错的这次」。
 * - review：当前已提交的题 + 本次反馈
 * - detail：题目详情给出的知识点和最近一次可核实作答
 * - receipt：本轮该标签最后一道答错
 * - analysis：日期范围内节点范围（含下级）最近一次错误作答
 * - topic：节点范围（含下级）最近一次错误作答，否则最近一次作答
 */
export function selectAnchor(
  state: NotebookState,
  tag: string,
  source: LearningSource,
  context: {
    question?: Question;
    attempt?: Attempt | null;
    session?: { items: ReviewSessionItem[]; outcomes: Record<string, SessionOutcome> };
    range?: { start: string; end: string };
  } = {},
): AnchorResult {
  if (source === "review") {
    if (!context.question) return { kind: "no_attempt" };
    return { kind: "anchor", anchor: { question: context.question, attempt: context.attempt ?? null } };
  }
  if (source === "detail") {
    if (!context.question) return { kind: "no_attempt" };
    return { kind: "anchor", anchor: { question: context.question, attempt: context.attempt ?? null } };
  }
  if (source === "receipt") {
    if (!context.session) return { kind: "no_attempt" };
    const anchor = lastWrongInRound(state, context.session, tag);
    return anchor ? { kind: "anchor", anchor } : { kind: "no_attempt" };
  }
  const questions = questionById(state);
  if (source === "analysis" && context.range) {
    const { start, end } = context.range;
    const scoped = state.attempts
      .filter((attempt) => !attempt.is_correct && dayKey(attempt.timestamp) >= start && dayKey(attempt.timestamp) <= end)
      .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    for (const attempt of scoped) {
      const question = questions.get(attempt.qid);
      if (question && questionInTopic(question, tag)) return { kind: "anchor", anchor: { question, attempt } };
      // 历史题已移除：保留可核实的记录并注明，不提供跳转或开练。
      if (!question && (attempt.tags || []).some((name) => belongsTo(name, tag))) return { kind: "anchor", anchor: { question: removedQuestion(attempt), attempt, removed: true } };
    }
    return { kind: "no_attempt" };
  }
  if (source === "topic") {
    const ordered = [...state.attempts].sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    const wrong = ordered.find((attempt) => {
      const question = questions.get(attempt.qid);
      return !attempt.is_correct && question && questionInTopic(question, tag);
    });
    const picked = wrong ?? ordered.find((attempt) => {
      const question = questions.get(attempt.qid);
      return question && questionInTopic(question, tag);
    });
    const question = picked ? questions.get(picked.qid) : undefined;
    return picked && question ? { kind: "anchor", anchor: { question, attempt: picked } } : { kind: "no_attempt" };
  }
  return { kind: "no_attempt" };
}

function removedQuestion(attempt: Attempt): Question {
  const tags = attempt.tags || [];
  return {
    qid: attempt.qid,
    question_no: 0,
    title: "",
    type: "fill_blank",
    stem: t("原题已移除，无法显示题干。"),
    stem_key: "",
    options: [],
    answer: "",
    explain: "",
    tags,
  };
}

export function questionInTopic(question: Question, tag: string): boolean {
  if (!tag) return true;
  return topics(question.tags).some((name) => belongsTo(name, tag));
}

export function analysisStats(state: NotebookState, tag: string, range: { start: string; end: string }) {
  let attempts = 0;
  let wrong = 0;
  const questionMap = new Map(state.questions.map((question) => [question.qid, question]));
  for (const attempt of state.attempts) {
    const date = dayKey(attempt.timestamp);
    if (date < range.start || date > range.end) continue;
    const question = questionMap.get(attempt.qid);
    const tags = question ? question.tags : (attempt.tags || []);
    if (!topics(tags).some((name) => belongsTo(name, tag))) continue;
    attempts += 1;
    if (!attempt.is_correct) wrong += 1;
  }
  return { attempts, wrong, rate: attempts ? Math.round((wrong / attempts) * 100) : 0 };
}

/**
 * 对照题：精确同标签、不同 qid、有过实际作答；每题取最近一次作答。
 * 优先与锚题判定不同且有解析，其次判定不同，再有解析，最后其余；组内最近作答倒序，同刻按题号升序。
 * 父节点不跨子项拼对照：只在锚题自身的精确标签内找。
 */
export function selectComparison(
  state: NotebookState,
  tag: string,
  anchor: AnchorQuestion | null,
  exclude?: Set<string>,
): ComparisonQuestion | null {
  if (!tag || !anchor) return null;
  const anchorWrong = anchor.attempt ? !anchor.attempt.is_correct : true;
  const latestByQid = new Map<string, Attempt>();
  for (const attempt of state.attempts) {
    if (exclude?.has(attempt.qid)) continue;
    const current = latestByQid.get(attempt.qid);
    if (!current || attempt.timestamp > current.timestamp) latestByQid.set(attempt.qid, attempt);
  }
  const anchorTags = topics(anchor.question.tags).filter((name) => belongsTo(name, tag));
  const shared = new Set(state.questions
    .filter((question) => topics(question.tags).some((name) => anchorTags.includes(name)))
    .map((question) => question.qid));
  if (!shared.size) return null;
  const rank = (question: Question, attempt: Attempt) => {
    // 与锚题判定不同：锚题答错时优先找答对过的，锚题答对时优先找答错过的。
    const differs = attempt.is_correct === anchorWrong;
    const explained = Boolean(question.explain.trim());
    return differs && explained ? 0 : differs ? 1 : explained ? 2 : 3;
  };
  const candidates = state.questions
    .filter((question) => shared.has(question.qid) && question.qid !== anchor.question.qid && latestByQid.has(question.qid))
    .map((question) => ({ question, attempt: latestByQid.get(question.qid) as Attempt }))
    .sort((left, right) =>
      rank(left.question, left.attempt) - rank(right.question, right.attempt)
      || right.attempt.timestamp.localeCompare(left.attempt.timestamp)
      || left.question.question_no - right.question.question_no);
  return candidates[0] ?? null;
}

function openCard(state: NotebookState, qid: string): Card | undefined {
  return state.cards.find((card) => card.qid === qid);
}

function startable(state: NotebookState, qid: string): ReviewSessionItem | null {
  const question = state.questions.find((entry) => entry.qid === qid);
  if (!question) return null;
  const link = state.paper_links.find((entry) => entry.qid === qid);
  if (!link) return null;
  const card = openCard(state, qid);
  if (card && (card.status === "mastered" || card.status === "archived")) return null;
  return { qid, paperId: link.paper_id };
}

/**
 * 换一道试试：同一标签、当前题库存在、有卷子关联、可开练。
 * review / receipt / detail 精确匹配标签；analysis / topic 含下级。
 * 排除锚题、当前对照题、卡内打开过详情的题、已掌握和已归档题；从汇总进入还排除整轮出现过的题。
 * 先取没有任何作答记录的题（题号升序），没有再按待复习队列顺序取第一道合格题。
 */
export function selectPractice(
  state: NotebookState,
  tag: string,
  exclude: Set<string>,
  anchorQid?: string,
  hierarchical = false,
): PracticeResult {
  const scoped = (question: Question) => hierarchical ? questionInTopic(question, tag) : question.tags.includes(tag);
  const due = buildReviewQueue(state).filter((item) => {
    const question = state.questions.find(entry => entry.qid === item.qid);
    return Boolean(question && scoped(question) && !exclude.has(item.qid) && item.qid !== anchorQid);
  });
  const dueByQid = new Map(due.map((item) => [item.qid, item]));
  const attempted = new Set(state.attempts.map((attempt) => attempt.qid));
  const unseen = state.questions
    .filter((question) => scoped(question) && !attempted.has(question.qid) && !exclude.has(question.qid) && question.qid !== anchorQid)
    .map((question) => ({ question, item: startable(state, question.qid) }))
    .filter((entry): entry is { question: Question; item: ReviewSessionItem } => Boolean(entry.item))
    .sort((left, right) => left.question.question_no - right.question.question_no);
  if (unseen.length) {
    const first = unseen[0];
    return { kind: "candidate", candidate: { kind: "unseen", item: first.item, question: first.question }, dueCount: due.length };
  }
  if (due.length) {
    const first = due[0];
    const question = state.questions.find((entry) => entry.qid === first.qid);
    if (question) {
      return { kind: "candidate", candidate: { kind: "due", item: dueByQid.get(first.qid) as ReviewSessionItem, question }, dueCount: due.length };
    }
  }
  return { kind: "none", dueCount: due.length };
}

/**
 * 本轮错过的知识点：只取本轮判错的题，按题目当前有效知识点分组；同一题在同一组只算一次。
 * 按各组最后一道错题在本轮的出题序号倒序，同题按标签原顺序。
 */
export function receiptTopics(
  state: NotebookState,
  session: { items: ReviewSessionItem[]; outcomes: Record<string, SessionOutcome> },
): ReceiptTopic[] {
  const questions = questionById(state);
  const groups = new Map<string, { tag: string; question: Question; wrongCount: number; lastOrder: number; tagOrder: number }>();
  for (const [order, item] of session.items.entries()) {
    if (session.outcomes[item.qid] !== "wrong") continue;
    const question = questions.get(item.qid);
    if (!question) continue;
    for (const [tagOrder, tag] of topics(question.tags).entries()) {
      const seen = groups.get(tag);
      if (seen && seen.lastOrder >= order) continue;
      groups.set(tag, { tag, question, wrongCount: (seen?.wrongCount ?? 0) + 1, lastOrder: order, tagOrder });
    }
  }
  return [...groups.values()]
    .sort((left, right) => right.lastOrder - left.lastOrder || left.tagOrder - right.tagOrder)
    .map(({ tag, question, wrongCount }) => ({ tag, question, wrongCount }));
}

/**
 * 笔记摘要：优先「要点」第一条非空，其次「简介」「说明与思考」，非模板笔记取首段正文。
 * 跳过标题、空来源和元数据；纯模板返回空字符串。最多 120 字，超出以「…」标明截断。
 */
export function notePreview(markdown: string, limit = 120): string {
  const sections = new Map<string, string[]>();
  let current = "";
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = raw.match(/^#{1,6}\s+(.+?)\s*#*\s*$/);
    if (heading) {
      current = heading[1].trim();
      sections.set(current, []);
      continue;
    }
    if (!current) continue;
    sections.get(current)?.push(raw);
  }
  const firstLine = (names: string[]) => {
    for (const name of names) {
      for (const line of sections.get(name) ?? []) {
        const text = plainText(line);
        if (text) return text;
      }
    }
    return "";
  };
  const picked = firstLine([TOPIC_NOTE_SECTION_KEYS.要点, "Key Points", "핵심 요점"])
    || firstLine([TOPIC_NOTE_SECTION_KEYS.简介, "Overview", "개요"])
    || firstLine([TOPIC_NOTE_SECTION_KEYS.说明与思考, "Notes & Reflections", "설명 및 생각"]);
  if (picked) return truncate(picked, limit);
  // 非模板笔记：跳过 frontmatter 与标题，取首段正文。
  const body = markdown.replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "");
  for (const block of body.split(/\n\s*\n/)) {
    const text = plainText(block);
    if (text) return truncate(text, limit);
  }
  return "";
}

function plainText(line: string): string {
  if (/^\s*#{1,6}\s/.test(line) || /^\s*[-*]{3,}\s*$/.test(line)) return "";
  // 「来源：」「来源:」这类元数据行没有正文，不当成摘要。
  const withoutFrontmatterKeys = /^\s*[^\s:：]{1,12}\s*[:：]\s*$/.test(line) ? "" : line;
  return withoutFrontmatterKeys
    .replace(/^\s*[-*+\s]+/, "")
    .replace(/!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/^\s*>\s?/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return text.slice(0, limit) + "…";
}

/** 目录中已知知识点名称（含题目上的精确标签）；用于路径冲突预检。 */
export function knownTopicNames(state: NotebookState, extra: string[] = []): Set<string> {
  const names = new Set<string>(state.knowledge.paths);
   for (const question of state.questions) for (const tag of topics(question.tags)) names.add(tag);
  for (const extraPath of extra) if (extraPath) names.add(extraPath);
  return names;
}

export function topicNotePathOf(path: string): string {
  return ["知识点", ...path.split("/").map((part) => part.trim()).filter(Boolean).map((part) => safeFileName(part))].join("/") + ".md";
}

export interface NoteConflict {
  kind: "source_exists" | "target_exists" | "sanitized" | "case" | "unregistered" | "external" | "ownership" | "missing";
  path: string;
  detail: string;
}

export interface KnowledgeChangeNoteContext {
  scanned: Array<{ file_path: string; note_id: string | null; topic_id: string | null; topic_path: string | null }>;
  now?: string;
}

function normalizeNotePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/^\/+|\/+$/g, "");
}

function isStandardNotePath(path: string): boolean {
  return normalizeNotePath(path).startsWith("知识点/");
}

/** 身份核对：文件 frontmatter 与登记表在 note_id、topic_id 上必须完全一致。 */
export function verifyKnowledgeChangeNotes(
  state: NotebookState,
  change: { kind: "move" | "merge"; from: string; to: string },
  context: KnowledgeChangeNoteContext,
): NoteConflict[] {
  const { from, to, kind } = change;
  const conflicts: NoteConflict[] = [];
  const scanned = context.scanned;
  const topicById = new Map((state.knowledge.topics ?? []).map(topic => [topic.id, topic]));
  const registeredByTopic = new Map<string, typeof scanned>();
  for (const note of scanned) {
    if (!note.topic_id) continue;
    registeredByTopic.set(note.topic_id, [...(registeredByTopic.get(note.topic_id) ?? []), note]);
  }
  const affectedTopics = (state.knowledge.topics ?? [])
    .filter(topic => topic.status === "active" && belongsTo(topic.path, from));
  const targetTopics = (state.knowledge.topics ?? [])
    .filter(topic => topic.status === "active" && belongsTo(topic.path, to));
  const sourceBranch = normalizeNotePath(topicNotePathOf(from));
  for (const file of scanned) {
    if (!isStandardNotePath(file.file_path) || (file.note_id && file.topic_id)) continue;
    const path = normalizeNotePath(file.file_path);
    if (path === sourceBranch || path.startsWith(`${sourceBranch.slice(0, -3)}/`)) {
      conflicts.push({
        kind: "unregistered",
        path: file.file_path,
        detail: t("标准位置存在未认领笔记；请到题库 → 知识点管理 → 选中知识点 → 知识点笔记区认领，或先移走"),
      });
    }
  }
  for (const topic of affectedTopics) {
    const note = (state.knowledge.notes ?? []).find(item => item.topic_id === topic.id);
    const expected = topicNotePathOf(topic.path);
    const files = registeredByTopic.get(topic.id) ?? [];
    if (!note && files.length) {
      for (const file of files) conflicts.push({ kind: "unregistered", path: file.file_path, detail: t("文件未登记到知识点，请先处理笔记冲突") });
      continue;
    }
    if (!note) continue;
    const owner = files.find(file => file.note_id === note.id);
    if (!owner) {
      conflicts.push({ kind: "missing", path: note.last_seen_path ?? note.preferred_path, detail: t("登记的笔记文件已不在库中") });
      continue;
    }
    if (owner.topic_id !== note.topic_id) {
      conflicts.push({ kind: "ownership", path: owner.file_path, detail: t("笔记归属与登记不一致") });
      continue;
    }
    if (isStandardNotePath(owner.file_path) === false) {
      conflicts.push({ kind: "external", path: owner.file_path, detail: t("笔记已移到知识点目录外，不会自动迁移") });
      continue;
    }
    if (normalizeNotePath(owner.file_path) !== normalizeNotePath(expected)) {
      conflicts.push({ kind: "ownership", path: owner.file_path, detail: t("笔记不在标准位置，请先移回知识点目录") });
      continue;
    }
    if (kind === "move") continue;
    const survivor = targetTopics.find(candidate => candidate.id !== topic.id)
      ?? targetTopics[0];
    const survivorNote = survivor ? (state.knowledge.notes ?? []).find(item => item.topic_id === survivor.id) : undefined;
    if (!survivorNote) {
      conflicts.push({
        kind: "missing",
        path: note.last_seen_path ?? note.preferred_path,
        detail: t("目标知识点没有笔记；合并会让来源笔记不可达。请到题库 → 知识点管理 → 目标知识点 → 知识点笔记区认领或新建"),
      });
      continue;
    }
    conflicts.push({
      kind: "target_exists",
      path: survivorNote.last_seen_path ?? survivorNote.preferred_path,
      detail: t("目标知识点已有笔记：{sourcePath}、{targetPath}", {
        sourcePath: note.last_seen_path ?? note.preferred_path,
        targetPath: survivorNote.last_seen_path ?? survivorNote.preferred_path,
      }),
    });
  }
  return conflicts;
}

/**
 * 改名 / 合并前的笔记预检（只读，不改状态）。
 * 与 Store 写前复查共用同一判定，保证预检与实际写入口径一致。
 */
export function planKnowledgeChangeNotes(
  state: NotebookState,
  change: { kind: "move" | "merge"; from: string; to: string },
  existingNotePaths: Set<string>,
  context?: KnowledgeChangeNoteContext,
): NoteConflict[] {
  const { from, to, kind } = change;
  const names = [...knownTopicNames(state)];
  const affected = names.filter((name) => belongsTo(name, from));
  let conflicts: NoteConflict[] = [];
  const lower = (path: string) => path.toLowerCase();
  const existingLower = new Set([...existingNotePaths].map(lower));
  const targetPath = topicNotePathOf(to);
  const targetLower = lower(targetPath);
  if (existingNotePaths.has(targetPath)) conflicts.push({ kind: "target_exists", path: targetPath, detail: t("目标位置已有笔记") });
  else if (existingLower.has(targetLower)) conflicts.push({ kind: "case", path: targetPath, detail: t("目标位置已有仅大小写不同的笔记") });
  if (context) {
    conflicts = conflicts.concat(verifyKnowledgeChangeNotes(state, change, context));
  }
  const mapped = new Map<string, string[]>();
  for (const name of affected) {
    const next = topicNotePathOf(to + name.slice(from.length));
    if (existingNotePaths.has(next)) conflicts.push({ kind: "target_exists", path: next, detail: t("移动后的位置已有笔记") });
    else if (existingLower.has(lower(next))) conflicts.push({ kind: "case", path: next, detail: t("移动后的位置已有仅大小写不同的笔记") });
    mapped.set(next, [...(mapped.get(next) ?? []), name]);
  }
  for (const [path, sources] of mapped) {
    if (sources.length > 1) conflicts.push({ kind: "sanitized", path, detail: t("清洗后重名：{names}", { names: sources.join(t("、")) }) });
  }
  if (kind === "merge" && belongsTo(to, from)) {
    conflicts.push({ kind: "sanitized", path: targetPath, detail: t("合并目标不能是原知识点或其下级") });
  }
  return conflicts;
}

/** 基于当前知识点下的错题与作答记录构造 AI 讲解与避坑总结 Prompt。 */
export function buildTopicGuidePrompt(
  state: NotebookState,
  tag: string,
  locale: "zh" | "en" | "ko" = "zh",
): { prompt: string; questionCount: number } {
  const matched = state.questions.filter((question) => questionInTopic(question, tag));
  if (!matched.length) return { prompt: "", questionCount: 0 };
  const wrongByQid = new Map<string, Attempt>();
  for (const attempt of state.attempts) {
    if (attempt.is_correct) continue;
    const prev = wrongByQid.get(attempt.qid);
    if (!prev || attempt.timestamp > prev.timestamp) wrongByQid.set(attempt.qid, attempt);
  }
  const ordered = [...matched].sort((left, right) =>
    Number(wrongByQid.has(right.qid)) - Number(wrongByQid.has(left.qid))
    || left.question_no - right.question_no,
  ).slice(0, 12);
  const samples = ordered.map((question, index) => {
    const wrong = wrongByQid.get(question.qid);
    const causes = wrong ? (state.knowledge.causes[wrong.attempt_id] ?? []) : [];
    const lines = [
      `${index + 1}. Stem: ${question.stem}`,
      question.options.length ? `   Options: ${question.options.join(" | ")}` : "",
      `   Answer: ${question.answer}`,
      question.explain ? `   Explanation: ${question.explain}` : "",
      wrong ? `   My wrong answer: ${wrong.student_answer}` : "",
      causes.length ? `   Recorded causes: ${causes.join(", ")}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  }).join("\n\n");
  const langInstruction = locale === "en"
    ? "Write in concise, clear English Markdown."
    : locale === "ko"
      ? "간결하고 명확한 한국어 Markdown으로 작성하세요."
      : "请用简洁清晰的中文 Markdown 输出。";
  const prompt = [
    `Topic: ${tag}`,
    langInstruction,
    "Based on the learner's questions and mistakes below, produce a study guide with 3 sections:",
    "1. Core Concept (key rule / mental model)",
    "2. Common Pitfalls (why these mistakes happen and how to avoid them)",
    "3. Step-by-Step Checklist (short repeatable steps when solving similar problems)",
    "Do not invent unrelated topics. Keep it practical and concise.",
    "",
    samples,
  ].join("\n");
  return { prompt, questionCount: ordered.length };
}

/** 将 AI 生成的讲解与避坑总结安全追加到知识点笔记末尾，绝不覆盖用户原有正文。 */
export function appendGuideToNote(existing: string, guide: string, date: string, heading = "AI 错题讲解与避坑总结"): string {
  const base = existing.trimEnd();
  const body = guide.trim();
  if (!body) return existing;
  return `${base}\n\n## ${heading}（${date}）\n\n${body}\n`;
}
