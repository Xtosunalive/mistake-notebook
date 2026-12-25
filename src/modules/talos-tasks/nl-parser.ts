/**
 * 快速记录待办行的自然语言解析（纯函数，无 Obsidian 依赖）。
 *
 * 只解析四类可落库提示：截止日期、优先级、预计用时、#标签。
 * 规则保持保守：
 * - [[双链]]、`代码`、网址内不解析；
 * - 同一条里出现多个互相冲突的日期时放弃该条日期；
 * - 日期后紧跟「前」（如「月底前」）不解析，避免把时间状语误当截止日；
 * - 不解析具体时间点与重复规则（任务池暂无对应字段）。
 */

export type NlField = "deadline" | "priority" | "estimate" | "tag";

export interface NlToken {
  field: NlField;
  /** 原始文本片段（用于从标题里移除） */
  text: string;
  start: number;
  end: number;
  /** deadline=YYYY-MM-DD；priority=red/yellow/green；estimate=分钟；tag=标签名（不含 #） */
  value: string | number;
}

export interface QuickTaskSuggestion {
  /** 解析出的建议 tokens（按出现位置排序） */
  tokens: NlToken[];
  /** 应用全部 tokens 后的标题 */
  cleanedTitle: string;
}

const PROTECTED_PATTERNS: RegExp[] = [
  /\[\[[^\]]*\]\]/g,
  /`[^`]*`/g,
  /https?:\/\/\S+/g,
];

let protectedRangesCache: Array<{ start: number; end: number }> | null = null;
let protectedSourceCache = "";

function protectedRanges(text: string): Array<{ start: number; end: number }> {
  if (protectedRangesCache && protectedSourceCache === text) return protectedRangesCache;
  const ranges: Array<{ start: number; end: number }> = [];
  for (const re of PROTECTED_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      ranges.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  protectedRangesCache = ranges;
  protectedSourceCache = text;
  return ranges;
}

function overlaps(ranges: Array<{ start: number; end: number }>, start: number, end: number): boolean {
  return ranges.some((range) => start < range.end && end > range.start);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = startOfDay(date);
  next.setDate(next.getDate() + days);
  return next;
}

function isValidDateParts(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

/** 中文星期：一=1 … 六=6，日/天=7 */
function weekdayNumber(char: string): number {
  if (char === "日" || char === "天") return 7;
  const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  return map[char] ?? 0;
}

/** JS getDay(): 周日=0 → 转为周一=1 … 周日=7 */
function isoWeekday(date: Date): number {
  return date.getDay() === 0 ? 7 : date.getDay();
}

function resolveWeekday(now: Date, prefix: string, char: string): Date | null {
  const target = weekdayNumber(char);
  if (!target) return null;
  const today = startOfDay(now);
  const current = isoWeekday(today);
  const mondayOffset = current - 1;
  if (prefix.startsWith("下")) {
    const days = 7 - mondayOffset + (target - 1);
    return addDays(today, days);
  }
  if (prefix.startsWith("本") || prefix.startsWith("这")) {
    return addDays(today, target - current);
  }
  const diff = target - current;
  return addDays(today, diff >= 0 ? diff : diff + 7);
}

const DATE_PATTERN =
  /(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2})|(?:(?:\d{4}年)?\d{1,2}月\d{1,2}[日号])|(?:大后天|后天|明天|明日|今天|今日)|(?:(?:下|本|这)?(?:周|星期|礼拜)[一二三四五六日天])|(?:\d+\s*天后)|(?:(?:下个?|本|这个?)?月(?:底|末))/g;

const PRIORITY_PATTERN = /!{1,3}/g;
const ESTIMATE_PATTERN = /(\d+(?:\.\d+)?)\s*(分钟|min(?:ute)?s?|小时|个小时|h(?:our)?s?)/gi;
const TAG_PATTERN = /(?:^|[\s(（])#([\p{L}\p{N}_\u4e00-\u9fa5/.-]+)/gu;

function isProtectedMargin(text: string, start: number, end: number, ranges: Array<{ start: number; end: number }>): boolean {
  return overlaps(ranges, start, end);
}

/** 解析单条待办文本中的可落库提示；返回的 token 需用户确认后才会生效 */
export function suggestQuickTask(raw: string, now: Date = new Date()): QuickTaskSuggestion {
  const text = String(raw ?? "");
  if (!text.trim()) return { tokens: [], cleanedTitle: text.trim() };
  const ranges = protectedRanges(text).slice();
  const tokens: NlToken[] = [];

  // 1. 标签先占位，避免 #明天 里的「明天」被当成日期
  TAG_PATTERN.lastIndex = 0;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = TAG_PATTERN.exec(text))) {
    const full = tagMatch[0];
    const hashIndex = tagMatch.index + full.indexOf("#");
    const end = tagMatch.index + full.length;
    if (isProtectedMargin(text, hashIndex, end, ranges)) continue;
    const name = tagMatch[1].trim();
    if (!name) continue;
    tokens.push({ field: "tag", text: text.slice(hashIndex, end), start: hashIndex, end, value: name });
    ranges.push({ start: hashIndex, end });
  }
  // 2. 日期（冲突时全部放弃）
  const dateCandidates: NlToken[] = [];
  DATE_PATTERN.lastIndex = 0;
  let dateMatch: RegExpExecArray | null;
  while ((dateMatch = DATE_PATTERN.exec(text))) {
    const tokenText = dateMatch[0];
    const start = dateMatch.index;
    const end = start + tokenText.length;
    if (isProtectedMargin(text, start, end, ranges)) continue;
    const nextChar = text.slice(end, end + 1);
    if (nextChar === "前") continue;
    // 「每周一」「每天」属于重复规则，当前不解析，保留原文
    const prevChar = text.slice(Math.max(0, start - 1), start);
    if (prevChar === "每") continue;
    const resolved = resolveDateToken(tokenText, now);
    if (!resolved) continue;
    dateCandidates.push({ field: "deadline", text: tokenText, start, end, value: resolved });
  }
  if (dateCandidates.length === 1) {
    tokens.push(dateCandidates[0]);
    ranges.push({ start: dateCandidates[0].start, end: dateCandidates[0].end });
  }

  // 3. 优先级：取第一个 ! / !! / !!!
  PRIORITY_PATTERN.lastIndex = 0;
  let priorityMatch: RegExpExecArray | null;
  while ((priorityMatch = PRIORITY_PATTERN.exec(text))) {
    const tokenText = priorityMatch[0];
    const start = priorityMatch.index;
    const end = start + tokenText.length;
    if (isProtectedMargin(text, start, end, ranges)) continue;
    const before = text.slice(0, start);
    if (/[!！]$/.test(before)) continue;
    const after = text.slice(end, end + 1);
    if (after === "!" || after === "！") continue;
    const value = tokenText.length >= 3 ? "red" : tokenText.length === 2 ? "yellow" : "green";
    tokens.push({ field: "priority", text: tokenText, start, end, value });
    ranges.push({ start, end });
    break;
  }

  // 4. 预计用时
  ESTIMATE_PATTERN.lastIndex = 0;
  let estimateMatch: RegExpExecArray | null;
  while ((estimateMatch = ESTIMATE_PATTERN.exec(text))) {
    const tokenText = estimateMatch[0];
    const start = estimateMatch.index;
    const end = start + tokenText.length;
    if (isProtectedMargin(text, start, end, ranges)) continue;
    // 避免把 2026-12-25 里的数字片段当估时：要求数字前不是字母数字或连字符
    const prevChar = text.slice(Math.max(0, start - 1), start);
    if (prevChar && /[A-Za-z0-9_\-/.]/.test(prevChar)) continue;
    const value = parseEstimateMinutes(estimateMatch[1], estimateMatch[2]);
    if (value === null) continue;
    tokens.push({ field: "estimate", text: tokenText, start, end, value });
    ranges.push({ start, end });
    break;
  }

  tokens.sort((a, b) => a.start - b.start);
  return { tokens, cleanedTitle: stripTokens(text, tokens) };
}

function resolveDateToken(tokenText: string, now: Date): string | null {
  const today = startOfDay(now);

  // YYYY-MM-DD / YYYY/M/D / YYYY.M.D
  let m = tokenText.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    return isValidDateParts(year, month, day) ? dateKey(new Date(year, month - 1, day)) : null;
  }

  // (YYYY年)M月D日/号
  m = tokenText.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]$/);
  if (m) {
    const month = Number(m[2]);
    const day = Number(m[3]);
    let year = m[1] ? Number(m[1]) : today.getFullYear();
    if (!isValidDateParts(year, month, day)) return null;
    let target = new Date(year, month - 1, day);
    if (!m[1] && target < today) {
      year += 1;
      if (!isValidDateParts(year, month, day)) return null;
      target = new Date(year, month - 1, day);
    }
    return dateKey(target);
  }

  if (tokenText === "今天" || tokenText === "今日") return dateKey(today);
  if (tokenText === "明天" || tokenText === "明日") return dateKey(addDays(today, 1));
  if (tokenText === "后天") return dateKey(addDays(today, 2));
  if (tokenText === "大后天") return dateKey(addDays(today, 3));

  // (下|本|这)?周X / 星期X / 礼拜X
  m = tokenText.match(/^(下|本|这)?(?:周|星期|礼拜)([一二三四五六日天])$/);
  if (m) {
    const resolved = resolveWeekday(today, m[1] ?? "", m[2]);
    return resolved ? dateKey(resolved) : null;
  }

  // N天后
  m = tokenText.match(/^(\d+)\s*天后$/);
  if (m) {
    const days = Number(m[1]);
    if (!Number.isFinite(days) || days < 0 || days > 3650) return null;
    return dateKey(addDays(today, days));
  }

  // (下|本|这)?月底/月末
  m = tokenText.match(/^(下个?|本|这个?)?月(?:底|末)$/);
  if (m) {
    let year = today.getFullYear();
    let month = today.getMonth();
    if ((m[1] ?? "").startsWith("下")) {
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    const lastDay = new Date(year, month + 1, 0).getDate();
    return dateKey(new Date(year, month, lastDay));
  }

  return null;
}

function parseEstimateMinutes(rawNumber: string, rawUnit: string): number | null {
  const amount = Number(rawNumber);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = rawUnit.toLowerCase();
  const minutes = unit.startsWith("h") || unit.includes("小时") ? amount * 60 : amount;
  const rounded = Math.round(minutes);
  if (rounded <= 0 || rounded > 24 * 60) return null;
  return rounded;
}

/** 从标题中移除指定 tokens（按位置倒序删除并整理空白） */
export function stripTokens(raw: string, tokens: NlToken[]): string {
  if (tokens.length === 0) return String(raw ?? "").replace(/\s+/g, " ").trim();
  let text = String(raw ?? "");
  const sorted = [...tokens].sort((a, b) => b.start - a.start);
  for (const token of sorted) {
    text = text.slice(0, token.start) + " " + text.slice(token.end);
  }
  return text.replace(/\s+/g, " ").trim();
}