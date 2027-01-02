import type { NotebookState, Question } from "../types";
import { questionInTopic } from "./knowledge-learning";

// 常见文档扩展名，用于判断链接地址
const linkExt = "(?:png|jpe?g|gif|svg|webp|bmp|md|pdf|txt|tex|mp[34]|html?|docx?|xlsx?|pptx|csv|canvas|zip|rar|7z|tar|t?gz|wav|flac|ogg|avi|mkv|mov|webm|json|xml|ya?ml|toml|ini|log|db|sqlite|js|jsx|ts|tsx|py|ipynb|sh|css|sql)";

/** 链接地址带协议（协议名至少 2 个字符）或以常见文件扩展名结尾；允许 <...> 包裹、引号或括号标题、#锚点。 */
function isLinkAddress(target: string): boolean {
  const address = target.trim()
    .replace(/\s+(?:"[^"]*"|'[^']*'|\([^()]*\))$/, "")
    .replace(/^<(.*)>$/s, "$1")
    .replace(/#[^#]*$/, "")
    .replace(/\?[^\s#]*$/, "");
  return /^[A-Za-z][A-Za-z0-9+.-]+:\S/.test(address) || new RegExp(`\\.${linkExt}$`, "i").test(address);
}

/** 发给 AI 前只去掉图片、[[双链]] 语法、带协议或文件扩展名的链接地址，以及勾错/勾对标记。正文、公式和代码原样保留，手写的路径不处理。 */
function sanitizeGuideText(input: string): string {
  const codeBlocks: string[] = [];
  const prose = input.replace(
    /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`/g,
    (block) => `\u0000${codeBlocks.push(block) - 1}\u0000`,
  );
  const cleaned = prose
    // 图片与嵌入资源
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/<(?:img|audio|video|source|embed|iframe|object|link)\b[^>]*\b(?:srcset|src|href|data)\s*=[^>]*>/gi, "")
    // 紧跟字母数字、指向文件的别名双链也按双链处理
    .replace(/(?<=[A-Za-z0-9_])\[\[([^[\]|]*)\|([^[\]]*)\]\]/g, (whole: string, target: string, alias: string) =>
      (target.includes("/") || target.toLowerCase().endsWith(".md")) && alias.trim() !== "" ? alias.trim() : whole
    )
    // 双链保留别名或文件名；含逗号的是数学写法，紧跟标识符的是下标（如 x[[1]]）
    .replace(/(?<![A-Za-z0-9_])\[\[([^[\]]*)\]\]/g, (whole: string, inner: string) => {
      const [target, alias] = inner.split("|");
      if (alias?.trim()) return alias.trim();
      if (target.includes(",")) return whole;
      if (/^[\d\s()+.,\-*/^]+$/.test(target)) return whole;
      return (target.split("/").pop() ?? "").replace(/(.)#.*$/, "$1").replace(/\.md$/i, "");
    })
    // 链接地址带协议或扩展名时只保留链接文字
    .replace(/<a\s[^>]*?href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (whole: string, href: string, label: string) => (isLinkAddress(href) ? label : whole))
    .replace(/\[((?:[^[\]]|\[[^[\]]*\])*)\]\(((?:[^()]|\([^()]*\))*)\)/g,
      (whole: string, label: string, target: string, offset: number, text: string) => {
        const previous = offset > 0 ? text[offset - 1] : "";
        if (/[A-Za-z0-9_\]]/.test(previous) && !/^[A-Za-z][A-Za-z0-9+.-]+:/.test(target)) return whole;
        return isLinkAddress(target) ? label : whole;
      })
    // 引用式链接定义行
    .replace(/^\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|[^\s<]+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t\r]*$/gm,
      (whole: string, target: string) => (isLinkAddress(target) ? "" : whole))
    // 正文里的裸网址（Obsidian 会自动识别为链接）
    .replace(/<(?:[A-Za-z][\w+.-]*:\/\/|mailto:)[^<>\s]*>/g, "")
    .replace(/<?\b(?:[A-Za-z][\w+.-]*:\/\/|mailto:)(?:\[[^\]\s]*\]|[^\s<>"'`()（）[\]，。、；！？：“”‘’《》「」])[^\s<>"'`()（）[\]，。、；！？：“”‘’《》「」]*>?/g, "")
    .replace(/\[(?:独立勾错|独立勾对|勾错|勾对)\]/g, "");
  return cleaned.replace(/\u0000(\d+)\u0000/g, (_whole: string, index: string) => codeBlocks[Number(index)]);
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

/** 将 AI 生成的讲解与避坑总结安全追加到知识点笔记末尾：完整保留原有字节；新标题降级到 ### 及以下；与既有同类章节（含旧格式跨日期，忽略代码块内标题，且允许用户在讲解正下方隔一个换行接批注）一致时不重复追加。 */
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
    // 比较两侧都忽略行尾空格（含行尾两个空格的 Markdown 换行）；但讲解只是旧章节某行的部分前缀时仍追加
    const norm = (text: string) => text.replace(/[ \t]+(?=\n|$)/g, "");
    const restN = norm(lines.slice(i + 1).join("\n").trimStart());
    if ([raw, body].some(text => { const t = norm(text); return restN === t || restN.startsWith(t + "\n"); })) return existing;
  }
  return `${existing}${existing ? "\n\n" : ""}## ${heading}（${date}）\n\n${body}\n`;
}
