import { choiceOptions } from "../domain/grading";
import type { Card, NotebookState, Paper, PaperLink, Question } from "../types";
import { liveStatus } from "../domain/scheduler";
import { getLocale, t, tFor, uncategorizedTag } from "../i18n";
import { dayKey, nowIso, stripBom, todayString, withoutMd } from "../utils";
import { practiceHeading, type practiceRows } from "../domain/practice-package";

/** 模板文件名（位于设置里的模板目录；不存在时按内置默认模板自动创建） */
export const PAPER_TEMPLATE_FILE = "原卷模板.md";
export const NOTEBOOK_TEMPLATE_FILE = "随卷错题本模板.md";

/**
 * 原卷默认模板。`{{...}}` 占位符由插件填充，`<% ... %>` 交给 Templater 解析。
 * 默认模板使用题目标题作为链接锚点，结构化模板会额外写入隐藏 Block ID。
 */
export function defaultPaperTemplate(): string {
  return `---
schema: v1.3
paper_id: "{{paper_id}}"
title: "{{title}}"
date: "{{date}}"
mistake_notebook_source: "{{mistake_notebook_source}}"
tags: []
updated_at: "{{updated_at}}"
notebook: "{{notebook_link}}"
question_count: "{{total_count}}"
wrong_count: "{{wrong_count}}"
source_hash: "{{source_hash}}"
---

# {{title}}

${t("原卷 | 共 **{{total_count}}** 题 | 错 **{{wrong_count}}** 题 | 随卷错题本：{{notebook_link}}")}

## ${t("题目")}

{{questions}}

<!-- 单题挂载契约
## Q{{order}} {{q_title}} ^{{local_block_id}}
- qid:: {{qid}}
- type:: {{q_type}}
- tags:: {{q_tags}}
- notebook:: [[{{notebook_title}}#^nb-{{qid}}|${t("随卷错题本")}]]
- stem:: {{stem}}
- options::
  - A. ...
  - B. ...
  - C. ...
  - D. ...
> [!answer]- ${t("答案与解析")}
> - answer:: {{answer}}
> - explain:: {{explain}}
-->
`;
}

export const DEFAULT_PAPER_TEMPLATE = defaultPaperTemplate();

/** 随卷错题本默认模板。同样支持 Templater 标签。 */
export function defaultNotebookTemplate(): string {
  return `---
schema: v1.3
paper_id: "{{paper_id}}"
title: "{{title}}-${t("错题本")}"
date: "{{date}}"
tags: []
mistake_notebook_source: "{{mistake_notebook_source}}"
updated_at: "{{updated_at}}"
source_paper: "{{paper_link}}"
active_count: "{{active_count}}"
cleared_count: "{{cleared_count}}"
mastered_count: "{{mastered_count}}"
leech_count: "{{leech_count}}"
source_hash: "{{source_hash}}"
---

# {{title}} ${t("错题本")}

${t("原卷：{{paper_link}} | 待重做 **{{active_count}}** | 巩固 **{{cleared_count}}** | 已掌握 **{{mastered_count}}** | 多次答错 **{{leech_count}}**")}

## ${t("待重做（{{active_count}}）")}

{{active_entries}}

## ${t("巩固中（{{cleared_count}}）")}

{{cleared_entries}}

## ${t("已掌握（{{mastered_count}}）")}

{{mastered_entries}}

<!-- 单条待重做契约
- [ ] [[{{paper_title}}#^{{local_block_id}}|{{q_title}}]] [qid:: {{qid}}] [wrong:: {{wrong_count}}] [total:: {{total_attempts}}] [remain:: {{remaining_appearances}}] {{due_date}} ^nb-{{local_block_id}}
  - ${t("上次作答：{answer}", { answer: "{{last_student_answer}}" })}
  > [!answer]- ${t("答案与解析")}
  > - answer:: {{answer}}
  > - explain:: {{explain}}
-->

<!-- 单条巩固中契约
- [ ] [[{{paper_title}}#^{{local_block_id}}|{{q_title}}]] [qid:: {{qid}}] [remain:: {{remaining_appearances}}] {{due_date}} ^nb-{{local_block_id}}
-->
`;
}

export const DEFAULT_NOTEBOOK_TEMPLATE = defaultNotebookTemplate();

function oneLine(value: unknown): string {
  return String(value ?? "").replace(/\r?\n/g, " ").trim();
}

function tagText(tags: string[]): string {
  return tags.map((tag) => `#${tag.replace(/^#/, "").replace(/\s+/g, "-")}`).join(" ");
}

function paperLinks(state: NotebookState, paperId: string): PaperLink[] {
  return state.paper_links
    .filter((link) => link.paper_id === paperId)
    .sort((left, right) => left.order - right.order);
}

function questionMap(state: NotebookState): Map<string, Question> {
  return new Map(state.questions.map((question) => [question.qid, question]));
}

function cardMap(state: NotebookState): Map<string, Card> {
  return new Map(state.cards.map((card) => [card.qid, card]));
}

export function usesStructuredTemplate(template: string): boolean {
  return /(?:paper_id|local_block_id|qid::|mastered_entries|leech_count)/.test(template);
}

/** 模板中的契约示例只用于指导用户，不应进入生成后的 Markdown。 */
function stripTemplateGuides(template: string): string {
  return template.replace(/(?:<!--|&lt;!--)[\s\S]*?(?:-->|--&gt;)/g, (block) =>
    /契约|contract|单题|单条|계약/i.test(block) ? "" : block,
  );
}

function paperTemplateVars(
  paper: Paper,
  links: PaperLink[],
  activeCount: number,
  updatedAt = nowIso(),
): Record<string, string> {
  const paperLink = `[[${withoutMd(paper.path)}|${t("原卷")}]]`;
  const notebookLink = `[[${withoutMd(paper.nb_path)}|${t("随卷错题本")}]]`;
  return {
    paper_id: paper.id,
    title: oneLine(paper.title),
    paper_title: oneLine(paper.title),
    date: paper.created_at,
    paper_link: paperLink,
    notebook: notebookLink,
    notebook_link: notebookLink,
    notebook_title: `${oneLine(paper.title)}-${t("错题本")}`,
    total_count: String(links.length),
    question_count: String(links.length),
    wrong_count: String(activeCount),
    source_hash: paper.import_key || "",
    mistake_notebook_source: "true",
    updated_at: updatedAt,
  };
}

function structuredPaperMetadata(
  paper: Paper,
  question: Question,
  link: PaperLink,
): string {
  return [
    "<!-- mistake-notebook-question",
    `qid: ${question.qid}`,
    `paper_id: ${paper.id}`,
    `local_block_id: ${link.local_block_id}`,
    `order: ${link.order}`,
    `q_title: ${oneLine(question.title)}`,
    `q_type: ${question.type}`,
    `q_tags: ${question.tags.join(", ") || uncategorizedTag()}`,
    `stem: ${oneLine(question.stem) || "—"}`,
    `options: ${question.options.map(oneLine).join("；") || "—"}`,
    `answer: ${oneLine(question.answer) || "—"}`,
    `explain: ${oneLine(question.explain) || ""}`,
    "-->",
    `^${link.local_block_id}`,
  ].join("\n");
}

function structuredNotebookMetadata(
  paper: Paper,
  question: Question,
  link: PaperLink,
  card: Card,
  attemptCount: number,
): string {
  return [
    "<!-- mistake-notebook-review",
    `qid: ${question.qid}`,
    `paper_id: ${paper.id}`,
    `local_block_id: ${link.local_block_id}`,
    `q_title: ${oneLine(question.title)}`,
    `wrong_count: ${card.schedule.lapses}`,
    `total_attempts: ${attemptCount}`,
    `remaining_appearances: ${card.schedule.remaining_appearances}`,
    `due_date: ${card.schedule.due_date}`,
    `last_student_answer: ${displayAnswer(card.last_student_answer)}`,
    `status: ${statusText(card, todayString())}`,
    `is_leech: ${card.is_leech}`,
    "-->",
    `^nb-${link.local_block_id}`,
  ].join("\n");
}

/** 题目标题：同时用于页面小标题与兼容旧文件的标题链接锚点。 */
export function questionHeading(order: number, question: Question, locale = getLocale()): string {
  const title = oneLine(question.title).replace(/[[\]#|^]/g, " ").replace(/\s+/g, " ").trim() || tFor(locale, "未命名题目");
  return `Q${order} ${title}`;
}

/** 把读取到的模板里的 {{key}} 占位符替换为实际内容；未知占位符保持原样 */
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => (key in vars ? vars[key] : match));
}

/** 把旧的手动评分标记转换成用户可读的作答说明而不是“[独立勾错]” */
export function displayAnswer(value: string): string {
  const text = oneLine(value);
  if (!text) return "—";
  if (text === "[独立勾对]") return t("手动标记答对");
  if (text === "[独立勾错]") return t("手动标记答错");
  return text.replace(/^\[([^\]]*)\]$/, "$1") || text;
}

function statusText(card: Card, today: string): string {
  if (card.status === "mastered") return t("已掌握");
  if (card.status === "archived") return t("已归档");
  if (card.in_notebook) return t("待重做");
  return liveStatus(card, today) === "due" ? t("待巩固") : t("巩固中");
}

function answerCallout(question: Question): string[] {
  const lines = [`> [!answer]- ${t("答案与解析")}`, `> **${t("答案：")}** ${oneLine(question.answer) || "—"}`];
  const explain = oneLine(question.explain);
  if (explain) lines.push(`> **${t("解析：")}** ${explain}`);
  return lines;
}

function paperQuestionBlock(
  paper: Paper,
  question: Question,
  link: PaperLink,
  card: Card | undefined,
  structured: boolean,
  sourceStructured: boolean,
): string {
  const heading = questionHeading(link.order, question);
  const lines: string[] = [`## ${heading}`, "", oneLine(question.stem) || "—", ""];
  if (question.options.length) {
    lines.push(...choiceOptions(question.options).map(option => "- " + option.key + ". " + oneLine(option.text)), "");
  }
  const tags = tagText(question.tags);
  if (tags) lines.push(tags, "");
  lines.push(...answerCallout(question), "");
  if (structured) {
    lines.push(structuredPaperMetadata(paper, question, link), "");
  }
  if (card) {
    const target = sourceStructured ? `#^nb-${link.local_block_id}` : `#${heading}`;
    const viewLabel = t("查看 Q{order}", { order: link.order });
    lines.push(t("随卷错题本：{link}", { link: `[[${withoutMd(paper.nb_path)}${target}|${viewLabel}]]` }), "");
  }
  return lines.join("\n").trimEnd();
}

function notebookActiveBlock(
  paper: Paper,
  question: Question,
  link: PaperLink,
  card: Card,
  today: string,
  structured: boolean,
  sourceStructured: boolean,
  attemptCount: number,
): string {
  const heading = questionHeading(link.order, question);
  if (structured) {
    const target = `[[${withoutMd(paper.path)}${sourceStructured ? `#^${link.local_block_id}` : `#${heading}`}|${heading}]]`;
    return [
      `- [ ] ${target}`,
      `  - status:: ${statusText(card, today)}`,
      `  - ${t("题干：{stem}", { stem: oneLine(question.stem) || "—" })}`,
      `  - ${t("上次作答：{answer}", { answer: displayAnswer(card.last_student_answer) })}`,
      "",
      ...answerCallout(question),
      "",
      structuredNotebookMetadata(paper, question, link, card, attemptCount),
    ].join("\n");
  }
  const viewLabel = t("查看 Q{order}", { order: link.order });
  const lines: string[] = [
    `### ${heading}`,
    "",
    `- ${t("状态：{status}，已错 {lapses} 次", { status: statusText(card, today), lapses: card.schedule.lapses })}`,
    `- ${t("下次重做：{date}", { date: card.schedule.due_date })}`,
    `- ${t("题干：{stem}", { stem: oneLine(question.stem) || "—" })}`,
    `- ${t("上次作答：{answer}", { answer: displayAnswer(card.last_student_answer) })}`,
    "",
    ...answerCallout(question),
    "",
    t("原卷：{link}", { link: `[[${withoutMd(paper.path)}#${heading}|${viewLabel}]]` }),
  ];
  return lines.join("\n").trimEnd();
}

function notebookClearedBlock(
  paper: Paper,
  question: Question,
  link: PaperLink,
  card: Card,
  today: string,
  structured: boolean,
  sourceStructured: boolean,
  attemptCount: number,
): string {
  const heading = questionHeading(link.order, question);
  if (structured) {
    const target = `[[${withoutMd(paper.path)}${sourceStructured ? `#^${link.local_block_id}` : `#${heading}`}|${heading}]]`;
    return [
      `- [${card.status === "mastered" ? "x" : " "}] ${target}`,
      `  - status:: ${statusText(card, today)}`,
      structuredNotebookMetadata(paper, question, link, card, attemptCount),
    ].join("\n");
  }
  const viewLabel = t("查看 Q{order}", { order: link.order });
  const lines: string[] = [`### ${heading}`, "", `- ${t("状态：{status}", { status: statusText(card, today) })}`];
  if (card.status !== "mastered" && card.status !== "archived") {
    lines.push(`- ${t("下次复习：{date}", { date: card.schedule.due_date })}`);
  }
  lines.push("", t("原卷：{link}", { link: `[[${withoutMd(paper.path)}#${heading}|${viewLabel}]]` }));
  return lines.join("\n").trimEnd();
}

export function generatePaperMarkdown(
  state: NotebookState,
  paper: Paper,
  template: string = defaultPaperTemplate(),
  updatedAt = nowIso(),
): string {
  const questions = questionMap(state);
  const cards = cardMap(state);
  const structured = usesStructuredTemplate(template);
  const sourceStructured = paper.markdown_contract === "structured" || (paper.markdown_contract === undefined && structured);
  const links = paperLinks(state, paper.id);
  const activeCount = links.filter((link) => cards.get(link.qid)?.in_notebook).length;
  const blocks: string[] = [];
  for (const link of links) {
    const question = questions.get(link.qid);
    if (!question) continue;
    blocks.push(paperQuestionBlock(paper, question, link, cards.get(link.qid), structured, sourceStructured));
  }
  const content = fillTemplate(stripTemplateGuides(template), {
    ...paperTemplateVars(paper, links, activeCount, updatedAt),
    questions: blocks.length ? blocks.join("\n\n") : t("本卷暂无题目。"),
  });
  return `${content.trimEnd()}\n`;
}

function notebookTemplateWithIdentity(template: string): string {
  const text = stripBom(template).replace(/\r\n?/g, "\n");
  const header = text.match(/^---[ \t]*\n([\s\S]*?)^---[ \t]*$/m);
  const hasHeader = header?.index === 0;
  const fields = hasHeader ? header[1] : "";
  const missing = [
    ["paper_id", "paper_id"],
    ["source_paper", "paper_link"],
    ["source_hash", "source_hash"],
    ["mistake_notebook_source", "mistake_notebook_source"],
  ].filter(([key]) => !new RegExp(`^["']?${key}["']?\\s*:`, "m").test(fields))
    .map(([key, variable]) => `${key}: "{{${variable}}}"`);
  if (!missing.length) return text;
  const prefix = ["---", ...missing].join("\n") + "\n";
  return prefix + (hasHeader ? text.slice(text.indexOf("\n") + 1) : "---\n" + text);
}

export function generateNotebookMarkdown(
  state: NotebookState,
  paper: Paper,
  template: string = defaultNotebookTemplate(),
  updatedAt = nowIso(),
): string {
  const questions = questionMap(state);
  const cards = cardMap(state);
  const today = todayString();
  const structured = usesStructuredTemplate(template);
  const sourceStructured = paper.markdown_contract === "structured" || (paper.markdown_contract === undefined && structured);
  const linked = paperLinks(state, paper.id)
    .map((link) => ({ link, question: questions.get(link.qid), card: cards.get(link.qid) }))
    .filter((entry) => entry.question && entry.card);
  const active = linked.filter((entry) => entry.card?.in_notebook);
  const scheduled = linked.filter((entry) => entry.card?.status === "scheduled");
  const mastered = linked.filter((entry) => entry.card?.status === "mastered");
  const archived = linked.filter((entry) => entry.card?.status === "archived");
  const cleared = structured
    ? [...scheduled, ...archived]
    : linked.filter((entry) => entry.card && !entry.card.in_notebook);
  const attemptCount = new Map<string, number>();
  for (const attempt of state.attempts) attemptCount.set(attempt.qid, (attemptCount.get(attempt.qid) || 0) + 1);
  const activeBlocks = active.map(({ link, question, card }) =>
    notebookActiveBlock(
      paper,
      question as Question,
      link,
      card as Card,
      today,
      structured,
      sourceStructured,
      attemptCount.get((question as Question).qid) || 0,
    ),
  );
  const clearedBlocks = cleared.map(({ link, question, card }) =>
    notebookClearedBlock(
      paper,
      question as Question,
      link,
      card as Card,
      today,
      structured,
      sourceStructured,
      attemptCount.get((question as Question).qid) || 0,
    ),
  );
  const masteredBlocks = mastered.map(({ link, question, card }) =>
    notebookClearedBlock(
      paper,
      question as Question,
      link,
      card as Card,
      today,
      structured,
      sourceStructured,
      attemptCount.get((question as Question).qid) || 0,
    ),
  );
  const links = paperLinks(state, paper.id);
  const content = fillTemplate(stripTemplateGuides(notebookTemplateWithIdentity(template)), {
    ...paperTemplateVars(paper, links, active.length, updatedAt),
    active_count: String(active.length),
    cleared_count: String(structured ? scheduled.length : cleared.length),
    mastered_count: String(mastered.length),
    leech_count: String(active.filter(({ card }) => card?.is_leech).length),
    active_entries: activeBlocks.length ? activeBlocks.join("\n\n") : t("本卷当前没有待重做错题。"),
    cleared_entries: clearedBlocks.length ? clearedBlocks.join("\n\n") : t("暂无巩固中的题目。"),
    mastered_entries: masteredBlocks.length ? masteredBlocks.join("\n\n") : t("暂无已掌握题目。"),
  });
  return `${content.trimEnd()}\n`;
}

export interface PracticePackageEntry {
  question: Question;
  paper: Paper;
  link: PaperLink;
}

export interface PracticePackageInput {
  title: string;
  scope_label: string;
  generated_at: string;
  entries: PracticePackageEntry[];
  student_path: string;
  practice_id: string;
}

function practiceSourceLink(entry: PracticePackageEntry, index: number, v2: boolean, locale = getLocale()): string {
  const heading = questionHeading(entry.link.order, entry.question, locale);
  const sourceStructured = entry.paper.markdown_contract !== "heading" && entry.link.local_block_id;
  const target = sourceStructured ? `#^${entry.link.local_block_id}` : `#${heading}`;
  const href = v2 ? `#^mn-source-${practiceHeading(index)}` : withoutMd(entry.paper.path) + target;
  return `[[${href}|${entry.paper.title} Q${entry.link.order}]]`;
}

const QUESTION_SECTION_HEADINGS = new Set(["## 题目", "## Questions", "## 문제"]);
const PRE_SECTION_MARKER_RE = /^(\*\*(?:作答|我的作答|学生作答|Answer|My Answer|Student Answer|답안|내 답안|학생 답안)[：:]\*\*|- (?:题库ID：|Question ID: |문제 ID: )|#{2,6} P\d+)/;
const SOURCE_PREFIX_RE = /^- (?:来源：|Source: |출처: )/;
const TOPIC_PREFIX_RE = /^- (?:知识点：|Topics: |주제: )/;
const ANSWER_LINE_RE = /^\*\*(?:作答|我的作答|学生作答|Answer|My Answer|Student Answer|답안|내 답안|학생 답안)[：:]\*\*(.*)$/;
const ANSWER_MARKER_RE = /\*\*(?:作答|我的作答|学生作答|Answer|My Answer|Student Answer|답안|내 답안|학생 답안)[：:]\*\*/;

function matchesQidLine(line: string | undefined, qid: string): boolean {
  return line === `- 题库ID：\`${qid}\``
    || line === `- Question ID: \`${qid}\``
    || line === `- 문제 ID: \`${qid}\``;
}

function matchesSourceLine(line: string | undefined, source: string): boolean {
  return line === `- 来源：${source}`
    || line === `- Source: ${source}`
    || line === `- 출처: ${source}`;
}

function practiceBody(entry: PracticePackageEntry, index: number, withAnswer: boolean, v2 = false, locale = getLocale()): string {
  const tf = (key: Parameters<typeof tFor>[1], params?: Record<string, string | number>) => tFor(locale, key, params);
  const lines = [
    `### ${practiceHeading(index)} ${oneLine(entry.question.title) || tf("未命名题目")}`,
    "",
    `- ${tf("题库ID：")}\`${entry.question.qid}\``,
    `- ${tf("来源：")}${withAnswer ? practiceSourceLink(entry, index, v2, locale) : `${oneLine(entry.paper.title)} Q${entry.link.order}`}`,
  ];
  const tags = tagText(entry.question.tags);
  if (tags) lines.push(`- ${tf("知识点：")}${tags}`);
  lines.push("", oneLine(entry.question.stem) || "—", "");
  if (entry.question.options.length) {
    lines.push(...choiceOptions(entry.question.options).map(option => `- ${option.key}. ${oneLine(option.text)}`), "");
  }
  if (withAnswer) {
    lines.push(`**${tf("答案：")}** ${oneLine(entry.question.answer) || "—"}`);
    const explain = oneLine(entry.question.explain);
    if (explain) lines.push("", `**${tf("解析：")}** ${explain}`);
  } else {
    lines.push(`**${tf("作答：")}** ______`);
  }
  return lines.join("\n").trimEnd();
}

/** 题号和题库 ID 必须同时吻合。复用生成器核对题干、选项和顺序。 */
export function readPracticeAnswers(student: string, rows: ReturnType<typeof practiceRows>): Map<string, string> {
  const text = stripBom(student).replace(/\r\n?/g, "\n");
  const lines = text.trimEnd().split("\n");
  let cursor = lines.findIndex(line => QUESTION_SECTION_HEADINGS.has(line));
  if (cursor < 0 || lines.slice(0, cursor).some(line => PRE_SECTION_MARKER_RE.test(line))) {
    throw new Error(t("请核对重练卷的题目起始位置"));
  }
  cursor++;
  const answers = new Map<string, string>();
  rows.forEach(({ heading, item, entry, problem }, index) => {
    const invalid = () => new Error(t("{heading} 题号、题库 ID、来源、题目内容或作答行不匹配，请核对重练卷", { heading }));
    if (lines[cursor++] !== "" || !lines[cursor++]?.startsWith("### " + heading + " ")
      || lines[cursor++] !== "" || !matchesQidLine(lines[cursor++], item.qid)) throw invalid();
    if (problem) {
      // 失效题只核对块结构。题干本身可能形似标题，不能按标题搜索下一题。
      if (!SOURCE_PREFIX_RE.test(lines[cursor++] ?? "")) throw invalid();
      if (TOPIC_PREFIX_RE.test(lines[cursor] ?? "")) cursor++;
      if (lines[cursor++] !== "" || !lines[cursor++] || lines[cursor++] !== "") throw invalid();
      if (lines[cursor]?.startsWith("- ")) {
        while (/^- [A-Z]\. /.test(lines[cursor])) cursor++;
        if (lines[cursor++] !== "") throw invalid();
      }
    } else {
      const expected = practiceBody(entry, index, false).split("\n");
      const expectedSource = `${oneLine(entry.paper.title)} Q${entry.link.order}`;
      if (!matchesSourceLine(lines[cursor++], expectedSource)) throw invalid();
      if (TOPIC_PREFIX_RE.test(lines[cursor] ?? "")) cursor++;
      const bodyStart = TOPIC_PREFIX_RE.test(expected[4] ?? "") ? 5 : 4;
      for (const line of expected.slice(bodyStart, -1)) {
        if (lines[cursor++] !== line) throw invalid();
      }
    }
    const match = ANSWER_LINE_RE.exec(lines[cursor++] ?? "");
    if (!match || ANSWER_MARKER_RE.test(match[1])) throw invalid();
    const value = match[1].trim();
    answers.set(item.qid, problem || value === "______" ? "" : value);
  });
  if (cursor !== lines.length) throw new Error(t("{heading} 出现额外内容，请核对重练卷", { heading: practiceHeading(rows.length) }));
  return answers;
}

export function generatePracticePackageMarkdown(input: PracticePackageInput, legacy = false, locale = getLocale()): {
  student: string;
  answers: string;
} {
  const tf = (key: Parameters<typeof tFor>[1], params?: Record<string, string | number>) => tFor(locale, key, params);
  if (!input.entries.length) throw new Error(tf("没有可导出的题目"));
  const common = {
    schema: legacy ? "mistake-notebook-practice-v1" : "mistake-notebook-practice-v2",
    ...(legacy ? {} : { practice_id: input.practice_id }),
    title: oneLine(input.title),
    date: dayKey(input.generated_at),
    generated_at: input.generated_at,
    scope_label: oneLine(input.scope_label),
    question_count: input.entries.length,
    tags: [],
  };
  const frontmatter = (kind: string) => Object.entries({ ...common, kind })
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
  const studentBlocks = input.entries.map((entry, index) => practiceBody(entry, index, false, false, locale));
  const answerBlocks = input.entries.map((entry, index) => practiceBody(entry, index, true, !legacy, locale));
  const sourceLink = legacy
    ? `[[${withoutMd(input.student_path)}|${tf("学生卷")}]]`
    : `[[#^mn-student|${tf("重练卷")}]]`;
  return {
    student: [
      "---", frontmatter("student_paper"), "---", "",
      `# ${oneLine(input.title)}`, "",
      tf("范围：{scope} | 共 **{count}** 题", { scope: oneLine(input.scope_label), count: input.entries.length }), "",
      legacy ? tf("按顺序作答；答案和解析在答案解析卷中。") : tf("请按顺序作答，完成后用重练解析卷核对答案。"), "",
      `## ${tf("题目")}`, "",
      studentBlocks.join("\n\n"),
    ].join("\n").trimEnd() + "\n",
    answers: [
      "---", frontmatter("answer_key"), "---", "",
      `# ${oneLine(input.title)} ${legacy ? tf("答案解析") : tf("重练解析卷")}`, "",
      tf("范围：{scope} | 共 **{count}** 题 | {link}", { scope: oneLine(input.scope_label), count: input.entries.length, link: sourceLink }), "",
      `## ${tf("答案与解析")}`, "",
      answerBlocks.join("\n\n"),
    ].join("\n").trimEnd() + "\n",
  };
}
