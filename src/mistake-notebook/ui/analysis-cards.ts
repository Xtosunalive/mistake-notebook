import { topics } from "../domain/knowledge";
import { setIcon } from "obsidian";
import { compareTagStats, tagStats, type TagMetric, type TagStat } from "../domain/review";
import {
  filterQueueRows, priorityQueueItems, priorityRows, tagQueueItems,
  type PriorityBucket, type QueueRow, type ReviewSessionItem,
} from "../domain/review-queue";
import type { NotebookState } from "../types";
import { addDays, diffDays, escapeHtml, questionDisplayTitle } from "../utils";
import { mountTagBar } from "./analysis-chart";
import { actionButton, collapsibleCard, iconButton, searchBox, taskRow } from "./components";

const PAGE_SIZE = 5;

interface CardContext {
  state: NotebookState;
  today: string;
  days: number;
  collapsed: Set<string>;
  practice: (items: ReviewSessionItem[]) => void;
  detail: (qid: string) => void;
  manage: () => void;
}

function pager(total: number, page: number, kind: "tag" | "priority"): string {
  if (!total) return "";
  const unit = kind === "tag" ? "个知识点" : "题";
  const start = page * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, total);
  const range = total > PAGE_SIZE ? `${start + 1}–${end} / ` : "";
  const attribute = kind === "tag" ? "data-analysis-tag-page" : "data-priority-page";
  const controls = total > PAGE_SIZE ? `<div class="mn-button-row">
    ${iconButton({ icon: "chevron-left", label: "上一页", attrs: `${attribute}="${page - 1}"${page === 0 ? " disabled" : ""}` })}
    ${iconButton({ icon: "chevron-right", label: "下一页", attrs: `${attribute}="${page + 1}"${end === total ? " disabled" : ""}` })}
  </div>` : "";
  return `<div class="mn-analysis-pager"><span aria-live="polite">${range}共 ${total} ${unit}</span>${controls}</div>`;
}

function tagRow(item: TagStat, count: number, metric: TagMetric): string {
  const tag = escapeHtml(item.tag);
  const value = metric === "rate"
    ? `<strong>${item.rate}%</strong>　${item.attempts} 次中错 ${item.wrong} 次`
    : `共 ${item.attempts} 次，<strong>错 ${item.wrong} 次</strong>`;
  const practice = actionButton({
    label: count ? `练 ${count} 题` : "暂无待练",
    variant: "subtle", size: "sm",
    attrs: `data-analysis-tag-practice="${tag}"${count ? "" : " disabled"}`,
  });
  return `<div class="mn-analysis-tag-row">
    <div class="mn-analysis-tag-data">
      <div class="mn-analysis-tag-info">
        <span class="mn-analysis-tag-name">${tag}</span><span class="mn-analysis-tag-value">${value}</span>
      </div>
      <div class="mn-analysis-tag-bar"><canvas aria-hidden="true"></canvas></div>
    </div>
    ${practice}
  </div>`;
}

function priorityRow({ card, question }: QueueRow, bucket: PriorityBucket, today: string): string {
  const overdue = diffDays(today, card.schedule.due_date);
  const due = overdue > 0 ? `逾期 ${overdue} 天` : "今天到期";
  const reason = bucket === "leech" ? `累计错 ${card.schedule.lapses} 次` : due;
  const tag = topics(question.tags)[0];
  const title = escapeHtml(questionDisplayTitle(question.stem));
  return taskRow({
    tag: "button",
    className: "mn-analysis-action-row",
    attrs: `data-analysis-item="${escapeHtml(card.qid)}" title="${title}"`,
    leading: `<span class="mn-task-index">${question.question_no}</span><span class="mn-analysis-detail" data-icon="chevron-right" aria-hidden="true"></span>`,
    title: `<strong>${title}</strong>`,
    meta: `<span class="mn-analysis-reason">${reason}</span>${escapeHtml(tag || "")}`,
  });
}

function renderList(container: HTMLElement, html: string): void {
  const focused = container.querySelector<HTMLButtonElement>(".mn-analysis-pager button:focus");
  container.innerHTML = html;
  container.querySelectorAll<HTMLElement>("[data-icon]").forEach(icon => setIcon(icon, icon.dataset.icon));
  if (focused) {
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(".mn-analysis-pager button:enabled"));
    const target = buttons.find(button => button.dataset.icon === focused.dataset.icon) ?? buttons[0];
    target?.focus({ preventScroll: true });
  }
}

/** 状态属于当前工作台。只在整页离开或重读数据时重建两张卡片。 */
export class AnalysisCards {
  private metric: TagMetric = "wrong";
  private query = "";
  private tagPage = 0;
  private bucket: PriorityBucket = "leech";
  private priorityPage = 0;
  private bars: ReturnType<typeof mountTagBar>[] = [];

  resetTagPage(): void {
    this.tagPage = 0;
  }

  destroy(): void {
    for (const bar of this.bars) bar.destroy();
    this.bars = [];
  }

  mount(root: HTMLElement, context: CardContext): void {
    const rows = filterQueueRows(context.state, "review", "all", "");
    this.mountTags(root, rows, context);
    this.mountPriority(root, rows, context);
  }

  private mountTags(root: HTMLElement, rows: QueueRow[], actions: CardContext): void {
    const { state, today, days, collapsed } = actions;
    const counts = new Map<string, number>();
    for (const { question } of rows) {
      for (const tag of new Set(question.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const start = addDays(today, 1 - days);
    const tags = tagStats(state, start, today, this.metric);
    const maxWrong = tags.reduce((max, tag) => Math.max(max, tag.wrong), 1);
    const search = searchBox({ attrs: "data-analysis-tag-search", value: this.query, placeholder: "搜索知识点", ariaLabel: "搜索薄弱知识点" });
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-tags",
      title: "薄弱知识点",
      subtitle: `近 ${days} 天`,
      collapsed: collapsed.has("analysis-tags"),
      className: "mn-analysis-tag-card",
      actions: search + actionButton({ label: "管理", attrs: 'data-manage-topics aria-label="管理知识点"', size: "sm" }),
      body: `<div class="mn-analysis-tools">
        <div class="mn-seg" role="group" aria-label="知识点排序">
          <button type="button" class="mn-seg-btn" data-tag-metric="wrong">答错次数</button>
          <button type="button" class="mn-seg-btn" data-tag-metric="rate">错误率</button>
        </div>
        <span class="mn-analysis-sort"></span>
      </div><div class="mn-analysis-results"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-tag-card");
    card.querySelector("[data-manage-topics]").addEventListener("click", actions.manage);
    setIcon(card.querySelector<HTMLElement>(".mn-search-box-icon"), "search");
    const input = card.querySelector<HTMLInputElement>("[data-analysis-tag-search]");
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    const render = () => {
      this.destroy();
      const query = this.query.trim().toLowerCase();
      const filtered = query ? tags.filter(item => item.tag.toLowerCase().includes(query)) : tags;
      this.tagPage = Math.min(this.tagPage, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
      const offset = this.tagPage * PAGE_SIZE;
      const page = filtered.slice(offset, offset + PAGE_SIZE);
      const list = page.map(item => tagRow(item, counts.get(item.tag) ?? 0, this.metric)).join("");
      const empty = tags.length ? "没有匹配的知识点。" : "本期还没有可分析的知识点错误。";
      renderList(results, list ? list + pager(filtered.length, this.tagPage, "tag") : `<div class="mn-side-empty">${empty}</div>`);
      results.querySelectorAll<HTMLCanvasElement>("canvas").forEach((canvas, i) => {
        const item = page[i];
        const byRate = this.metric === "rate";
        try {
          this.bars.push(mountTagBar(canvas, byRate ? item.wrong / item.attempts : item.wrong, byRate ? 1 : maxWrong));
        } catch (error) {
          console.error("[mistake-notebook] 知识点条形图挂载失败", error);
        }
      });
    };
    const updateQuery = () => {
      if (input.value === this.query) return;
      this.query = input.value;
      this.tagPage = 0;
      render();
    };
    input.addEventListener("input", event => {
      if (!(event as InputEvent).isComposing) updateQuery();
    });
    input.addEventListener("compositionend", updateQuery);
    card.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled) return;
      const { tagMetric, analysisTagPractice, analysisTagPage } = button.dataset;
      if (analysisTagPractice) actions.practice(tagQueueItems(state, analysisTagPractice));
      if (analysisTagPage !== undefined) {
        this.tagPage = Number(analysisTagPage);
        render();
      }
      if (tagMetric && tagMetric !== this.metric) {
        this.metric = tagMetric === "rate" ? "rate" : "wrong";
        this.tagPage = 0;
        tags.sort(compareTagStats(this.metric));
        updateMetric();
      }
    });
    const updateMetric = () => {
      selectSegment(card, "tagMetric", this.metric);
      card.querySelector(".mn-analysis-sort").textContent = this.metric === "rate" ? "按错误率从高到低" : "按次数从高到低";
      render();
    };
    updateMetric();
  }

  private mountPriority(root: HTMLElement, rows: QueueRow[], actions: CardContext): void {
    const { state, today, collapsed } = actions;
    const groups = {
      leech: priorityRows(rows, "leech", today),
      returned: priorityRows(rows, "returned", today),
    };
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-priority",
      title: "优先处理",
      collapsed: collapsed.has("analysis-priority"),
      className: "mn-analysis-action-card",
      actions: '<span class="mn-analysis-live">实时待办</span>',
      body: `<div class="mn-analysis-tools">
        <div class="mn-seg" role="group" aria-label="优先处理分类">
          <button type="button" class="mn-seg-btn" data-priority-tab="leech">反复错 <b>${groups.leech.length}</b></button>
          <button type="button" class="mn-seg-btn" data-priority-tab="returned">巩固到期 <b>${groups.returned.length}</b></button>
        </div>
        <span class="mn-analysis-start"></span>
      </div><div class="mn-analysis-results"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-action-card");
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    const render = () => {
      const group = groups[this.bucket];
      this.priorityPage = Math.min(this.priorityPage, Math.max(0, Math.ceil(group.length / PAGE_SIZE) - 1));
      const offset = this.priorityPage * PAGE_SIZE;
      const page = group.slice(offset, offset + PAGE_SIZE);
      const list = page.map(row => priorityRow(row, this.bucket, today)).join("");
      const empty = this.bucket === "leech" ? "当前没有反复错的题。" : "当前没有到期的巩固题。";
      renderList(results, list ? list + pager(group.length, this.priorityPage, "priority") : `<div class="mn-side-empty">${empty}</div>`);
    };
    const updateBucket = () => {
      selectSegment(card, "priorityTab", this.bucket);
      const count = groups[this.bucket].length;
      card.querySelector(".mn-analysis-start").innerHTML = actionButton({
        label: count ? `练这组 ${count} 题` : "暂无待练", variant: "primary", size: "sm",
        attrs: `data-priority-practice="${this.bucket}"${count ? "" : " disabled"}`,
      });
      render();
    };
    card.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled) return;
      const { priorityTab, priorityPractice, priorityPage, analysisItem } = button.dataset;
      if (priorityTab && priorityTab !== this.bucket) {
        this.bucket = priorityTab === "returned" ? "returned" : "leech";
        this.priorityPage = 0;
        updateBucket();
      }
      if (priorityPage !== undefined) {
        this.priorityPage = Number(priorityPage);
        render();
      }
      if (analysisItem) actions.detail(analysisItem);
      if (priorityPractice) actions.practice(priorityQueueItems(state, this.bucket, today));
    });
    updateBucket();
  }
}

function selectSegment(card: HTMLElement, key: string, value: string): void {
  card.querySelectorAll<HTMLButtonElement>(".mn-seg-btn").forEach(button => {
    const active = button.dataset[key] === value;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}
