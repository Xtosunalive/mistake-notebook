import type { NotebookState, Question } from "../types";
import { questionInTopic } from "./knowledge-learning";

/** 从库内文件路径列表解析 wiki 链接目标：能对应库内文件（完整路径或后缀路径，.md 可省略）时返回不含目录与 .md 的文件名，否则返回 null。 */
function resolveVaultFileName(target: string, vaultPaths: string[]): string | null {
  if (!target) return null;
  const candidates = new Set([target]);
  if (!/\.[A-Za-z0-9]{1,5}$/.test(target)) candidates.add(`${target}.md`);
  for (const path of vaultPaths) {
    for (const candidate of candidates) {
      if (path === candidate || path.endsWith(`/${candidate}`)) {
        return (path.split("/").pop() ?? "").replace(/\.md$/i, "");
      }
    }
  }
  return null;
}

/** 清理可能泄露本地路径、URL 或内部标记的文本：原始 HTML 资源标签、图片、markdown 链接路径（保留链接文字）、wiki 链接（按别名/库内文件名输出或整体保留）、库内实际文件路径（含后缀路径）、任意 scheme:// URL（本地 scheme 目录段可含空格，网络 URL 吃掉整个地址）、已知根目录绝对路径、其他多级绝对路径（含 ~/）、Windows 盘符/UNC 路径、带扩展名的库内相对路径、独立勾错/勾对标记。 */
function sanitizeGuideText(input: string, vaultPaths: string[] = []): string {
  // 路径单段：排除空白、"/"、中英文标点、括号、引号（含中文引号）、<>、|、冒号，路径遇到这些字符即结束
  const pathSeg = "[^\\s/()（）<>|:\"'\u201c\u201d\u2018\u2019\\[\\]{}，。、；！？：]";
  // Windows 单段：在 pathSeg 基础上再排除 "\"（用于盘符路径与 UNC）
  const winSeg = "[^\\s/\\\\()（）<>|:\"'\u201c\u201d\u2018\u2019\\[\\]{}，。、；！？：]";
  // 本地 scheme 单段：同 pathSeg 但允许 ":"（避免最后一段在 ":" 处残留，如 obsidian://v/note:123）
  const localSeg = "[^\\s/()（）<>|\"'\u201c\u201d\u2018\u2019\\[\\]{}，。、；！？]";
  // 目录段：允许“单个空格分隔的多个词”（如 My Vault、私人 笔记）；仅在后面紧跟 "/" 时使用，空格与段内字符互斥，不会指数回溯
  const dirSeg = `${pathSeg}+(?: ${pathSeg}+)*`;
  // 网络 URL 段：只在空白、中文标点、括号、引号、<>、[]、| 处结束（允许 / : ? = & % # . , 等），吃掉整个地址
  const urlSeg = "[^\\s()（）<>|\"'\u201c\u201d\u2018\u2019\\[\\]，。、；！？：]";
  // 常见文档扩展名（用于锚定路径终点，保留紧随其后的中文正文）
  const ext = "(?:png|jpe?g|gif|svg|webp|bmp|md|pdf|txt|mp[34])";
  // macOS/Linux 常见根目录
  const knownRoot = "(?:Users|home|var|tmp|mnt|opt|private|Volumes|Applications|Library|System|data|media|srv|root|usr|etc)";
  // 规则 B 的前一字符白名单：行首、空白、中英文逗号/句号/顿号/分号/冒号/叹号/问号/等号、开引号、开括号
  const beforeB = "(?<![^\\s，。、；！？：：=,.!?;\\u201c\u2018\"'（(【《])";
  const g = (body: string) => new RegExp(body, "g");
  const gu = (body: string) => new RegExp(body, "gu");
  // 库内实际文件路径：完整路径与仍含 "/" 的后缀路径（Obsidian 短链接），长者优先，带扩展名才匹配
  const vaultMatches: string[] = [];
  for (const vaultPath of vaultPaths) {
    if (!/\.[A-Za-z0-9]{1,5}$/.test(vaultPath)) continue;
    const segments = vaultPath.split("/");
    for (let start = 0; start < segments.length - 1; start++) {
      vaultMatches.push(segments.slice(start).join("/"));
    }
  }
  const vaultPattern = [...new Set(vaultMatches)]
    .sort((left, right) => right.length - left.length)
    .map((match) => match.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  // 先处理标签、嵌入、wiki 链接与 markdown 链接（wiki 链接需要库清单，且不能被后续路径清理破坏），得到中间字符串
  const firstPass = input
    // 原始 HTML 资源标签：<a> 保留链接文字，img/iframe/object/link 等资源标签整体删除
    .replace(/<a\s[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/<(?:img|audio|video|source|embed|iframe|object|link)\b[^>]*>/gi, "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, "")
    .replace(/\[\[([^\]]*)\]\]/g, (whole: string, inner: string) => {
      const parts = inner.split("|");
      const alias = (parts[1] ?? "").trim();
      if (alias) return alias;
      const target = parts[0].split("#")[0].trim();
      const resolved = resolveVaultFileName(target, vaultPaths);
      if (resolved) return resolved;
      // 悬空链接：含逗号的内层当作数学写法（如 [[1/2, 3/4]]），保持原样
      if (target.includes(",")) return whole;
      // 路径形式（如 [[私人/旧日记]]）只保留最后一段，去掉 .md
      if (target.includes("/")) {
        const lastSegment = target.split("/").pop() ?? target;
        return lastSegment.replace(/\.md$/, "");
      }
      return whole;
    })
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, "$1");
  // 库内实际文件路径整体删除（含绝对路径的库内尾巴），须在通用 URL/绝对路径/相对路径正则之前
  const text = vaultPattern ? firstPass.replace(gu(`(?<![A-Za-z0-9_.\\\\])${vaultPattern}(?![A-Za-z0-9])`), "") : firstPass;
  return text
    // 本地资源 scheme（file/app/obsidian）：目录段允许含空格，最后一段允许 ":"（覆盖 file:///Users/me/中文 目录/a.md）
    .replace(g(`\\b(?:file|app|obsidian):\\/\\/(?:(?:${dirSeg}\\/)*${localSeg}+)`), "")
    // 其他任意 scheme://（如 https、http）：匹配整个地址直到空白/中文标点等结束符，不残留路径/端口/查询串
    .replace(g(`\\b[A-Za-z][\\w+.-]*:\\/\\/${urlSeg}+`), "")
    // A) 已知根目录（可带 ~ 前缀）：前一字符不是 ASCII 字母数字/下划线/反斜杠即删（可紧贴中文）；
    //    中间目录段可含空格但必须后跟 "/"；末段不含空格，带扩展名时锚定扩展名结束，不吃后续正文
    .replace(gu(`(?<![A-Za-z0-9_\\\\])~?\\/${knownRoot}\\/(?:(?:${dirSeg}\\/)*${pathSeg}+\\.${ext}(?![A-Za-z0-9])|(?:${dirSeg}\\/)*${pathSeg}+)`), "")
    // B) 其他绝对路径与其他 ~/ 路径：至少两级；前一字符必须是行首/空白/中英文标点/开引号/开括号（白名单），
    //    且整个路径至少含一个 ASCII 字母数字（避免误删 α/β/γ、①/②/③、甲/乙/丙、(a+b)/c/d 等斜杠用法）
    .replace(gu(`${beforeB}~?\\/(?=(?:${pathSeg}|\\/)*[A-Za-z0-9])(?:${pathSeg}+\\/)+${pathSeg}+`), "")
    // 盘符路径（C:\\... 或 C:/...），目录段可含空格
    .replace(gu(`(?<![\\p{L}\\p{N}_])[A-Za-z]:[\\\\/](?:(?:${winSeg}+(?: ${winSeg}+)*[\\\\/])*${winSeg}+)`), "")
    // Windows UNC 路径：至少三段（server\\share\\item）才删，两段保留（避免误删 LaTeX 的 \\\\x 之类）
    .replace(gu(`(?<![\\p{L}\\p{N}_\\\\])\\\\\\\\(?:${winSeg}+\\\\){2}${winSeg}+(?:(?:\\\\${winSeg}+)*)`), "")
    // 正文里带扩展名的库内相对路径（如 attachments/secret.jpg、私人/日记.md、첨부/사진.png；不影响 1/2、km/h、数学/二次函数 等无扩展名斜杠用法）
    .replace(g(`(?<![\\w./])(?:${pathSeg}+\\/)+${pathSeg}+\\.${ext}(?![A-Za-z0-9])`), "")
    .replace(/\[(?:独立勾错|独立勾对|勾错|勾对)\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** 基于当前知识点下有错误作答的题目构造 AI 讲解与避坑总结 Prompt；不发送错答、错因或内部标记。 */
export function buildTopicGuidePrompt(
  state: NotebookState,
  tag: string,
  locale: "zh" | "en" | "ko" = "zh",
  vaultPaths: string[] = [],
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
      `${index + 1}. Stem: ${sanitizeGuideText(question.stem, vaultPaths)}`,
      question.options.length ? `   Options: ${question.options.map((option) => sanitizeGuideText(option, vaultPaths)).join(" | ")}` : "",
      `   Answer: ${sanitizeGuideText(question.answer, vaultPaths)}`,
      question.explain ? `   Explanation: ${sanitizeGuideText(question.explain, vaultPaths)}` : "",
    ].filter(Boolean);
    return lines.join("\n");
  }).join("\n\n");
  const langInstruction = locale === "en"
    ? "Write in concise, clear English Markdown."
    : locale === "ko"
      ? "간결하고 명확한 한국어 Markdown으로 작성하세요."
      : "请用简洁清晰的中文 Markdown 输出。";
  const prompt = [
    `Topic: ${sanitizeGuideText(tag, vaultPaths)}`,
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
