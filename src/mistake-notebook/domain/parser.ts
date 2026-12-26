import type { ParsedQuestion, ParseResult, QuestionType } from "../types";

export function inferType(stem: string, options: string[], answer: string): QuestionType {
  if (options.length >= 2) return "single_choice";
  // 题干含填空横线时，即使答案是单个英文单词也优先视为填空；无横线的单词提示才判为拼写。
  const hasBlank = /_{2,}|＿{2,}|\(\s*\)|（\s*）/.test(stem);
  if (!hasBlank && /^[a-z]+$/i.test(answer.trim())) return "spelling";
  return "fill_blank";
}

function parseTags(value: unknown): string[] {
  const tags = Array.isArray(value) ? value : String(value ?? "").split(/[,，]/);
  const cleaned = tags.map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean);
  return cleaned.length ? [...new Set(cleaned)] : ["未分类"];
}

function parseOptions(value: unknown): string[] {
  const options = Array.isArray(value) ? value : String(value ?? "").split(/[;；]/);
  return options.map((option) => String(option).trim()).filter(Boolean);
}

function normalizeType(value: unknown, stem: string, options: string[], answer: string): QuestionType {
  return value === "single_choice" || value === "fill_blank" || value === "spelling"
    ? value
    : inferType(stem, options, answer);
}

function markdownTags(line: string): string[] {
  return parseTags(line.match(/#[^\s#]+/g) || []);
}

function markdownAnswer(line: string, label: string): string {
  const match = line.match(new RegExp(`^>\\s*\\*\\*${label}：?\\*\\*\\s*(.*)$`));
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
  if (!starts.length) return { items: [], format: "MARKDOWN", error: "没有找到 Q1 / Q2 形式的题目标题", warnings: [] };

  const warnings: string[] = [];
  const items: ParsedQuestion[] = [];
  starts.forEach((entry, index) => {
    const end = starts[index + 1]?.line ?? lines.length;
    const block = lines.slice(entry.line + 1, end).map((line) => line.trim());
    const answerIndex = block.findIndex((line) => /^>\s*\*\*答案：?\*\*/.test(line));
    const explainIndex = block.findIndex((line) => /^>\s*\*\*解析：?\*\*/.test(line));
    const answer = answerIndex >= 0 ? markdownAnswer(block[answerIndex], "答案") : "";
    const explanation: string[] = [];
    if (explainIndex >= 0) {
      explanation.push(markdownAnswer(block[explainIndex], "解析"));
      for (const line of block.slice(explainIndex + 1)) {
        if (!line.startsWith(">") || /^>\s*(?:\*\*答案|\[!)/.test(line)) break;
        explanation.push(line.replace(/^>\s*/, ""));
      }
    }
    const explain = explanation.join("\n").trim();
    const optionLines = block.filter((line) => /^[-*]\s+[A-ZＡ-Ｚａ-ｚ][.、．:：)）]\s*/i.test(line));
    const options = optionLines.map((line) => line.replace(/^[-*]\s+/, "").trim());
    const tagLine = block.find((line) => /(?:^|\s)#[^\s#]+/.test(line) && !line.startsWith(">"));
    const tags = tagLine ? markdownTags(tagLine) : ["未分类"];
    const stop = [answerIndex, explainIndex].filter((value) => value >= 0).sort((left, right) => left - right)[0] ?? block.length;
    const stemLines = block
      .slice(0, stop)
      .filter((line) => line && !isMarkdownMetadataLine(line) && !/^>\s*\[!answer\]/i.test(line) && !/^[-*]\s+[A-ZＡ-Ｚａ-ｚ][.、．:：)）]\s*/i.test(line) && !/(?:^|\s)#[^\s#]+/.test(line) && !/^随卷错题本：/.test(line));
    const stem = stemLines.join(" ").trim();
    if (!stem) warnings.push(`Q${entry.order} 缺少题干`);
    if (!answer) warnings.push(`Q${entry.order} 缺少标准答案`);
    items.push({
      order: entry.order || index + 1,
      stem: stem || entry.title,
      options,
      type: inferType(stem || entry.title, options, answer),
      answer,
      student_answer: "",
      explain,
      tags,
    });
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
      if (!Array.isArray(parsed)) throw new Error("JSON 顶层必须是数组");
      const warnings: string[] = [];
      const items: ParsedQuestion[] = [];
      parsed.forEach((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          warnings.push(`第 ${index + 1} 项不是对象，已跳过`);
          return;
        }
        const value = entry as Record<string, unknown>;
        const stem = String(value.stem ?? "").trim();
        if (!stem) {
          warnings.push(`第 ${index + 1} 项缺少题干，已跳过`);
          return;
        }
        const options = parseOptions(value.options);
        const answer = String(value.answer ?? "").trim();
        if (!answer) warnings.push(`第 ${index + 1} 项缺少标准答案`);
        items.push({
          order: items.length + 1,
          stem,
          options,
          type: normalizeType(value.type, stem, options, answer),
          answer,
          student_answer: String(value.student_answer ?? "").trim(),
          explain: String(value.explain ?? "").trim(),
          tags: parseTags(value.tags),
        });
      });
      return { items, format: "JSON", error: null, warnings };
    } catch (error) {
      return {
        items: [],
        format: "JSON",
        error: error instanceof SyntaxError ? "JSON 格式有误，请检查括号、引号和逗号" : String(error),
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
      warnings.push("第 " + (lineIndex + 1) + " 行超过 6 列，已跳过。多个填空答案请用中文逗号分隔或改用 JSON");
      return;
    }
    if (parts.length < 3) {
      warnings.push(`第 ${lineIndex + 1} 行少于 3 列，已跳过`);
      return;
    }
    const [stem, optionText = "", answer = "", studentAnswer = "", explain = "", tagText = ""] = parts;
    if (!stem) {
      warnings.push(`第 ${lineIndex + 1} 行缺少题干，已跳过`);
      return;
    }
    if (!answer) warnings.push(`第 ${lineIndex + 1} 行缺少标准答案`);
    const options = parseOptions(optionText);
    items.push({
      order: items.length + 1,
      stem,
      options,
      type: inferType(stem, options, answer),
      answer,
      student_answer: studentAnswer,
      explain,
      tags: parseTags(tagText),
    });
  });
  return { items, format: "PIPE", error: null, warnings };
}
