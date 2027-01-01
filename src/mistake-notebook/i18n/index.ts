import type { LanguageSetting, Locale } from "../types";
import { ADAPTER_MESSAGES } from "./adapters";
import { CORE_MESSAGES } from "./core";
import { DOMAIN_MESSAGES } from "./domain";
import { UI_MESSAGES } from "./ui";
import { VIEW_MESSAGES } from "./view";

export const MESSAGES = {
  ...CORE_MESSAGES,
  ...DOMAIN_MESSAGES,
  ...ADAPTER_MESSAGES,
  ...UI_MESSAGES,
  ...VIEW_MESSAGES,
} as const satisfies Record<string, { en: string; ko: string }>;

export type MessageKey = keyof typeof MESSAGES;

let currentSetting: LanguageSetting = "auto";
let hostLanguageRaw = "";
let testLocaleOverride: Locale | null = null;

export function normalizeLanguageSetting(value: unknown): LanguageSetting {
  return value === "zh" || value === "en" || value === "ko" ? value : "auto";
}

/** 由插件入口在 Obsidian 宿主中注入当前界面语言，避免纯领域层静态依赖 obsidian 包。 */
export function setHostLanguage(raw: unknown): void {
  hostLanguageRaw = typeof raw === "string" ? raw : "";
}

export function detectHostLocale(): Locale {
  if (testLocaleOverride) return testLocaleOverride;
  let raw = hostLanguageRaw;
  if (!raw && typeof window !== "undefined") {
    try {
      raw = window.localStorage?.getItem("language") || "";
    } catch {
      // Ignore storage errors in sandboxed contexts.
    }
    if (!raw && typeof navigator !== "undefined" && navigator.language) {
      raw = navigator.language;
    }
  }
  // Headless Node tests (no window and no injected host language) default to "zh".
  if (!raw) return "zh";
  const lower = raw.toLowerCase();
  if (lower.startsWith("zh")) return "zh";
  if (lower.startsWith("ko")) return "ko";
  return "en";
}

export function resolveLocale(setting: LanguageSetting = currentSetting): Locale {
  if (testLocaleOverride) return testLocaleOverride;
  return setting === "auto" ? detectHostLocale() : setting;
}

export function setLanguageSetting(value: unknown): LanguageSetting {
  currentSetting = normalizeLanguageSetting(value);
  return currentSetting;
}

export function getLanguageSetting(): LanguageSetting {
  return currentSetting;
}

export function getLocale(): Locale {
  return resolveLocale(currentSetting);
}

/** 仅用于测试切换语言，传 null 恢复正常解析。 */
export function setLocaleForTest(locale: Locale | null): void {
  testLocaleOverride = locale;
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
  );
}

export function t<K extends MessageKey>(key: K, params?: Record<string, string | number>): string {
  const locale = getLocale();
  const template = locale === "zh" ? key : MESSAGES[key][locale];
  return interpolate(template, params);
}

/** 便于批量渲染时按指定语言取文案。 */
export function tFor<K extends MessageKey>(locale: Locale, key: K, params?: Record<string, string | number>): string {
  const template = locale === "zh" ? key : MESSAGES[key][locale];
  return interpolate(template, params);
}

/** 三语通用标签与 Markdown 关键词（解析器同时接受全部语种）。 */
export const UNCATEGORIZED_TAGS = new Set(["未分类", "Uncategorized", "미분류"]);
export const CAUSE_PREFIXES = ["错因/", "Cause/", "오답원인/"] as const;
export const MARKDOWN_ANSWER_LABELS = ["答案", "Answer", "정답"] as const;
export const MARKDOWN_EXPLAIN_LABELS = ["解析", "Explanation", "해설"] as const;
export const MARKDOWN_STUDENT_ANSWER_LABELS = ["我的作答", "学生作答", "My Answer", "Student Answer", "내 답안", "학생 답안"] as const;

export function uncategorizedTag(locale: Locale = getLocale()): string {
  return locale === "en" ? "Uncategorized" : locale === "ko" ? "미분류" : "未分类";
}

export function causePrefix(locale: Locale = getLocale()): string {
  return locale === "en" ? "Cause/" : locale === "ko" ? "오답원인/" : "错因/";
}

export function isCauseTag(tag: string): boolean {
  return CAUSE_PREFIXES.some(prefix => tag.startsWith(prefix));
}

export function stripCausePrefix(tag: string): string {
  for (const prefix of CAUSE_PREFIXES) {
    if (tag.startsWith(prefix)) return tag.slice(prefix.length).trim();
  }
  return tag.trim();
}

export function isUncategorizedTag(tag: string): boolean {
  return UNCATEGORIZED_TAGS.has(tag.trim());
}
