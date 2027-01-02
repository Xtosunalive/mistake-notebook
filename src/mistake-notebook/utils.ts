import type { Attempt, Card, DailyRecord, NotebookState } from "./types";
import { t } from "./i18n";
import { DEFAULT_REVIEW_CONFIG } from "./settings";

export function normalizeText(value: unknown): string {
  return String(value ?? "")
    .replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function normalizeChoice(value: unknown): string {
  const normalized = normalizeText(value).replace(/[().[\]{}。、，,:;：；]/g, "").trim();
  const labeled = normalizeText(value).match(/^([a-z])[.、:)]\s*\S/);
  return (labeled?.[1] ?? normalized).toUpperCase();
}

export function stripNumberPrefix(stem: string): string {
  return String(stem || "").replace(/^\s*(q?\d+[\s.、:：)\]-]+)+/i, "").trim();
}

// 仅一侧带有 source_basis 时先剔除，避免旧备份/撤销记录被误判为已变化
export function withoutOneSidedBasis<T extends { source_basis?: unknown }>(a: T, b: T): [T, T] {
  const hasA = "source_basis" in a;
  const hasB = "source_basis" in b;
  if (hasA === hasB) return [a, b];
  const strip = (item: T): T => {
    const copy = { ...item };
    delete copy.source_basis;
    return copy;
  };
  return [hasA ? strip(a) : a, hasB ? strip(b) : b];
}

export function isCardTimestamp(value: unknown): boolean {
  return value == null || value === ""
    || (typeof value === "string" && !Number.isNaN(Date.parse(value)));
}

export function assertCardTimestamps(cards: Card[]): void {
  for (const card of cards) {
    if (!isCardTimestamp(card.cleared_at) || !isCardTimestamp(card.mastered_at)
      || !isCardTimestamp(card.archived_at)) {
      throw new Error(t("题目 {qid} 的复习卡时间戳无法读取，请修正 cards.json 后重试", { qid: card.qid }));
    }
  }
}

export function hash16(value: string): string {
  let h1 = 0xdeadbeef ^ value.length;
  let h2 = 0x41c6ce57 ^ value.length;
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ char, 2654435761);
    h2 = Math.imul(h2 ^ char, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

export function stemKey(stem: string): string {
  const clean = normalizeText(stripNumberPrefix(stem))
    .replace(/[.,!?;:'"()[\]{}，。！？；：、“”‘’（）—_-]/g, "")
    .replace(/\s+/g, "")
    .trim();
  return `fp_${hash16(`stem:${clean}`)}`;
}

export function questionTitle(stem: string): string {
  const title = stripNumberPrefix(stem).trim();
  return title.length > 28 ? `${title.slice(0, 28)}…` : title || t("未命名题目");
}

/** 列表展示用完整题干标题：不做固定字数截断，交给容器宽度自适应并在超长时省略。 */
export function questionDisplayTitle(stem: string): string {
  const normalized = stripNumberPrefix(stem).replace(/\s+/g, " ").trim();
  const withoutImages = normalized
    .replace(/!\[\[([^\]]+?)\]\]/g, (_match: string, inner: string) => {
      const alias = inner.includes("|") ? inner.slice(inner.lastIndexOf("|") + 1).trim() : "";
      return alias && !/^\d+$/.test(alias) && !/^\d+\s*[xX×]\s*\d+$/.test(alias) ? ` ${alias} ` : ` ${t("图片")} `;
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_match: string, alt: string) => {
      const text = alt.trim();
      return text && !/^\d+$/.test(text) && !/^\d+\s*[xX×]\s*\d+$/.test(text) ? ` ${text} ` : ` ${t("图片")} `;
    });
  const title = withoutImages.replace(/\s+/g, " ").trim();
  return title || t("未命名题目");
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function yamlString(value: string): string {
  return JSON.stringify(String(value ?? ""));
}

const WINDOWS_RESERVED_NAME = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

export function stripBom(value: string): string {
  return String(value ?? "").replace(/^\uFEFF/, "");
}

export function safeFileName(value: string): string {
  let cleaned = String(value || t("未命名卷子"))
    .replace(/[\x00-\x1f\\/:*?"<>|#^[\]]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/g, "")
    .trim();
  if (!cleaned) return t("未命名卷子");
  if (WINDOWS_RESERVED_NAME.test(cleaned)) cleaned = `_${cleaned}`;
  return cleaned;
}

export function cleanFolder(value: string): string {
  return String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
}

export function joinPath(...parts: string[]): string {
  return parts
    .flatMap((part) => String(part || "").replace(/\\/g, "/").split("/"))
    .map((part) => part.trim())
    .filter(Boolean)
    .join("/");
}

export function withoutMd(path: string): string {
  return path.replace(/\.md$/i, "");
}

export function todayString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function dayKey(timestamp: string): string {
  const value = String(timestamp || "");
  if (value.length <= 10) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : todayString(date);
}

/** 由作答流水重建每日汇总，保证 daily_log 与 attempts 真源一致。 */
export function rebuildDailyLog(attempts: Attempt[]): Record<string, DailyRecord> {
  const log: Record<string, DailyRecord> = {};
  for (const attempt of attempts) {
    const date = dayKey(attempt.timestamp);
    const current: DailyRecord = log[date] || { attempts: 0, correct: 0, wrong: 0 };
    current.attempts += 1;
    if (attempt.is_correct) current.correct += 1;
    else current.wrong += 1;
    log[date] = current;
  }
  return Object.fromEntries(Object.entries(log).sort(([left], [right]) => left.localeCompare(right)));
}

export function addDays(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function diffDays(later: string, earlier: string): number {
  const [y1, m1, d1] = later.split("-").map(Number);
  const [y2, m2, d2] = earlier.split("-").map(Number);
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86400000);
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function emptyDailyRecord(): DailyRecord {
  return { attempts: 0, correct: 0, wrong: 0 };
}

export function normalizeDailyRecord(value: unknown): DailyRecord {
  const record = (value || {}) as Record<string, unknown>;
  return {
    attempts: Number(record.attempts ?? record.done ?? 0) || 0,
    correct: Number(record.correct ?? record.ok ?? 0) || 0,
    wrong: Number(record.wrong ?? record.err ?? 0) || 0,
  };
}

export interface PaperReconcileResult {
  removedPaperIds: string[];
  removedQids: string[];
}

/** 原卷 Markdown 是试卷的来源；源文件缺失时同步清理卷子、关联及不再被其他卷引用的题目/卡片。 */
export function reconcileMissingPapers(state: NotebookState, sourceExists: (paperId: string, path: string) => boolean): PaperReconcileResult {
  const removedPaperIds = state.papers.filter((paper) => !sourceExists(paper.id, paper.path)).map((paper) => paper.id);
  if (!removedPaperIds.length) return { removedPaperIds: [], removedQids: [] };
  const removedPaperSet = new Set(removedPaperIds);
  state.papers = state.papers.filter((paper) => !removedPaperSet.has(paper.id));
  const remainingPaperIds = new Set(state.papers.map((paper) => paper.id));
  const affectedQids = new Set(
    state.paper_links.filter((link) => removedPaperSet.has(link.paper_id)).map((link) => link.qid),
  );
  state.paper_links = state.paper_links.filter((link) => remainingPaperIds.has(link.paper_id));
  const stillLinkedQids = new Set(state.paper_links.map((link) => link.qid));
  const removedQids = [...affectedQids].filter((qid) => !stillLinkedQids.has(qid));
  const removedQidSet = new Set(removedQids);
  if (removedQidSet.size) {
    state.questions = state.questions.filter((question) => !removedQidSet.has(question.qid));
    state.cards = state.cards.filter((card) => !removedQidSet.has(card.qid));
  }
  return { removedPaperIds, removedQids };
}

export function emptyState(): NotebookState {
  return {
    papers: [],
    questions: [],
    paper_links: [],
    cards: [],
    attempts: [],
    pending_reviews: [],
    daily_log: {},
    config: { ...DEFAULT_REVIEW_CONFIG },
    rounds: [],
    knowledge: { paths: [], causes: {} },
  };
}

export function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function typeLabel(type: string): string {
  return { single_choice: t("单选"), fill_blank: t("填空"), spelling: t("拼写"), subjective: t("主观题") }[type] || type;
}

export function statusLabel(status: string): string {
  return { due: t("待作答"), scheduled: t("待重现"), mastered: t("已掌握"), archived: t("已归档") }[status] || status;
}
