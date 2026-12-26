import { topics } from "../domain/knowledge";
import { setIcon } from "obsidian";
import { attemptsForQuestion, compareTagStats, tagStats, type TagMetric, type TagStat } from "../domain/review";
import {
  filterQueueRows, priorityQueueItems, priorityRows, tagQueueItems,
  type PriorityBucket, type QueueRow, type ReviewSessionItem,
} from "../domain/review-queue";
import type { NotebookState } from "../types";
import { addDays, diffDays, escapeHtml, questionDisplayTitle } from "../utils";
import { mountTagBar } from "./analysis-chart";
import { actionButton, collapsibleCard, iconButton, linkButton, searchBox, taskRow } from "./components";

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
  if (!total || (kind === "priority" && total <= PAGE_SIZE)) return "";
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

function topicName(path: string): string {
  return path.substring(path.lastIndexOf("/") + 1) || path;
}

function tagRow(item: TagStat, name: string, count: number): string {
  const tag = escapeHtml(item.tag);
  const practice = count ? linkButton({
    label: `练 ${count} 题`, icon: "arrow-right",
    attrs: `data-analysis-tag-practice="${tag}" aria-label="练习${tag}的 ${count} 道待复习题"`,
  }) : linkButton({ label: "暂无", attrs: `data-analysis-tag-practice="${tag}" disabled aria-label="${tag}暂无待复习题"` });
  return `<div class="mn-analysis-tag-row">
    <div class="mn-analysis-topic" title="${tag}">
      <span class="mn-analysis-tag-name">${escapeHtml(name)}</span>
      <span class="mn-analysis-sample">${item.questions} 道题共答 ${item.attempts} 次</span>
    </div>
    <span class="mn-analysis-wrong"><span class="mn-visually-hidden">答错</span>${item.wrong} 次</span>
    <div class="mn-analysis-tag-value">
      <span class="mn-visually-hidden">错误率</span><strong>${item.rate}%</strong>
      <div class="mn-analysis-tag-bar"><canvas aria-hidden="true"></canvas></div>
    </div>
    ${practice}
  </div>`;
}

function recentResults(state: NotebookState, qid: string): string {
  const recent = attemptsForQuestion(state.attempts, qid).slice(-5);
  if (!recent.length) return "";
  const results = recent.map(attempt => attempt.is_correct ? "答对" : "答错");
  const icons = recent.map(attempt =>
    `<span data-icon="${attempt.is_correct ? "check" : "x"}" aria-hidden="true"></span>`).join("");
  return `<span class="mn-analysis-recent" title="从左到右由早到晚">最近 ${recent.length} 次
    <span class="mn-visually-hidden">从早到晚，${results.join("、")}</span>${icons}</span>`;
}

function priorityRow({ card, question }: QueueRow, bucket: PriorityBucket, today: string, state: NotebookState): string {
  const overdue = diffDays(today, card.schedule.due_date);
  const due = overdue > 0 ? `逾期 ${overdue} 天` : overdue === 0 ? "今天到期" : `到期日 ${escapeHtml(card.schedule.due_date)}`;
  const reason = bucket === "leech" ? `累计错 ${card.schedule.lapses} 次` : due;
  const tag = topics(question.tags)[0];
  const title = escapeHtml(questionDisplayTitle(question.stem));
  return taskRow({
    tag: "button",
    className: "mn-analysis-action-row",
    attrs: `data-analysis-item="${escapeHtml(card.qid)}" title="${title}"`,
    leading: '<span class="mn-analysis-detail" data-icon="chevron-right" aria-hidden="true"></span>',
    title: `<strong>${title}</strong>`,
    meta: `<span class="mn-analysis-source">第 ${question.question_no} 题${tag ? `<span title="${escapeHtml(tag)}">${escapeHtml(topicName(tag))}</span>` : ""}</span>
      <span class="mn-analysis-evidence"><span class="mn-analysis-reason">${reason}</span>${recentResults(state, card.qid)}</span>`,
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
    // 同名知识点即使分在不同页，也要显示完整路径。
    const nameCounts = new Map<string, number>();
    for (const { tag } of tags) {
      const name = topicName(tag);
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    const search = searchBox({ attrs: "data-analysis-tag-search", value: this.query, placeholder: "搜索知识点", ariaLabel: "搜索薄弱知识点" });
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-tags",
      title: "薄弱知识点",
      subtitle: `近 ${days} 天`,
      collapsed: collapsed.has("analysis-tags"),
      className: "mn-analysis-tag-card",
      actions: tags.length > PAGE_SIZE || this.query ? search : "",
      body: `<div class="mn-analysis-columns" role="group" aria-label="知识点排序" ${tags.length ? "" : "hidden"}>
        <span>知识点</span>
        <button type="button" class="mn-sort" data-tag-metric="wrong" aria-label="按答错次数从多到少排序">答错次数<span data-icon="arrow-down" aria-hidden="true"></span></button>
        <button type="button" class="mn-sort" data-tag-metric="rate" aria-label="按错误率从高到低排序">错误率<span data-icon="arrow-down" aria-hidden="true"></span></button>
        <span>待复习</span>
      </div><div class="mn-analysis-results"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-tag-card");
    const input = card.querySelector<HTMLInputElement>("[data-analysis-tag-search]");
    card.querySelectorAll<HTMLElement>("[data-icon]").forEach(icon => setIcon(icon, icon.dataset.icon));
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    const render = () => {
      this.destroy();
      const query = this.query.trim().toLowerCase();
      const filtered = query ? tags.filter(item => item.tag.toLowerCase().includes(query)) : tags;
      this.tagPage = Math.min(this.tagPage, Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1));
      const offset = this.tagPage * PAGE_SIZE;
      const page = filtered.slice(offset, offset + PAGE_SIZE);
      const list = page.map(item => {
        const name = topicName(item.tag);
        return tagRow(item, nameCounts.get(name) > 1 ? item.tag : name, counts.get(item.tag) ?? 0);
      }).join("");
      const empty = tags.length ? "没有匹配的知识点" : `近 ${days} 天暂无已分类的错题`;
      const footer = `<div class="mn-analysis-tag-footer">${pager(filtered.length, this.tagPage, "tag")}
        ${linkButton({ label: "管理知识点", attrs: "data-manage-topics" })}</div>`;
      renderList(results, (list || `<div class="mn-side-empty">${empty}</div>`) + footer);
      results.querySelectorAll<HTMLCanvasElement>("canvas").forEach((canvas, i) => {
        const item = page[i];
        try {
          this.bars.push(mountTagBar(canvas, item.wrong / item.attempts));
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
    input?.addEventListener("input", event => {
      if (!(event as InputEvent).isComposing) updateQuery();
    });
    input?.addEventListener("compositionend", updateQuery);
    card.addEventListener("click", event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled) return;
      const { tagMetric, analysisTagPractice, analysisTagPage } = button.dataset;
      if (button.hasAttribute("data-manage-topics")) actions.manage();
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
      card.querySelectorAll<HTMLButtonElement>("[data-tag-metric]").forEach(button => {
        button.setAttribute("aria-pressed", String(button.dataset.tagMetric === this.metric));
      });
      render();
    };
    updateMetric();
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
      this.priorityPage = 0;
    }
    root.insertAdjacentHTML("beforeend", collapsibleCard({
      id: "analysis-priority",
      title: "优先复习",
      subtitle: this.priorityOrder(),
      collapsed: collapsed.has("analysis-priority"),
      className: "mn-analysis-action-card",
      body: `<div class="mn-analysis-tools">
        <div class="mn-seg" role="group" aria-label="优先复习分类">
          <button type="button" class="mn-seg-btn" data-priority-tab="leech">多次答错 <b>${groups.leech.length}</b></button>
          <button type="button" class="mn-seg-btn" data-priority-tab="returned">巩固到期 <b>${groups.returned.length}</b></button>
        </div>
      </div><div class="mn-analysis-results"></div><div class="mn-analysis-start"></div>`,
    }));
    const card = root.querySelector<HTMLElement>(".mn-analysis-action-card");
    const results = card.querySelector<HTMLElement>(".mn-analysis-results");
    const render = () => {
      const group = groups[this.bucket];
      this.priorityPage = Math.min(this.priorityPage, Math.max(0, Math.ceil(group.length / PAGE_SIZE) - 1));
      const offset = this.priorityPage * PAGE_SIZE;
      const page = group.slice(offset, offset + PAGE_SIZE);
      const list = page.map(row => priorityRow(row, this.bucket, today, state)).join("");
      const empty = this.bucket === "leech" ? "暂无多次答错的题目" : "暂无到期的巩固题";
      renderList(results, list ? list + pager(group.length, this.priorityPage, "priority") : `<div class="mn-side-empty">${empty}</div>`);
    };
    const updateBucket = () => {
      const count = groups[this.bucket].length;
      card.querySelector(".mn-card-head-sub").textContent = count ? this.priorityOrder() : "";
      card.querySelectorAll<HTMLButtonElement>("[data-priority-tab]").forEach(button => {
        const active = button.dataset.priorityTab === this.bucket;
        button.classList.toggle("is-active", active);
        button.setAttribute("aria-pressed", String(active));
      });
      const start = card.querySelector<HTMLElement>(".mn-analysis-start");
      start.hidden = !count;
      start.innerHTML = actionButton({
        label: count > PAGE_SIZE ? `复习全部 ${count} 题` : `开始复习 ${count} 题`, variant: "primary", icon: "arrow-right",
        attrs: `data-priority-practice="${this.bucket}"${count ? "" : " disabled"}`,
      });
      setIcon(start.querySelector("[data-icon]"), "arrow-right");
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
