import type { ParsedQuestion, ParseResult, QuestionType } from "../types";
import { t, uncategorizedTag } from "../i18n";

const ANSWER_LINE_RE = /^>\s*\*\*(?:答案|Answer|정답)[：:]?\*\*[：:]?\s*(.*)$/i;
const EXPLAIN_LINE_RE = /^>\s*\*\*(?:解析|Explanation|해설)[：:]?\*\*[：:]?\s*(.*)$/i;
const NOTEBOOK_LINK_RE = /^(?:随卷错题本|Mistake Notebook|오답 노트)[：:]/i;

function stemHasBlank(stem: string): boolean {
  return /_{2,}|＿{2,}|\(\s*\)|（\s*）/.test(stem);
}

export function inferType(stem: string, options: string[], answer: string): QuestionType {
  if (options.length >= 2) return "single_choice";
  // 题干含填空横线时，即使答案是单个英文单词也优先视为填空；无横线的单词提示才判为拼写。
  const hasBlank = stemHasBlank(stem);
  const trimmed = answer.trim();
  if (!hasBlank && (/[\r\n]/.test(trimmed) || trimmed.length > 40)) return "subjective";
  if (!hasBlank && /^[a-z]+$/i.test(trimmed)) return "spelling";
  return "fill_blank";
}

// 题型未显式给出、答案非空、题干没有空位且推断为填空时，标记为待确认题型。
function markUnresolved(item: ParsedQuestion, explicit: boolean): ParsedQuestion {
  if (!explicit && item.answer.trim() && !stemHasBlank(item.stem) && item.type === "fill_blank") {
    return { ...item, type_unresolved: true };
  }
  return item;
}

function parseTags(value: unknown): string[] {
  const tags = Array.isArray(value) ? value : String(value ?? "").split(/[,，]/);
  const cleaned = tags.map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean);
  return cleaned.length ? [...new Set(cleaned)] : [uncategorizedTag()];
}

function parseOptions(value: unknown): string[] {
  const options = Array.isArray(value) ? value : String(value ?? "").split(/[;；]/);
  return options.map((option) => String(option).trim()).filter(Boolean);
}

function isQuestionType(value: unknown): value is QuestionType {
  return value === "single_choice" || value === "fill_blank" || value === "spelling" || value === "subjective";
}

function normalizeType(value: unknown, stem: string, options: string[], answer: string): QuestionType {
  return isQuestionType(value) ? value : inferType(stem, options, answer);
}

function markdownTags(line: string): string[] {
  return parseTags(line.match(/#[^\s#]+/g) || []);
}

function markdownField(line: string, pattern: RegExp): string {
  const match = line.match(pattern);
  return match?.[1]?.trim() || "";
}

function isMarkdownMetadataLine(line: string): boolean {
  return /^-?\s*(?:qid|paper_id|local_block_id|type|tags|stem|options|answer|explain|status|wrong_count|total_attempts|remaining_appearances|due_date|last_student_answer)::/.test(line)
    || /^\^\S+/.test(line);
}

function parseMarkdownInput(text: string): ParseResult {
  let fence = "";
  const lines = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&lt;!--[\s\S]*?--&gt;/g, "")
    .split("\n")
    .filter(line => {
      const marker = line.trim().match(/^(`{3,}|~{3,})/u)?.[1];
      if (fence) {
        if (marker?.startsWith(fence) && line.trim() === marker) fence = "";
        return false;
      }
      if (marker) fence = marker;
      return !marker;
    });
  const headingPattern = /^(#{2,4})\s+Q(\d+)\s+(.+?)\s*$/i;
  const starts: Array<{ line: number; order: number; title: string }> = [];
  lines.forEach((rawLine, line) => {
    const match = rawLine.trim().match(headingPattern);
    if (match) starts.push({ line, order: Number(match[2]), title: match[3].trim() });
  });
  if (!starts.length) return { items: [], format: "MARKDOWN", error: t("没有找到 Q1 / Q2 形式的题目标题"), warnings: [] };

  const warnings: string[] = [];
  const items: ParsedQuestion[] = [];
  starts.forEach((entry, index) => {
    const end = starts[index + 1]?.line ?? lines.length;
    const block = lines.slice(entry.line + 1, end).map((line) => line.trim());
    const answerIndex = block.findIndex((line) => ANSWER_LINE_RE.test(line));
    const explainIndex = block.findIndex((line) => EXPLAIN_LINE_RE.test(line));
    const answer = answerIndex >= 0 ? markdownField(block[answerIndex], ANSWER_LINE_RE) : "";
    const explanation: string[] = [];
    if (explainIndex >= 0) {
      explanation.push(markdownField(block[explainIndex], EXPLAIN_LINE_RE));
      for (const line of block.slice(explainIndex + 1)) {
        if (!line.startsWith(">") || /^>\s*(?:\*\*(?:答案|Answer|정답)|\[!)/i.test(line)) break;
        explanation.push(line.replace(/^>\s*/, ""));
      }
    }
    const explain = explanation.join("\n").trim();
    const optionLines = block.filter((line) => /^[-*]\s+[A-ZＡ-Ｚａ-ｚ][.、．:：)）]\s*/i.test(line));
    const options = optionLines.map((line) => line.replace(/^[-*]\s+/, "").trim());
    const tagLine = block.find((line) => /(?:^|\s)#[^\s#]+/.test(line) && !line.startsWith(">"));
    const tags = tagLine ? markdownTags(tagLine) : [uncategorizedTag()];
    const stop = [answerIndex, explainIndex].filter((value) => value >= 0).sort((left, right) => left - right)[0] ?? block.length;
    const stemLines = block
      .slice(0, stop)
      .filter((line) => line && !isMarkdownMetadataLine(line) && !/^>\s*\[!answer\]/i.test(line) && !/^[-*]\s+[A-ZＡ-Ｚａ-ｚ][.、．:：)）]\s*/i.test(line) && !/(?:^|\s)#[^\s#]+/.test(line) && !NOTEBOOK_LINK_RE.test(line));
    const stem = stemLines.join(" ").trim();
    if (!stem) warnings.push(t("Q{order} 缺少题干", { order: entry.order }));
    if (!answer) warnings.push(t("Q{order} 缺少标准答案", { order: entry.order }));
    items.push(markUnresolved({
      order: entry.order || index + 1,
      stem: stem || entry.title,
      options,
      type: inferType(stem || entry.title, options, answer),
      answer,
      student_answer: "",
      explain,
      tags,
    }, false));
  });
  return { items, format: "MARKDOWN", error: null, warnings };
}

export function parseBatchInput(raw: string): ParseResult {
  const text = String(raw || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return { items: [], format: "empty", error: null, warnings: [] };

  if (/(^|\n)#{2,4}\s+Q\d+\s+/i.test(text)) return parseMarkdownInput(text);

  if (text.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error(t("JSON 顶层必须是数组"));
      const warnings: string[] = [];
      const items: ParsedQuestion[] = [];
      parsed.forEach((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          warnings.push(t("第 {index} 项不是对象，已跳过", { index: index + 1 }));
          return;
        }
        const value = entry as Record<string, unknown>;
        const stem = String(value.stem ?? "").trim();
        if (!stem) {
          warnings.push(t("第 {index} 项缺少题干，已跳过", { index: index + 1 }));
          return;
        }
        const options = parseOptions(value.options);
        const answer = String(value.answer ?? "").trim();
        if (!answer) warnings.push(t("第 {index} 项缺少标准答案", { index: index + 1 }));
        const explicit = isQuestionType(value.type);
        items.push(markUnresolved({
          order: items.length + 1,
          stem,
          options,
          type: normalizeType(value.type, stem, options, answer),
          answer,
          student_answer: String(value.student_answer ?? "").trim(),
          explain: String(value.explain ?? "").trim(),
          tags: parseTags(value.tags),
        }, explicit));
      });
      return { items, format: "JSON", error: null, warnings };
    } catch (error) {
      return {
        items: [],
        format: "JSON",
        error: error instanceof SyntaxError ? t("JSON 格式有误，请检查括号、引号和逗号") : String(error),
        warnings: [],
      };
    }
  }

  const warnings: string[] = [];
  const items: ParsedQuestion[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  lines.forEach((rawLine, lineIndex) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) return;
    const parts = line.split("|").map((part) => part.trim());
    if (parts.length > 6) {
      warnings.push(t("第 {line} 行超过 6 列，已跳过。多个填空答案请用中文逗号分隔或改用 JSON", { line: lineIndex + 1 }));
      return;
    }
    if (parts.length < 3) {
      warnings.push(t("第 {line} 行少于 3 列，已跳过", { line: lineIndex + 1 }));
      return;
    }
    const [stem, optionText = "", answer = "", studentAnswer = "", explain = "", tagText = ""] = parts;
    if (!stem) {
      warnings.push(t("第 {line} 行缺少题干，已跳过", { line: lineIndex + 1 }));
      return;
    }
    if (!answer) warnings.push(t("第 {line} 行缺少标准答案", { line: lineIndex + 1 }));
    const options = parseOptions(optionText);
    items.push(markUnresolved({
      order: items.length + 1,
      stem,
      options,
      type: inferType(stem, options, answer),
      answer,
      student_answer: studentAnswer,
      explain,
      tags: parseTags(tagText),
    }, false));
  });
  return { items, format: "PIPE", error: null, warnings };
}
