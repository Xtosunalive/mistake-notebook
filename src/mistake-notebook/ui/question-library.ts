import { App, FuzzySuggestModal, Notice } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { belongsTo, catalog, topics, UNCLASSIFIED } from "../domain/knowledge";
import type { ReviewSessionItem } from "../domain/review-queue";
import type { NotebookState, Paper, Question } from "../types";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, appliedFilterTags, emptyState, filterPopover, iconButton } from "./components";
import { mountLibraryTopics } from "./library-topics";
import { ManualTopicModal, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { TopicSuggestions } from "./topic-suggestions";
import { pagerHtml, paginate, pagerStep, type PageMetrics, type PageState } from "./paging";

const modes = { all: "全部题目", paper: "按卷子", topics: "按知识点", mistakes: "错题本" };
const filters = { all: "全部", missing: "未分类", fresh: "未作答", wrong: "曾答错" };
type Mode = keyof typeof modes;
type Filter = keyof typeof filters;
const ROW_METRICS: PageMetrics = { row: 73, rowNarrow: 112, reserve: 56 };
const PAPER_METRICS: PageMetrics = { row: 255, rowNarrow: 390, reserve: 48 };

interface LibraryActions {
  analysis: TopicAnalysis;
  render: () => void;
  hydrate: (root: HTMLElement) => void;
  notebook: () => void;
  choosePaper: (id: string) => void;
  manage: () => void;
  save: SaveKnowledge;
  edit: (question?: Question) => void;
  detail: (qid: string, paperId?: string) => void;
  practice: (items: ReviewSessionItem[]) => void;
}

class ScopePicker extends FuzzySuggestModal<string> {
  constructor(app: App, private choices: Map<string, string>, private choose: (value: string) => void) {
    super(app);
    this.setPlaceholder("搜索");
  }
  getItems() { return [...this.choices.keys()]; }
  getItemText(key: string) { return this.choices.get(key); }
  onChooseItem(key: string) { this.choose(key); }
}

export class QuestionLibrary {
  mode: Mode = "all";
  private path = "";
  private query = "";
  private filter: Filter = "all";
  private popQuery = "";
  private pageState: PageState = { page: 0, size: 0 };
  private focusQid = "";
  private redraw: (() => void) | null = null;

  open(mode: Mode, focusId = "", state?: NotebookState, paperId?: string): void {
    this.mode = mode;
    this.query = "";
    this.filter = "all";
    this.popQuery = "";
    this.pageState.page = 0;
    this.focusQid = "";
    if (focusId && state) {
      const link = state.paper_links.find(item => item.paper_id === paperId && item.qid === focusId);
      if (link) this.focusQid = focusId;
    }
  }

  /** 容器高度变化时只重画当前页，保留筛选、输入与勾选。 */
  relayout(): void {
    if (this.mode === "mistakes") return;
    this.redraw?.();
  }

  render(app: App, root: HTMLElement, state: NotebookState, paper: Paper | undefined, actions: LibraryActions): void {
    const mistakes = this.mode === "mistakes";
    if (mistakes) actions.notebook();
    else root.empty();

    const byPaper = this.mode === "paper";
    const byTopic = this.mode === "topics";
    const tagList = [...new Set(state.questions.flatMap(q => topics(q.tags)))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const hasUncat = state.questions.some(q => !topics(q.tags).length);
    if (this.path && this.path !== UNCLASSIFIED && !tagList.includes(this.path)) this.path = "";
    if (this.path === UNCLASSIFIED && !hasUncat) this.path = "";
    const links = new Map<string, { paperId: string; order: number }>();
    const papers = new Set(state.papers.map(p => p.id));
    for (const link of state.paper_links) {
      if (!papers.has(link.paper_id) || (byPaper && link.paper_id !== paper?.id)) continue;
      if (!links.has(link.qid)) links.set(link.qid, { paperId: link.paper_id, order: link.order });
    }
    const scopeQuestions = byPaper ? state.questions.filter(q => links.has(q.qid)) : state.questions;
    const pointMatched = (q: Question) => !this.path
      || (this.path === UNCLASSIFIED ? !topics(q.tags).length : q.tags.some(tag => belongsTo(tag, this.path)));
    const questions = state.questions.filter(pointMatched);
    const pool = byPaper ? questions.filter(q => links.has(q.qid)).sort((a, b) => links.get(a.qid).order - links.get(b.qid).order) : questions;
    const numberFor = (q: Question) => byPaper ? "第 " + links.get(q.qid).order + " 题" : "#" + q.question_no;
    const answered = new Set(state.attempts.map(attempt => attempt.qid));
    const wrong = new Set(state.attempts.filter(attempt => !attempt.is_correct).map(attempt => attempt.qid));
    const pending = pool.filter(q => !topics(q.tags).length);
    const job = byPaper && paper ? actions.analysis.status(paper.id, pending) : null;

    const mistakeIds = new Set(state.paper_links.filter(link => link.paper_id === paper?.id).map(link => link.qid));
    const mistakeCards = new Set(state.cards.filter(card => card.in_notebook).map(card => card.qid));
    const mistakeRows = mistakes ? state.questions.filter(q => mistakeIds.has(q.qid) && mistakeCards.has(q.qid)) : [];
    const appliedTags = () => {
      const tags: Array<{ kind: string; label: string }> = [];
      if (this.filter !== "all") tags.push({ kind: "filter", label: filters[this.filter] });
      if (this.path) tags.push({ kind: "point", label: this.path === UNCLASSIFIED ? UNCLASSIFIED : this.path.split("/").join(" / ") });
      if (this.query.trim()) tags.push({ kind: "search", label: "搜：" + this.query.trim() });
      return tags;
    };

    const top = root.createDiv({ cls: "mn-library-top" });
    root.prepend(top);
    const bar = top.createDiv({ cls: "mn-filter-bar" });
    const aiDisabled = mistakes ? !mistakeRows.length : !pool.length || Boolean(job?.running);
    bar.innerHTML = `<div class="mn-text-seg" role="group" aria-label="题库看法">${Object.entries(modes).map(([key, label]) =>
      `<button class="mn-text-seg-btn${this.mode === key ? " is-active" : ""}" type="button" aria-pressed="${this.mode === key}" data-library-mode="${key}">${label}</button>`).join("")}</div>
      <div class="mn-library-actions">
        ${mistakes ? "" : filterPopover({
          id: "mn-lib-filter",
          placeholder: "输入搜条件或知识点…",
          searchLabel: "搜索筛选条件",
          queryLabel: "搜题目",
          queryPlaceholder: "搜题干、卷子名…",
          queryAriaLabel: "搜索题库",
          queryValue: this.query,
          count: appliedTags().length,
        })}
        ${actionButton({ label: "AI 给题目分类", icon: "sparkles", size: "sm", variant: "primary", attrs: "data-ai" + (aiDisabled ? " disabled" : "") })}
        ${actionButton({ label: "新增题目", icon: "plus", size: "sm", attrs: "data-new-question" })}
        ${actionButton({ label: "管理知识点", size: "sm", attrs: "data-manage-topics" })}
      </div>`;
    bar.querySelectorAll<HTMLElement>("[data-library-mode]").forEach(button => button.onclick = () => {
      this.open(button.dataset.libraryMode as Mode);
      actions.render();
    });
    bar.querySelector<HTMLButtonElement>("[data-new-question]").onclick = () => actions.edit();
    bar.querySelector<HTMLButtonElement>("[data-manage-topics]").onclick = () => actions.manage();
    bar.querySelector<HTMLButtonElement>("[data-ai]").onclick = () => {
      if (mistakes) {
        if (!mistakeRows.length) return void new Notice("本卷暂无待复习题目。可在「按卷子」中整理整卷");
        new TopicSuggestions(app, mistakeRows, catalog(state), actions.save, q => "#" + q.question_no).open();
        return;
      }
      if (!pool.length) return void new Notice("当前范围没有题目");
      new TopicSuggestions(app, pool, catalog(state), actions.save, numberFor).open();
    };
    actions.hydrate(bar);
    if (mistakes) return;

    const appliedEl = top.createDiv({ cls: "mn-applied-tags" });
    const panel = root.createDiv({ cls: "mn-card mn-library-panel" });
    panel.innerHTML = `<div class="mn-library-coverage"></div><div data-results></div>`;
    const anchor = bar.querySelector<HTMLElement>("[data-filter-anchor]");
    const pop = anchor?.querySelector<HTMLElement>("[data-filter-pop]");
    const toggle = anchor?.querySelector<HTMLButtonElement>("[data-filter-toggle]");
    const popSearch = anchor?.querySelector<HTMLInputElement>("[data-filter-search]");
    const popList = anchor?.querySelector<HTMLElement>("[data-filter-list]");
    const queryInput = anchor?.querySelector<HTMLInputElement>("[data-query]");
    const results = panel.querySelector<HTMLElement>("[data-results]");
    if (!anchor || !pop || !toggle || !popSearch || !popList || !queryInput || !results) return;
    const selected = new Set<string>();

    const renderApplied = () => {
      const tags = appliedTags();
      const countEl = toggle.querySelector<HTMLElement>("[data-filter-count]");
      if (countEl) countEl.textContent = tags.length ? ` ${tags.length}` : "";
      toggle.classList.toggle("has-count", tags.length > 0);
      appliedEl.innerHTML = appliedFilterTags(tags, "data-lib-clear");
      actions.hydrate(appliedEl);
    };
    appliedEl.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest<HTMLElement>("[data-lib-clear]");
      if (!button) return;
      const kind = button.dataset.libClear;
      if (kind === "filter") this.filter = "all";
      else if (kind === "point") this.path = "";
      else this.query = "";
      this.pageState.page = 0;
      actions.render();
    });

    const draw = () => {
      const key = this.query.trim().toLowerCase();
      const rows = (this.filter === "missing" ? pending : pool).filter(q => {
        if (this.filter === "fresh" && answered.has(q.qid)) return false;
        if (this.filter === "wrong" && !wrong.has(q.qid)) return false;
        return !key || [q.stem, numberFor(q), ...topics(q.tags)].some(text => text.toLowerCase().includes(key));
      });
      renderApplied();
      if (!rows.length) {
        results.innerHTML = emptyState(pool.length ? "没有匹配的题目" : "暂无题目", "");
        return;
      }
      const metrics = byPaper ? PAPER_METRICS : ROW_METRICS;
      let slice = paginate(rows, this.pageState, results, metrics);
      if (this.focusQid) {
        const index = rows.findIndex(q => q.qid === this.focusQid);
        this.focusQid = "";
        if (index >= 0) {
          this.pageState.page = Math.floor(index / this.pageState.size);
          slice = paginate(rows, this.pageState, results, metrics);
        }
      }
      const start = slice.page * slice.size;
      const practice = rows.flatMap(({ qid }) => {
        if (selected.size && !selected.has(qid)) return [];
        const link = links.get(qid);
        return link ? [{ qid, paperId: link.paperId }] : [];
      });
      const picked = rows.filter(q => selected.has(q.qid));
      results.innerHTML = `<div class="mn-library-bar mn-library-bulk">
        <label><input type="checkbox" data-all> ${selected.size ? `已选 ${selected.size} 题` : `全选 ${rows.length} 题`}</label>
        ${selected.size ? actionButton({ label: "关联知识点", size: "sm", attrs: "data-batch" }) : ""}
        ${selected.size ? actionButton({ label: "手动标注知识点", size: "sm", attrs: "data-batch-manual" }) : ""}
        ${actionButton({ label: `练习 ${practice.length} 题`, variant: "primary", size: "sm", attrs: "data-practice" + (practice.length ? "" : " disabled") })}
      </div>${slice.items.map((q, offset) => {
        const index = start + offset;
        const names = topics(q.tags);
        const number = numberFor(q);
        const status = wrong.has(q.qid) ? "曾答错" : answered.has(q.qid) ? "已答对" : "未作答";
        return `<div class="mn-library-row" data-row="${index}" data-notebook-qid="${escapeHtml(q.qid)}">
          <input type="checkbox" aria-label="选择${number}" ${selected.has(q.qid) ? "checked" : ""}>
          <div><button class="mn-question-link" type="button" data-detail>${escapeHtml(questionDisplayTitle(q.stem))}</button>
          <div class="mn-library-info"><span>${number}</span><span>${status}</span>
          <span class="mn-library-tag">${escapeHtml(names.join("、") || UNCLASSIFIED)}</span></div></div>
          ${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}</div>`;
      }).join("")}${pagerHtml("data-lib-page", slice)}`;
      const all = results.querySelector<HTMLInputElement>("[data-all]");
      all.checked = selected.size === rows.length;
      all.indeterminate = selected.size > 0 && !all.checked;
      all.onchange = () => {
        selected.clear();
        if (all.checked) rows.forEach(q => selected.add(q.qid));
        draw();
      };
      results.onclick = event => {
        const target = event.target as HTMLElement;
        const step = pagerStep(event, "data-lib-page");
        if (step) {
          this.pageState.page += step;
          draw();
          return;
        }
        if (target.closest("[data-practice]")) actions.practice(practice);
        if (target.closest("[data-batch]")) {
          const qids = [...selected];
          new TopicPicker(app, catalog(state), path => {
            void actions.save({ kind: "add", path, qids }).catch(error => new Notice(error.message));
          }, false).open();
        }
        if (target.closest("[data-batch-manual]")) {
          new ManualTopicModal(app, state, picked, actions.save).open();
        }
        const row = target.closest<HTMLElement>("[data-row]");
        if (!row) return;
        const question = rows[Number(row.dataset.row)];
        if (target.closest("[data-edit]")) actions.edit(question);
        if (target.closest("[data-detail]")) actions.detail(question.qid, byPaper ? paper?.id : undefined);
        if (target.matches('input[type="checkbox"]')) {
          if (selected.has(question.qid)) selected.delete(question.qid);
          else selected.add(question.qid);
          draw();
          results.querySelector<HTMLInputElement>(`[data-row="${row.dataset.row}"] input`)?.focus({ preventScroll: true });
        }
      };
      actions.hydrate(results);
    };

    const drawPopList = () => {
      const keyword = this.popQuery.trim().toLowerCase();
      const nodes = [...tagList, ...(hasUncat ? [UNCLASSIFIED] : [])];
      const visible = nodes.filter(node => !keyword || node.toLowerCase().includes(keyword)
        || nodes.some(other => other !== node && belongsTo(other, node) && other.toLowerCase().includes(keyword)));
      const statusEntries = Object.entries(filters).filter(([, label]) => !keyword || label.toLowerCase().includes(keyword));
      const statusCount = (key: Filter) => key === "all" ? scopeQuestions.length
        : key === "missing" ? scopeQuestions.filter(q => !topics(q.tags).length).length
        : key === "fresh" ? scopeQuestions.filter(q => !answered.has(q.qid)).length
        : scopeQuestions.filter(q => wrong.has(q.qid)).length;
      let statusHtml = "";
      if (statusEntries.length) {
        statusHtml = `<span class="mn-pop-label">状态</span>${statusEntries.map(([key, label]) => {
          const on = this.filter === key;
          return `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-filter="${key}" aria-pressed="${on}"><span class="mn-pop-name">${label}</span><span class="mn-pop-count">${statusCount(key as Filter)}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }).join("")}`;
      }
      let pointHtml = "";
      if (!keyword || "全部知识点".includes(keyword) || visible.length) {
        let rowsHtml = "";
        if (!keyword || "全部知识点".includes(keyword)) {
          const on = !this.path;
          rowsHtml += `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-point="" aria-pressed="${on}"><span class="mn-pop-name">全部知识点</span><span class="mn-pop-count">${scopeQuestions.length}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }
        rowsHtml += visible.map(node => {
          const on = this.path === node;
          const depth = node === UNCLASSIFIED ? 1 : node.split("/").length;
          const leaf = node === UNCLASSIFIED ? node : node.split("/").pop() || node;
          const count = scopeQuestions.filter(q => node === UNCLASSIFIED ? !topics(q.tags).length : q.tags.some(tag => belongsTo(tag, node))).length;
          return `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-point="${escapeHtml(node)}" aria-pressed="${on}" style="padding-left:${10 + (depth - 1) * 18}px" title="完整路径：${escapeHtml(node.split("/").join(" / "))}"><span class="mn-pop-name">${escapeHtml(leaf)}</span><span class="mn-pop-count">${count}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }).join("");
        pointHtml = `<span class="mn-pop-label">知识点</span>${rowsHtml}`;
      }
      popList.innerHTML = statusHtml || pointHtml ? statusHtml + pointHtml : `<div class="mn-pop-empty">没有符合的条件</div>`;
      actions.hydrate(popList);
    };
    const setPopOpen = (open: boolean) => {
      pop.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (!open) return;
      popSearch.value = this.popQuery;
      drawPopList();
      window.setTimeout(() => popSearch.focus(), 30);
    };
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      setPopOpen(pop.hidden);
    });
    popSearch.addEventListener("input", event => {
      if (!(event as InputEvent).isComposing) {
        this.popQuery = popSearch.value;
        drawPopList();
      }
    });
    popSearch.addEventListener("compositionend", () => {
      this.popQuery = popSearch.value;
      drawPopList();
    });
    popList.addEventListener("click", event => {
      const target = event.target as HTMLElement;
      const filterButton = target.closest<HTMLElement>("[data-lib-filter]");
      if (filterButton) {
        this.filter = filterButton.dataset.libFilter as Filter;
        this.pageState.page = 0;
        setPopOpen(false);
        actions.render();
        return;
      }
      const pointButton = target.closest<HTMLElement>("[data-lib-point]");
      if (pointButton) {
        this.path = pointButton.dataset.libPoint || "";
        this.pageState.page = 0;
        setPopOpen(false);
        actions.render();
      }
    });
    queryInput.addEventListener("input", event => {
      if ((event as InputEvent).isComposing) return;
      this.query = queryInput.value;
      this.pageState.page = 0;
      selected.clear();
      draw();
    });
    queryInput.addEventListener("compositionend", () => {
      this.query = queryInput.value;
      this.pageState.page = 0;
      selected.clear();
      draw();
    });
    queryInput.addEventListener("keydown", event => {
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        setPopOpen(false);
      }
    });

    const selectedPath = this.path || "全部知识点";
    const scopes = new Map<string, string>();
    if (byPaper) state.papers.forEach(p => scopes.set(p.id, p.title));
    if (byTopic) {
      scopes.set("", `全部知识点　${state.questions.length} 题`);
      tagList.forEach(tag => scopes.set(tag, `${tag}　${state.questions.filter(q => q.tags.some(item => belongsTo(item, tag))).length} 题`));
      if (hasUncat) scopes.set(UNCLASSIFIED, `${UNCLASSIFIED}　${state.questions.filter(q => !topics(q.tags).length).length} 题`);
    }
    mountLibraryTopics(app, panel.querySelector(".mn-library-coverage"), {
      scope: byPaper ? paper?.title || "暂无卷子" : byTopic ? (this.path === UNCLASSIFIED ? UNCLASSIFIED : selectedPath.split("/").join(" / ")) : "",
      total: pool.length,
      pending: pending.length,
      job,
      refresh: actions.render,
      review: () => new TopicSuggestions(app, pool, catalog(state), actions.save, numberFor, job?.suggestions || []).open(),
      retry: () => {
        if (!paper) return;
        void actions.analysis.start(paper.id, true);
        actions.render();
      },
    });
    const scope = panel.querySelector<HTMLButtonElement>("[data-scope]");
    if (scope) scope.onclick = () => new ScopePicker(app, scopes, key => {
      this.open(this.mode);
      if (byPaper) actions.choosePaper(key);
      else this.path = key;
      actions.render();
    }).open();
    this.redraw = draw;
    draw();
  }
}