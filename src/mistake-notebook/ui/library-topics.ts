import { App, Menu } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { readConnection } from "../adapters/topic-model";
import { escapeHtml } from "../utils";
import { actionButton, linkButton } from "./components";
import { TopicConnectionModal } from "./topic-connection";

interface LibraryTopics {
  scope: string;
  total: number;
  pending: number;
  job: ReturnType<TopicAnalysis["status"]>;
  manage: () => void;
  annotate: () => void;
  analyze: () => void;
  review: () => void;
  retry: () => void;
  refresh: () => void;
}

export function mountLibraryTopics(app: App, bar: HTMLElement, actions: LibraryTopics): void {
  const { scope, total, pending, job } = actions;
  const count = pending ? `${pending} 题未分类` : `已分类 ${total} 题`;
  const error = pending && job?.error && readConnection(app).automatic ? job.error : "";
  const secondary = pending
    ? linkButton({ label: "更多操作", icon: "chevron-down", attrs: 'data-topic-actions aria-haspopup="menu"' })
    : linkButton({ label: "管理知识点", attrs: "data-topic-actions" });
  bar.innerHTML = `${scope ? actionButton({ label: escapeHtml(scope), icon: "chevrons-up-down", attrs: "data-scope" }) : ""}
    <div class="mn-library-count" role="status">${total ? `<strong>${count}</strong>` : ""}
      ${job?.running ? '<div class="mn-topic-hint">AI 正在分析…</div>' : ""}</div>
    <div class="mn-library-actions">
      ${job?.suggestions.length ? actionButton({ label: `核对 ${job.suggestions.length} 题`, variant: "primary", size: "sm", attrs: "data-review-ai" }) : ""}
      ${actionButton({ label: "AI 整理知识点", icon: "sparkles", size: "sm", attrs: "data-ai" + (!total || job?.running ? " disabled" : "") })}
      ${secondary}
    </div>
    ${error ? `<div class="mn-ai-error"><span role="alert">${escapeHtml(error)}</span>
      <div class="mn-button-row">
        ${linkButton({ label: "模型设置", attrs: "data-ai-settings" })}
        ${actionButton({ label: "重试", size: "sm", attrs: "data-ai-retry" })}
      </div></div>` : ""}`;
  const more = bar.querySelector<HTMLButtonElement>("[data-topic-actions]");
  more.onclick = () => {
    if (!pending) return actions.manage();
    const menu = new Menu().setUseNativeMenu(false);
    menu.addItem(item => item.setTitle("手动标注").setIcon("pencil").onClick(actions.annotate));
    menu.addItem(item => item.setTitle("管理知识点").setIcon("folder-tree").onClick(actions.manage));
    const rect = more.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom }, bar.ownerDocument);
  };
  bar.querySelector<HTMLButtonElement>("[data-ai]").onclick = actions.analyze;
  const review = bar.querySelector<HTMLButtonElement>("[data-review-ai]");
  if (review) review.onclick = actions.review;
  if (error) {
    bar.querySelector<HTMLButtonElement>("[data-ai-retry]").onclick = actions.retry;
    bar.querySelector<HTMLButtonElement>("[data-ai-settings]").onclick = () => new TopicConnectionModal(app, actions.refresh).open();
  }
}
