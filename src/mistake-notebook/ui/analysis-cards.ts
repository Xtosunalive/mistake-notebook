import { topicBranches, topics } from "../domain/knowledge";
import { setIcon } from "obsidian";
import { compareTagStats, tagStats, type TagMetric, type TagStat } from "../domain/review";
import {
  filterQueueRows, itemsForRows, priorityQueueItems, priorityRows, tagQueueItems,
  type PriorityBucket, type QueueRow, type ReviewSessionItem,
} from "../domain/review-queue";
import type { NotebookState } from "../types";
import { addDays, escapeHtml, questionDisplayTitle } from "../utils";
import { collapsibleCard, iconButton, searchBox, taskRow } from "./components";
import { pagerHtml, paginate, pagerStep, type PageMetrics, type PageState } from "./paging";

interface CardContext {
  state: NotebookState;
  today: string;
  days: number;
  selectedDay: string | null;
  collapsed: Set<string>;
  practice: (items: ReviewSessionItem[]) => void;
  /** K01：点薄弱知识点名称打开共享学习卡，带入当前日期范围与精确标签。 */
  learn: (tag: string) => void;
  clearDay: () => void;
}

const WEAK_METRICS: PageMetrics = { row: 42, rowNarrow: 42, reserve: 68 };
const PRIORITY_METRICS: PageMetrics = { row: 74, rowNarrow: 96, reserve: 68 };

export function analysisDayLabel(date: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  return `${Number(parts[1])} 月 ${Number(parts[2])} 日`;
}

function topicName(path: string): string {
  return path.substring(path.lastIndexOf("/") + 1) || path;
}

function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index > 0 ? path.slice(0, index).split("/").join(" / ") : "";
}

function weakRow(item: TagStat, count: number): string {
  const tag = escapeHtml(item.tag);
  const parent = parentPath(item.tag);
  const practice = `<button class="mn-weak-practice" type="button" data-analysis-tag-practice="${tag}"${count ? "" : " disabled"} aria-label="练习${tag}的 ${count} 道待复习题">练 ${count} 题<span data-icon="chevron-right" aria-hidden="true"></span></button>`;
  return `<div class="mn-weak-row">
    <div class="mn-weak-topic" title="${tag}">
      <button type="button" class="mn-link-button mn-weak-learn" data-analysis-tag-learn="${tag}" aria-label="学习${tag}"><span class="mn-weak-leaf">${escapeHtml(topicName(item.tag))}</span></button>
      ${parent ? `<span class="mn-weak-parent">${escapeHtml(parent)}</span>` : ""}
    </div>
    <span class="mn-weak-rate"><span class="mn-visually-hidden">错误率</span>${item.rate}%</span>
    ${practice}
  </div>`;
}

function priorityRow({ card, question }: QueueRow): string {
  const tag = topics(question.tags)[0];
  const title = escapeHtml(questionDisplayTitle(question.stem));
  return taskRow({
    tag: "button",
    className: "mn-analysis-action-row",
    attrs: `data-analysis-item="${escapeHtml(card.qid)}" aria-label="开始作答：${title}"`,
    leading: "",
    title: `<strong>${title}</strong>`,
    pills: tag ? `<span class="mn-analysis-tag-chip" title="${escapeHtml(tag)}">${escapeHtml(topicName(tag))}</span>` : "",
  });
}

function renderList(container: HTMLElement, html: string, pageAttr: string): void {
  const focused = container.querySelector<HTMLButtonElement>(".mn-pager button:focus");
  const direction = focused?.getAttribute(pageAttr);
  container.innerHTML = html;
  container.querySelectorAll<HTMLElement>("[data-icon]").forEach(icon => setIcon(icon, icon.dataset.icon));
  if (direction) container.querySelector<HTMLButtonElement>(`[${pageAttr}="${direction}"]:not(:disabled)`)?.focus({ preventScroll: true });
}

/** 状态属于当前工作台。只在整页离开或重读数据时重建两张卡片。 */
export class AnalysisCards {
  private metric: TagMetric = "wrong";
  private query = "";
  private searchOpen = false;
  private tagState: PageState = { page: 0, size: 0 };
  private bucket: PriorityBucket = "leech";
  private priorityState: PageState = { page: 0, size: 0 };

  resetTagPage(): void {
    this.tagState.page = 0;
    this.priorityState.page = 0;
  }

  mount(root: HTMLElement, context: CardContext): void {
    const rows = filterQueueRows(context.state, "review", "all", "");
    this.mountTags(root, rows, context);
    this.mountPriority(root, rows, context);
  }

  private mountTags(root: HTMLElement, rows: QueueRow[], actions: CardContext): void {
    const { state, today, days, selectedDay, collapsed } = actions;
    const start = selectedDay || addDays(today, 1 - days);
    const end = selectedDay || today;
    const tags = tagStats(state, start, end, this.metric);
    const counts = new Map<string, number>();
    for (const { question } of rows) {
      for (const tag of new Set(topics(question.tags).flatMap(topicBranches))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const scope = selectedDay
      ? `<button type="button" class="mn-day-tag" data-clear-analysis-day aria-label="清除${escapeHtml(analysisDayLabel(selectedDay))}的当日筛选，回到近 ${days} 天"><span>${escapeHtml(analysisDayLabel(selectedDay))}</span><span data-icon="x" aria-hidden="true"></span></button>`
      : `<span class="mn-card-head-sub">近 ${days} 天</span>`;
    const sortLabel = this.metric === "rate" ? "按错误率" : "按答错次数";
    const headActions = `<div class="mn-weak-sort">
        <button type="button" class="mn-weak-sort-btn" data-weak-sort-toggle aria-haspopup="menu" aria-expanded="false" aria-label="排序：${sortLabel}">${sortLabel}</button>
        <div class="mn-weak-sort-menu" role="menu" data-weak-sort-menu hidden>
          <button type="button" class="mn-weak-sort-option" role="menuitemradio" aria-checked="${this.metric === "wrong"}" data-tag-metric="wrong"><span data-icon="check" aria-hidden="true"></span>按答错次数</button>
          <button type="button" class="mn-weak-sort-option" role="menuitemradio" aria-checked="${this.metric === "rate"}" data-tag-metric="rate"><span data-icon="check" aria-hidden="true"></span>按错误率</button>
        </div>
      </div>${iconButton({ icon: "search", label: "搜索薄弱知识点", attrs: `data-tag-search-toggle aria-expanded="${this.searchOpen}"` })}`;
    const search = searchBox({ attrs: "data-analysis-tag-search", value: this.query, placeholder: "搜索知识点", ariaLabel: "搜索薄弱知识点" });
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-tags",
      title: `薄弱知识点 ${scope}`,
      collapsed: collapsed.has("analysis-tags"),
      className: "mn-analysis-tag-card",
      actions: headActions,
      body: `<div class="mn-weak-search-row" data-analysis-search-row${this.searchOpen ? "" : " hidden"}>
          <div class="mn-weak-search-field">${search}${iconButton({ icon: "x", label: "清空搜索", size: "sm", attrs: "data-tag-search-clear" })}</div>
        </div><div class="mn-analysis-results"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-tag-card");
    if (!card) return;
    const input = card.querySelector<HTMLInputElement>("[data-analysis-tag-search]");
    const searchRow = card.querySelector<HTMLElement>("[data-analysis-search-row]");
    const searchToggle = card.querySelector<HTMLButtonElement>("[data-tag-search-toggle]");
    const sortToggle = card.querySelector<HTMLButtonElement>("[data-weak-sort-toggle]");
    const sortMenu = card.querySelector<HTMLElement>("[data-weak-sort-menu]");
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    card.querySelectorAll<HTMLElement>("[data-icon]").forEach(icon => setIcon(icon, icon.dataset.icon));
    if (this.searchOpen) searchToggle?.classList.add("is-active");
    const render = () => {
      const query = this.query.trim().toLowerCase();
      const filtered = query ? tags.filter(item => item.tag.toLowerCase().includes(query)) : tags;
      const slice = paginate(filtered, this.tagState, results, WEAK_METRICS);
      const list = slice.items.map(item => weakRow(item, counts.get(item.tag) ?? 0)).join("");
      const empty = tags.length
        ? "没有匹配的知识点"
        : selectedDay ? `${analysisDayLabel(selectedDay)}没有已分类的错题` : `近 ${days} 天暂无已分类的错题`;
      const body = list ? list + pagerHtml("data-analysis-tag-page", slice) : `<div class="mn-side-empty">${empty}</div>`;
      renderList(results, body, "data-analysis-tag-page");
    };
    const clearSearch = (close: boolean) => {
      this.query = "";
      if (input) input.value = "";
      this.tagState.page = 0;
      if (close) {
        this.searchOpen = false;
        searchRow.hidden = true;
        searchToggle.setAttribute("aria-expanded", "false");
        searchToggle.classList.remove("is-active");
      }
      render();
    };
    const openSearch = () => {
      this.searchOpen = true;
      searchRow.hidden = false;
      searchToggle.setAttribute("aria-expanded", "true");
      searchToggle.classList.add("is-active");
      window.setTimeout(() => input?.focus(), 20);
    };
    searchToggle?.addEventListener("click", () => {
      if (this.searchOpen) clearSearch(true);
      else openSearch();
    });
    card.querySelector("[data-tag-search-clear]")?.addEventListener("click", () => clearSearch(true));
    input?.addEventListener("input", event => {
      if ((event as InputEvent).isComposing) return;
      this.query = input.value;
      this.tagState.page = 0;
      render();
    });
    input?.addEventListener("compositionend", () => {
      this.query = input.value;
      this.tagState.page = 0;
      render();
    });
    input?.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        clearSearch(true);
      }
    });
    const closeSort = (refocus = false) => {
      sortMenu.hidden = true;
      sortToggle.setAttribute("aria-expanded", "false");
      card.classList.remove("is-dropdown-open");
      if (refocus) sortToggle.focus({ preventScroll: true });
    };
    const openSort = () => {
      sortMenu.hidden = false;
      sortToggle.setAttribute("aria-expanded", "true");
      card.classList.add("is-dropdown-open");
      sortMenu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    };
    sortToggle.addEventListener("click", event => {
      event.stopPropagation();
      if (sortMenu.hidden) openSort();
      else closeSort();
    });
    sortMenu.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeSort(true);
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const options = Array.from(sortMenu.querySelectorAll<HTMLButtonElement>(".mn-weak-sort-option"));
      const current = options.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      options[(current + step + options.length) % options.length]?.focus();
    });
    card.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.hasAttribute("data-clear-analysis-day")) {
        actions.clearDay();
        return;
      }
      if (button.disabled) return;
      const { tagMetric, analysisTagPractice, analysisTagLearn } = button.dataset;
      const learnTag = analysisTagLearn;
      if (learnTag) {
        actions.learn(learnTag);
        return;
      }
      if (tagMetric && tagMetric !== this.metric) {
        this.metric = tagMetric === "rate" ? "rate" : "wrong";
        this.tagState.page = 0;
        tags.sort(compareTagStats(this.metric));
        sortToggle.textContent = this.metric === "rate" ? "按错误率" : "按答错次数";
        sortToggle.setAttribute("aria-label", `排序：${sortToggle.textContent}`);
        sortMenu.querySelectorAll<HTMLButtonElement>("[data-tag-metric]").forEach(option => {
          option.setAttribute("aria-checked", String(option.dataset.tagMetric === this.metric));
        });
        closeSort(true);
        render();
        return;
      }
      if (analysisTagPractice) actions.practice(tagQueueItems(state, analysisTagPractice));
      const step = pagerStep(event, "data-analysis-tag-page");
      if (step) {
        this.tagState.page += step;
        render();
      }
    });
    render();
  }

  private priorityOrder(): string {
    return this.bucket === "leech" ? "按累计答错次数排序" : "按到期时间排序";
  }

  private mountPriority(root: HTMLElement, rows: QueueRow[], actions: CardContext): void {
    const { state, today, collapsed } = actions;
    const groups = {
      leech: priorityRows(rows, "leech", today),
      returned: priorityRows(rows, "returned", today),
    };
    const alternative = this.bucket === "leech" ? "returned" : "leech";
    if (!groups[this.bucket].length && groups[alternative].length) {
      this.bucket = alternative;
      this.priorityState.page = 0;
    }
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-priority",
      title: "优先复习",
      subtitle: this.priorityOrder(),
      collapsed: collapsed.has("analysis-priority"),
      className: "mn-analysis-action-card",
      body: `<div class="mn-analysis-tools">
        <div class="mn-seg" role="group" aria-label="优先复习分类">
          <button type="button" class="mn-seg-btn" data-priority-tab="leech" data-tip="累计答错达到阈值的题" aria-label="累计答错，规则：累计答错达到阈值的题">累计答错 <b>${groups.leech.length}</b></button>
          <button type="button" class="mn-seg-btn" data-priority-tab="returned" data-tip="巩固中且到期该复习的题" aria-label="巩固到期，规则：巩固中且到期该复习的题">巩固到期 <b>${groups.returned.length}</b></button>
        </div>
      </div><div class="mn-analysis-results"></div><div class="mn-analysis-start"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-action-card");
    if (!card) return;
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    let pageSize = this.priorityState.size;
    const render = () => {
      const group = groups[this.bucket];
      const slice = paginate(group, this.priorityState, results, PRIORITY_METRICS);
      pageSize = slice.size;
      const list = slice.items.map(row => priorityRow(row)).join("");
      const body = list
        ? list + pagerHtml("data-priority-page", slice)
        : `<div class="mn-side-empty">${this.bucket === "leech" ? "暂无累计答错的题目" : "暂无到期的巩固题"}</div>`;
      renderList(results, body, "data-priority-page");
    };
    const updateBucket = () => {
      const count = groups[this.bucket].length;
      card.querySelector(".mn-card-head-sub").textContent = count ? this.priorityOrder() : "";
      card.querySelectorAll<HTMLButtonElement>("[data-priority-tab]").forEach(button => {
        const active = button.dataset.priorityTab === this.bucket;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      render();
      const start = card.querySelector<HTMLElement>(".mn-analysis-start");
      start.hidden = !count;
      const label = count > pageSize ? `复习全部 ${count} 题` : `开始复习 ${count} 题`;
      start.innerHTML = `<button class="mn-button mn-primary mn-button-md" type="button" data-priority-practice="${this.bucket}"${count ? "" : " disabled"}><span data-icon="arrow-right" aria-hidden="true"></span><span>${label}</span></button>`;
      setIcon(start.querySelector("[data-icon]"), "arrow-right");
    };
    card.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled) return;
      const { priorityTab, priorityPractice, analysisItem } = button.dataset;
      if (priorityTab && priorityTab !== this.bucket) {
        this.bucket = priorityTab === "returned" ? "returned" : "leech";
        this.priorityState.page = 0;
        updateBucket();
        return;
      }
      if (analysisItem) {
        const row = groups[this.bucket].find(item => item.card.qid === analysisItem);
        if (row) actions.practice(itemsForRows(state, [row]));
        return;
      }
      if (priorityPractice) {
        actions.practice(priorityQueueItems(state, this.bucket, today));
        return;
      }
      const step = pagerStep(event, "data-priority-page");
      if (step) {
        this.priorityState.page += step;
        render();
      }
    });
    updateBucket();
  }
}
