import type { Knowledge, KnowledgeNote, KnowledgeTopic, NotebookState, Question } from "../types";
import { getLocale, isCauseTag, isUncategorizedTag, stripCausePrefix, t, UNCATEGORIZED_TAGS, uncategorizedTag } from "../i18n";
import { makeId, nowIso, safeFileName } from "../utils";

export const UNCLASSIFIED = "未分类";
export const CAUSE_PREFIX = "错因/";

export function isCause(tag: string): boolean {
  return tag === "错因" || tag === "Cause" || tag === "오답원인" || isCauseTag(tag);
}

export function topics(tags: string[]): string[] {
  return [...new Set(tags.filter(tag => tag && !isUncategorizedTag(tag) && tag !== "知识点" && !isCause(tag)))];
}

/** 仅在能对应到一次错误作答时提取导入错因。其余旧标签保留为题目参考。 */
export function importLabels(tags: string[], wrong: boolean) {
  const causes = wrong ? tags.filter(isCauseTag).map(stripCausePrefix).filter(Boolean) : [];
  const labels = causes.length ? topics(tags) : [...tags];
  return { causes, labels: labels.length ? labels : [uncategorizedTag()] };
}

export function topicPath(raw: string): string {
  const path = raw.trim().replace(/^#/, "").split("/").map(part => part.trim()).join("/");
  if (!path || path.split("/").some(part => !part) || /[#|,，\x00-\x1f]/.test(path)) {
    throw new Error(t("请填写完整的知识点，用 / 分隔层级，每次添加一个。"));
  }
  if (isCause(path) || path === "知识点" || isUncategorizedTag(path) || [...UNCATEGORIZED_TAGS].some(tag => path.startsWith(`${tag}/`))) {
    throw new Error(t("请使用具体的知识点名称，错因在作答后记录。"));
  }
  return path;
}

/** 知识点笔记目录：双链外挂，不改题库数据结构。 */
export const TOPIC_NOTE_FOLDER = "知识点";
export const TOPIC_NOTE_SECTIONS = ["简介", "要点", "说明与思考"] as const;

/** 知识点路径 → 库内笔记位置：按层级落目录，每段文件名经 safeFileName 清洗。 */
export function topicNotePath(path: string): string {
  const parts = path.split("/").map(part => part.trim()).filter(Boolean).map(part => safeFileName(part));
  return [TOPIC_NOTE_FOLDER, ...(parts.length ? parts : [UNCLASSIFIED])].join("/") + ".md";
}

/** 知识点笔记骨架：简介 / 要点 / 说明与思考三段，来源留空待填。 */
export function topicNoteTemplate(path: string): string {
  const name = path.split("/").map(part => part.trim()).filter(Boolean).pop() ?? path;
  return `# ${name}\n\n${t("来源：")}\n\n${TOPIC_NOTE_SECTIONS.map(section => `## ${t(section)}`).join("\n\n")}\n`;
}

export function topicNotePathConflicts(state: NotebookState): Map<string, string[]> {
  const paths = new Map<string, string[]>();
  for (const name of catalog(state)) {
    const notePath = topicNotePath(name);
    paths.set(notePath, [...paths.get(notePath) ?? [], name]);
  }
  return new Map([...paths].filter(([, names]) => names.length > 1));
}

function assertTopicNotesUnique(state: NotebookState): void {
  const conflicts = topicNotePathConflicts(state);
  if (!conflicts.size) return;
  const detail = [...conflicts]
    .map(([notePath, names]) => `${names.join(t("、"))} → ${notePath}`)
    .join(t("；"));
  throw new Error(t("知识点笔记路径冲突，请改名后重试：{detail}", { detail }));
}

export function catalog(state: NotebookState): string[] {
  const names = new Set([
    ...state.knowledge.paths,
    ...(state.knowledge.topics ?? []).filter(topic => topic.status === "active").map(topic => topic.path),
  ]);
  for (const question of state.questions) {
    for (const tag of topics(question.tags)) names.add(tag);
  }
  const locale = getLocale();
  return [...names].sort((a, b) => a.localeCompare(b, locale === "en" ? "en" : locale === "ko" ? "ko" : "zh-CN"));
}

export function belongsTo(path: string, parent: string): boolean {
  return path === parent || path.startsWith(parent + "/");
}

/** 路径自身及其全部上级。 */
export function topicBranches(path: string): string[] {
  const result = [path];
  let slash = path.indexOf("/");
  while (slash > 0) {
    result.push(path.slice(0, slash));
    slash = path.indexOf("/", slash + 1);
  }
  return result;
}

/** 目录按题去重。同一题的多个子标签在父级只贡献一次作答。 */
export function topicIndex(state: NotebookState) {
  const groups = new Map<string, { questions: Question[]; total: number; wrong: number }>();
  const group = (path: string) => {
    if (!groups.has(path)) groups.set(path, { questions: [], total: 0, wrong: 0 });
    return groups.get(path);
  };
  const counts = new Map<string, { total: number; wrong: number }>();
  for (const attempt of state.attempts) {
    const count = counts.get(attempt.qid) ?? { total: 0, wrong: 0 };
    count.total++;
    if (!attempt.is_correct) count.wrong++;
    counts.set(attempt.qid, count);
  }
  group("");
  group(UNCLASSIFIED);
  for (const path of state.knowledge.paths) topicBranches(path).forEach(group);
  for (const question of state.questions) {
    const paths = new Set(topics(question.tags).flatMap(topicBranches));
    if (!paths.size) paths.add(UNCLASSIFIED);
    paths.add("");
    const count = counts.get(question.qid);
    for (const path of paths) {
      const entry = group(path);
      entry.questions.push(question);
      entry.total += count?.total ?? 0;
      entry.wrong += count?.wrong ?? 0;
    }
  }
  return groups;
}

export type KnowledgeChange =
  | { kind: "suggest"; review?: boolean; entries: { question: Question; tags: string[] }[] }
  | { kind: "create"; path: string }
  | { kind: "move" | "merge"; from: string; to: string }
  | { kind: "add"; qids: string[]; path: string }
  | { kind: "remove"; qids: string[]; path: string }
  | { kind: "edit"; qid: string; tags: string[]; previous: string[]; attemptId?: string; causes?: string[]; previousCauses?: string[] };

export function readKnowledge(value: Knowledge): Knowledge {
  const validList = (list: unknown) => Array.isArray(list) && list.every(item => typeof item === "string");
  if (!validList(value?.paths) || value.paths.some(path => !path)
    || !value.causes || typeof value.causes !== "object" || Array.isArray(value.causes)
    || !Object.values(value.causes).every(validList)) {
    throw new Error(t("knowledge.json 格式异常，请检查目录和错因记录"));
  }
  const now = nowIso();
  const topicIds = new Set<string>();
  const topics: KnowledgeTopic[] = [];
  const ensureTopic = (path: string): KnowledgeTopic => {
    const existing = topics.find(topic => topic.status === "active" && topic.path === path);
    if (existing) return existing;
    const topic: KnowledgeTopic = { id: makeId("top"), path, created_at: now, status: "active" };
    topics.push(topic);
    return topic;
  };
  for (const raw of Array.isArray(value.topics) ? value.topics : []) {
    if (!raw || typeof raw.id !== "string" || typeof raw.path !== "string"
      || (raw.status !== "active" && raw.status !== "archived")) {
      throw new Error(t("knowledge.json 的 topics 格式异常"));
    }
    if (topicIds.has(raw.id)) throw new Error(t("knowledge.json 里有重复 topic_id：{id}", { id: raw.id }));
    topicIds.add(raw.id);
    topics.push({ ...raw, created_at: raw.created_at ?? now });
  }
  for (const path of value.paths) ensureTopic(path);

  const noteIds = new Set<string>();
  const notes: KnowledgeNote[] = [];
  for (const raw of Array.isArray(value.notes) ? value.notes : []) {
    if (!raw || typeof raw.id !== "string" || typeof raw.topic_id !== "string"
      || typeof raw.preferred_path !== "string") {
      throw new Error(t("knowledge.json 的 notes 格式异常"));
    }
    if (noteIds.has(raw.id)) throw new Error(t("knowledge.json 里有重复 note_id：{id}", { id: raw.id }));
    noteIds.add(raw.id);
    notes.push({
      ...raw,
      last_seen_path: raw.last_seen_path ?? null,
      last_seen_at: raw.last_seen_at ?? null,
      created_at: raw.created_at ?? now,
    });
  }
  return { ...value, topics, notes };
}

/** 隐式题目标签首次挂实体笔记时补齐语义实体；显式目录在读库时已补齐。 */
export function ensureKnowledgeTopic(knowledge: Knowledge, path: string): { knowledge: Knowledge; topic_id: string; changed: boolean } {
  const topics = knowledge.topics ?? [];
  const existing = topics.find(topic => topic.status === "active" && topic.path === path);
  if (existing) return { knowledge, topic_id: existing.id, changed: false };
  const topic: KnowledgeTopic = { id: makeId("top"), path, created_at: nowIso(), status: "active" };
  return { knowledge: { ...knowledge, topics: [...topics, topic] }, topic_id: topic.id, changed: true };
}

function withTags(question: Question, names: string[]): Question {
  const tags = [...new Set(names), ...question.tags.filter(isCause)];
  if (!tags.length) tags.push(uncategorizedTag());
  return { ...question, tags };
}

export function changeKnowledge(state: NotebookState, change: KnowledgeChange): NotebookState {
  const next = applyKnowledgeChange(state, change);
  assertTopicNotesUnique(next);
  return next;
}

function applyKnowledgeChange(state: NotebookState, change: KnowledgeChange): NotebookState {
  const { knowledge, questions } = state;
  if (change.kind === "suggest") {
    const pending = new Map(change.entries.map(entry => [entry.question.qid, entry]));
    if (!pending.size || pending.size !== change.entries.length) throw new Error(t("请重新选择建议"));
    const updated = questions.map(question => {
      const entry = pending.get(question.qid);
      if (!entry) return question;
      if ((!change.review && topics(question.tags).length) || JSON.stringify(question) !== JSON.stringify(entry.question)) {
        throw new Error(t("题目或知识点已更新，请重新核对建议"));
      }
      if (!entry.tags.length) throw new Error(t("请填写知识点或取消勾选"));
      pending.delete(question.qid);
      return withTags(question, entry.tags.map(topicPath));
    });
    if (pending.size) throw new Error(t("部分题目已被移除，请重新选择"));
    return { ...state, questions: updated };
  }
  if (change.kind === "edit") {
    const question = questions.find(q => q.qid === change.qid);
    if (!question || JSON.stringify(question.tags) !== JSON.stringify(change.previous)) {
      throw new Error(t("题目已更新，请重新打开后编辑"));
    }
    const current = topics(question.tags);
    const names = change.tags.map(name => current.includes(name) ? name : topicPath(name));
    const next = { ...state };
    if (JSON.stringify(current) !== JSON.stringify(names)) {
      next.questions = questions.map(q => q === question ? withTags(q, names) : q);
    }
    if (change.attemptId) {
      const id = change.attemptId;
      if (!state.attempts.some(a => a.attempt_id === id && a.qid === question.qid && !a.is_correct)) {
        throw new Error(t("找不到本次错误作答"));
      }
      if (JSON.stringify(knowledge.causes[id] ?? []) !== JSON.stringify(change.previousCauses ?? [])) {
        throw new Error(t("本次错因已更新，请重新打开后编辑"));
      }
      const values = [...new Set((change.causes ?? []).map(value => value.trim()).filter(Boolean))];
      if (JSON.stringify(values) === JSON.stringify(knowledge.causes[id] ?? [])) return next;
      const causes = { ...knowledge.causes };
      if (values.length) causes[id] = values;
      else delete causes[id];
      next.knowledge = { ...knowledge, causes };
    }
    return next;
  }
  if (change.kind === "create") {
    const path = topicPath(change.path);
    if (catalog(state).some(name => belongsTo(name, path))) throw new Error(t("该知识点已存在"));
    const ensured = ensureKnowledgeTopic(knowledge, path);
    return { ...state, knowledge: { ...ensured.knowledge, paths: [...knowledge.paths, path] } };
  }
  if (change.kind === "add" || change.kind === "remove") {
    const path = change.kind === "add" ? topicPath(change.path) : change.path;
    const selected = new Set(change.qids);
    const updated = questions.map(question => {
      if (!selected.delete(question.qid)) return question;
      const names = topics(question.tags);
      return withTags(question, change.kind === "add" ? [...names, path] : names.filter(name => !belongsTo(name, path)));
    });
    if (selected.size) throw new Error(t("部分题目已被移除，请重新选择"));
    const ensured = change.kind === "add" ? ensureKnowledgeTopic(knowledge, path) : { knowledge, topic_id: "", changed: false };
    return { ...state, questions: updated, knowledge: ensured.knowledge };
  }
  const { from, to, kind } = change;
  const target = topicPath(to);
  const paths = catalog(state);
  if (!from || !paths.some(path => belongsTo(path, from))) throw new Error(t("原知识点已变更"));
  if (belongsTo(target, from)) throw new Error(t("目标不能是原知识点或其下级"));
  const exists = paths.some(path => belongsTo(path, target));
  if (kind === "merge" && !exists) throw new Error(t("请选择已有知识点"));
  if (kind === "move" && exists) throw new Error(t("目标已存在，请改用合并"));
  const replace = (name: string) => belongsTo(name, from) ? target + name.slice(from.length) : name;
  const sourceTopics = (knowledge.topics ?? []).filter(topic => topic.status === "active" && belongsTo(topic.path, from));
  const survivor = (knowledge.topics ?? []).find(topic => topic.status === "active" && topic.path === target)
    ?? [...sourceTopics].sort((left, right) => left.path.length - right.path.length || left.path.localeCompare(right.path))[0];
  const nextTopics = (knowledge.topics ?? []).map(topic => {
    if (!sourceTopics.some(source => source.id === topic.id)) return topic;
    if (kind === "move") {
      return { ...topic, path: replace(topic.path), status: "active" as const, merged_into: undefined };
    }
    if (survivor && topic.id === survivor.id) return { ...topic, path: target, status: "active" as const, merged_into: undefined };
    return { ...topic, status: "archived" as const, merged_into: survivor?.id };
  });
  const notes = (knowledge.notes ?? []).map(note => {
    const topic = nextTopics.find(candidate => candidate.id === note.topic_id);
    if (!topic || topic.status !== "active") return note;
    return { ...note, preferred_path: topicNotePath(topic.path) };
  });
  return {
    ...state,
    knowledge: {
      ...knowledge,
      paths: [...new Set(knowledge.paths.map(replace))],
      topics: nextTopics,
      notes,
    },
    questions: questions.map(q => {
      const names = topics(q.tags);
      return names.some(name => belongsTo(name, from)) ? withTags(q, names.map(replace)) : q;
    }),
  };
}

export function importPrompt(state: NotebookState, format: "text" | "json"): string {
  const structure = format === "json"
    ? t("仅输出 JSON 数组。每题含 stem、type（single_choice、fill_blank、spelling、subjective 之一）、options（字符串数组）、answer、student_answer、explain、tags（知识点路径数组）。")
    : t("每行一题，严格输出六列　题干 | 选项 | 标准答案 | 学生作答 | 解析 | 标签。选项用分号、标签用逗号分隔。字段内禁止使用竖线和换行，空列保留分隔符。");
  return [
    t("请将随后提供的英语试卷按原顺序整理成错题本导入格式。保留题干、空格、选项标号和原有作答。缺少的学生作答或无法确定的标准答案留空，勿编造。"),
    structure,
    t("根据题干、标准答案和解析提取具体考点，优先复用目录中的完整名称。新考点用 / 分层，例如英语/语法/时态/现在完成时。无法判断时留空。不要猜测学生错因。"),
    t("已有知识点目录（仅作名称参考）") + JSON.stringify(catalog(state)),
    t("仅返回可直接粘贴的内容，省略代码围栏和说明。"),
  ].join("\n");
}
