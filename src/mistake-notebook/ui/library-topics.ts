import { App } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { readConnection } from "../adapters/topic-model";
import { t } from "../i18n";
import { escapeHtml } from "../utils";
import { actionButton, linkButton } from "./components";
import { TopicConnectionModal } from "./topic-connection";

interface LibraryTopics {
  scope: string;
  total: number;
  pending: number;
  job: ReturnType<TopicAnalysis["status"]>;
  review: () => void;
  retry: () => void;
  refresh: () => void;
}

/** 题库覆盖信息条：范围、已分类/未分类计数、分类建议复核与失败重试。 */
export function mountLibraryTopics(app: App, bar: HTMLElement | null, actions: LibraryTopics): void {
  if (!bar) return;
  const { scope, total, pending, job } = actions;
  const count = pending ? t("{count} 题未分类", { count: pending }) : t("已分类 {count} 题", { count: total });
  const error = pending && job?.error && readConnection(app).automatic ? job.error : "";
  bar.innerHTML = `${scope ? actionButton({ label: escapeHtml(scope), attrs: "data-scope" }) : ""}
    <div class="mn-library-count" role="status">${total ? `<strong>${escapeHtml(count)}</strong>` : ""}
      ${job?.running ? `<div class="mn-topic-hint">${escapeHtml(t("AI 正在分析…"))}</div>` : ""}</div>
    <div class="mn-library-actions">
      ${job?.suggestions.length ? actionButton({ label: escapeHtml(t("核对 {count} 题", { count: job.suggestions.length })), variant: "primary", size: "sm", attrs: "data-review-ai" }) : ""}
    </div>
    ${error ? `<div class="mn-ai-error"><span role="alert">${escapeHtml(error)}</span>
      <div class="mn-button-row">
        ${linkButton({ label: "模型设置", attrs: "data-ai-settings" })}
        ${actionButton({ label: "重试", size: "sm", attrs: "data-ai-retry" })}
      </div></div>` : ""}`;
  const review = bar.querySelector<HTMLButtonElement>("[data-review-ai]");
  if (review) review.onclick = actions.review;
  if (error) {
    bar.querySelector<HTMLButtonElement>("[data-ai-retry]").onclick = actions.retry;
    bar.querySelector<HTMLButtonElement>("[data-ai-settings]").onclick = () => new TopicConnectionModal(app, actions.refresh).open();
  }
}