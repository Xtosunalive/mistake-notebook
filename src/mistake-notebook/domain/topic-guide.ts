import type { NotebookState, Question } from "../types";
import { questionInTopic } from "./knowledge-learning";

/** 清理可能泄露本地路径、URL 或内部标记的文本：原始 HTML 资源标签、图片、wiki/markdown 链接路径、任意 scheme:// URL（本地 scheme 目录段可含空格，网络 URL 吃掉整个地址）、绝对本地路径（目录段可含空格）、带扩展名的库内相对路径、独立勾错/勾对标记。 */
function sanitizeGuideText(input: string): string {
  // 路径单段：排除空白、"/"、中英文标点、括号、引号（含中文引号）、<>、|、冒号，路径遇到这些字符即结束
  const pathSeg = "[^\\s/()（）<>|:\"'\u201c\u201d\u2018\u2019\\[\\]{}，。、；！？：]";
  // 本地 scheme 单段：同上但允许 ":"（避免最后一段在 ":" 处残留，如 obsidian://v/note:123）
  const localSeg = "[^\\s/()（）<>|\"'\u201c\u201d\u2018\u2019\\[\\]{}，。、；！？]";
  // 目录段：允许“单个空格分隔的多个词”（如 My Vault、私人 笔记）；空格与段内字符互斥，不会指数回溯
  const dirSeg = `${pathSeg}+(?: ${pathSeg}+)*`;
  // 网络 URL 段：只在空白、中文标点、括号、引号、<>、[]、| 处结束（允许 / : ? = & % # . , 等），吃掉整个地址
  const urlSeg = "[^\\s()（）<>|\"'\u201c\u201d\u2018\u2019\\[\\]，。、；！？：]";
  const g = (body: string) => new RegExp(body, "g");
  return input
    // 原始 HTML 资源标签：<a> 保留链接文字，img/iframe/object/link 等资源标签整体删除
    .replace(/<a\s[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/<(?:img|audio|video|source|embed|iframe|object|link)\b[^>]*>/gi, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^\]]*)\]\]/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    // 本地资源 scheme（file/app/obsidian）：目录段允许含空格，最后一段允许 ":"（覆盖 file:///Users/me/中文 目录/a.md）
    .replace(g(`\\b(?:file|app|obsidian):\\/\\/(?:(?:${dirSeg}\\/)*${localSeg}+)`), "")
    // 其他任意 scheme://（如 https、http）：匹配整个地址直到空白/中文标点等结束符，不残留路径/端口/查询串
    .replace(g(`\\b[A-Za-z][\\w+.-]*:\\/\\/${urlSeg}+`), "")
    // 绝对 POSIX 路径：前一个字符不是 ASCII 字母数字下划线即删除（覆盖行首/空白/中文/中文标点/括号各情形；目录段可含空格）
    .replace(g(`(?<![A-Za-z0-9_])\\/(?:Users|home|var|tmp|mnt|opt|private)\\/(?:(?:${dirSeg}\\/)*${pathSeg}+)`), "")
    // 盘符路径（C:\... 或 C:/...），同样支持含空格目录段
    .replace(g(`(?<![A-Za-z0-9_])[A-Za-z]:[\\\\/](?:(?:${dirSeg}[\\\\/])*${pathSeg}+)`), "")
    // 正文里带扩展名的库内相对路径（如 attachments/secret.jpg、私人/日记.md、첨부/사진.png；不影响 1/2、km/h、数学/二次函数 等无扩展名斜杠用法）
    .replace(g(`(?<![\\w./])(?:${pathSeg}+\\/)+${pathSeg}+\\.(?:png|jpe?g|gif|svg|webp|bmp|md|pdf|txt|mp[34])(?![A-Za-z0-9])`), "")
    .replace(/\[(?:独立勾错|独立勾对|勾错|勾对)\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** 基于当前知识点下有错误作答的题目构造 AI 讲解与避坑总结 Prompt；不发送错答、错因或内部标记。 */
export function buildTopicGuidePrompt(
  state: NotebookState,
  tag: string,
  locale: "zh" | "en" | "ko" = "zh",
): { prompt: string; questionCount: number } {
  if (!tag.trim()) return { prompt: "", questionCount: 0 };
  const wrongQids = new Set<string>();
  for (const attempt of state.attempts) {
    if (attempt.is_correct) continue;
    wrongQids.add(attempt.qid);
  }
  const dedupedByQid = new Map<string, Question>();
  for (const question of state.questions) {
    if (!questionInTopic(question, tag) || !wrongQids.has(question.qid)) continue;
    const prev = dedupedByQid.get(question.qid);
    if (!prev || question.question_no < prev.question_no) dedupedByQid.set(question.qid, question);
  }
  const ordered = [...dedupedByQid.values()]
    .sort((left, right) => left.question_no - right.question_no)
    .slice(0, 12);
  if (!ordered.length) return { prompt: "", questionCount: 0 };
  const samples = ordered.map((question, index) => {
    const lines = [
      `${index + 1}. Stem: ${sanitizeGuideText(question.stem)}`,
      question.options.length ? `   Options: ${question.options.map((option) => sanitizeGuideText(option)).join(" | ")}` : "",
      `   Answer: ${sanitizeGuideText(question.answer)}`,
      question.explain ? `   Explanation: ${sanitizeGuideText(question.explain)}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  }).join("\n\n");
  const langInstruction = locale === "en"
    ? "Write in concise, clear English Markdown."
    : locale === "ko"
      ? "간결하고 명확한 한국어 Markdown으로 작성하세요."
      : "请用简洁清晰的中文 Markdown 输出。";
  const prompt = [
    `Topic: ${sanitizeGuideText(tag)}`,
    langInstruction,
    "Below are questions in this topic that the learner answered incorrectly at least once. Only stems, options, answers and explanations are provided.",
    "Produce a study guide with 3 sections:",
    "1. Core Concept (key rule / mental model)",
    "2. Common Pitfalls (summarize typical mistakes learners make with this topic in general; do not assume or speculate about the learner's specific errors)",
    "3. Step-by-Step Checklist (short repeatable steps when solving similar problems)",
    "Do not invent unrelated topics. Do not mention any wrong answers, error causes or internal markers. Keep it practical and concise.",
    "",
    samples,
  ].join("\n");
  return { prompt, questionCount: ordered.length };
}

/** 将 AI 生成的讲解与避坑总结安全追加到知识点笔记末尾：完整保留原有字节；新标题降级到 ### 及以下；与既有同类章节（含旧格式跨日期，忽略代码块内标题）完全一致时不重复追加。 */
export function appendGuideToNote(existing: string, guide: string, date: string, heading = "AI 错题讲解与避坑总结"): string {
  const raw = guide.replace(/\r\n?/g, "\n").trim();
  if (!raw) return existing;
  const downgraded: string[] = [];
  let fence = false;
  for (const line of raw.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    downgraded.push(!fence && /^#{1,2}\s/.test(line) ? line.replace(/^#+/, "###") : line);
  }
  const body = downgraded.join("\n").trim();
  const normalized = existing.replace(/\r\n?/g, "\n");
  const headingPattern = /^## (AI 错题讲解与避坑总结|AI Mistake Guide & Pitfalls|AI 오답 해설 및 주의점)（\d{4}-\d{2}-\d{2}）$/;
  const lines = normalized.split("\n");
  let outerFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      outerFence = !outerFence;
      continue;
    }
    if (outerFence || !headingPattern.test(line)) continue;
    const rest = lines.slice(i + 1).join("\n").trimStart();
    if ([raw, body].some(text => rest.trimEnd() === text || rest.startsWith(text + "\n\n"))) return existing;
  }
  return `${existing}${existing ? "\n\n" : ""}## ${heading}（${date}）\n\n${body}\n`;
}
