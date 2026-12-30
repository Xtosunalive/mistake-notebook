import { App, FuzzySuggestModal, Notice } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { belongsTo, catalog, topicBranches, topics, UNCLASSIFIED } from "../domain/knowledge";
import { tagQueueItems, type ReviewSessionItem } from "../domain/review-queue";
import { matchesQuestionSearch } from "../domain/question-search";
import type { NotebookState, Paper, PracticePackage, Question } from "../types";
import { batchResultMessage, runBatch } from "./batch";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, appliedFilterTags, collapsibleCard, emptyState, filterPopover, iconButton, searchBox } from "./components";
import { LibraryAnswers, type AnswerActions } from "./library-answers";
import { bindLibrarySearch } from "./library-search";
import { ConfirmActionModal } from "./modals";
import { PRACTICE_LABELS } from "./practice-labels";
import { ManualTopicModal, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { TopicSuggestions } from "./topic-suggestions";
import { pagerHtml, paginate, pagerStep, type PageMetrics, type PageState } from "./paging";

const filters = { all: "全部", missing: "未分类", fresh: "未作答", wrong: "曾答错", notebook: "错题本中" };
type Filter = keyof typeof filters;
const ROW_METRICS: PageMetrics = { row: 73, rowNarrow: 112, reserve: 56 };

interface LibraryActions extends AnswerActions {
  analysis: TopicAnalysis;
  hydrate: (root: HTMLElement) => void;
  manage: () => void;
  save: SaveKnowledge;
  edit: (question?: Question) => void;
  detail: (qid: string, paperId?: string) => void;
  toggleArchive: (qid: string, archived: boolean) => void;
  practice: (items: ReviewSessionItem[]) => void;
  choosePaper: (id: string) => void;
  createPracticePack: (scope: string, items: ReviewSessionItem[]) => Promise<PracticePackage>;
  openPracticePacks: () => void;
}

class ScopePicker extends FuzzySuggestModal<string> {
  constructor(app: App, private choices: Map<string, string>, private choose: (value: string) => void) {
    super(app);
    this.setPlaceholder("搜索卷子");
  }

  getItems() { return [...this.choices.keys()]; }
  getItemText(key: string) { return this.choices.get(key) || key; }
  onChooseItem(key: string) { this.choose(key); }
}

export class QuestionLibrary {
  view: "list" | "notebook" = "list";
  scopeId = "";
  private path = "";
  private query = "";
  private filter: Filter = "all";
  private popQuery = "";
  private pageState: PageState = { page: 0, size: 0 };
  private focusQid = "";
  private answers = new LibraryAnswers();
  private redraw: (() => void) | null = null;

  open(focusId = "", state?: NotebookState, paperId?: string): void {
    this.answers.reset();
    this.path = "";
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

  relayout(): void {
    this.redraw?.();
  }

  render(app: App, root: HTMLElement, state: NotebookState, paper: Paper | undefined, actions: LibraryActions): void {
    root.empty();
    const notebookView = this.view === "notebook";
    const byPaper = Boolean(this.scopeId && paper?.id === this.scopeId);
    const tagList = [...new Set(catalog(state).flatMap(topicBranches))]
      .sort((left, right) => left.localeCompare(right, "zh-CN"));
    const hasUncat = state.questions.some(question => !topics(question.tags).length);
    if (this.path && this.path !== UNCLASSIFIED && !tagList.includes(this.path)) this.path = "";
    if (this.path === UNCLASSIFIED && !hasUncat) this.path = "";

    const papers = new Map(state.papers.map(item => [item.id, item] as const));
    const paperQuestions = new Map<string, Set<string>>();
    const questionPapers = new Map<string, string[]>();
    const known = new Set(state.questions.map(question => question.qid));
    const links = new Map<string, { paperId: string; order: number }>();
    for (const link of state.paper_links) {
      const linkedPaper = papers.get(link.paper_id);
      if (!linkedPaper || !known.has(link.qid)) continue;
      if (!paperQuestions.has(link.paper_id)) paperQuestions.set(link.paper_id, new Set());
      paperQuestions.get(link.paper_id).add(link.qid);
      if (byPaper && link.paper_id !== paper?.id) continue;
      if (!questionPapers.has(link.qid)) questionPapers.set(link.qid, []);
      questionPapers.get(link.qid).push(linkedPaper.title);
      if (!links.has(link.qid)) links.set(link.qid, { paperId: link.paper_id, order: link.order });
    }
    const scopeQuestions = state.questions
      .filter(question => links.has(question.qid))
      .sort((left, right) => byPaper
        ? (links.get(left.qid)?.order || 0) - (links.get(right.qid)?.order || 0)
        : left.question_no - right.question_no);
    const answered = new Set(state.attempts.map(attempt => attempt.qid));
    const wrong = new Set(state.attempts.filter(attempt => !attempt.is_correct).map(attempt => attempt.qid));
    const notebookQids = new Set(state.cards.filter(card => card.in_notebook).map(card => card.qid));
    const pending = scopeQuestions.filter(question => !topics(question.tags).length);
    const job = byPaper && paper ? actions.analysis.status(paper.id, pending) : null;
    const numberFor = (question: Question) => byPaper
      ? `第 ${links.get(question.qid)?.order ?? 0} 题`
      : `#${question.question_no}`;
    const pointMatched = (question: Question) => !this.path
      || (this.path === UNCLASSIFIED ? !topics(question.tags).length : question.tags.some(tag => belongsTo(tag, this.path)));
    const searchMatched = (question: Question) => {
      return matchesQuestionSearch(state, question, this.query, {
        paperTitles: questionPapers.get(question.qid) ?? [],
        numbers: [numberFor(question)],
      });
    };
    const filterMatched = (question: Question, key: Filter) => key === "all" ? true
      : key === "missing" ? !topics(question.tags).length
      : key === "fresh" ? !answered.has(question.qid)
      : key === "wrong" ? wrong.has(question.qid)
      : notebookQids.has(question.qid);
    const rowsFor = (except?: "filter" | "point") => scopeQuestions.filter(question =>
      (except === "filter" || filterMatched(question, this.filter)) && (except === "point" || pointMatched(question)) && searchMatched(question));
    const contextFor = (question: Question) => byPaper ? topics(question.tags).join("、") || UNCLASSIFIED : questionPapers.get(question.qid).join("、");
    const appliedTags = () => {
      const tags: Array<{ kind: string; label: string }> = [];
      if (this.filter !== "all") tags.push({ kind: "filter", label: filters[this.filter] });
      if (this.path) tags.push({ kind: "point", label: this.path === UNCLASSIFIED ? UNCLASSIFIED : this.path.split("/").join(" / ") });
      return tags;
    };

    const top = root.createDiv({ cls: "mn-library-top" });
    const scopeLabel = byPaper ? paper?.title || "全部卷子" : "全部卷子";
    const scopeCount = scopeQuestions.length;
    top.innerHTML = `<div class="mn-page-head mn-library-page-head"><h1>题库</h1><div class="mn-library-coverage">${actionButton({ label: PRACTICE_LABELS.title, size: "sm", attrs: "data-paper-marks" })}${iconButton({ label: "新增题目", icon: "plus", attrs: "data-new-question" })}</div></div>
      <div class="mn-library-bar">
        <button class="mn-scope-button" type="button" data-scope aria-label="选择卷子范围：${escapeHtml(scopeLabel)}" title="${escapeHtml(scopeLabel)}"><span class="mn-scope-name">${escapeHtml(scopeLabel)}</span><span class="mn-scope-count">${scopeCount} 题</span></button>
        ${filterPopover({
          id: "mn-lib-filter",
          placeholder: "输入搜条件或知识点…",
          searchLabel: "搜索筛选条件",
          queryLabel: "搜题目",
          queryPlaceholder: "搜题干、选项、答案、解析、错因、卷子名…",
          queryAriaLabel: "搜索题库",
          queryValue: this.query,
          count: appliedTags().length,
          showQuery: false,
          showClear: true,
          doneLabel: "完成",
          manageLabel: "管理知识点",
        })}
        <div class="mn-applied-tags" data-applied></div>
        <div class="mn-library-search-wrap">
          ${iconButton({ label: "搜索题库", icon: "search", attrs: "data-search-toggle aria-expanded=\"false\"" })}
          ${searchBox({ attrs: "data-lib-query", value: this.query, placeholder: "搜题干、选项、答案、解析、错因、卷子名…", ariaLabel: "搜索题库", className: "mn-library-search" })}
          ${iconButton({ label: "清空搜索", icon: "x", attrs: "data-search-clear" })}
        </div>
        <div class="mn-text-seg mn-library-view-seg" role="group" aria-label="题库看法">
          <button class="mn-text-seg-btn${notebookView ? "" : " is-active"}" type="button" aria-pressed="${!notebookView}" data-library-view="list">题目列表</button>
          <button class="mn-text-seg-btn${notebookView ? " is-active" : ""}" type="button" aria-pressed="${notebookView}" data-library-view="notebook">错题作答<span class="mn-text-seg-count"></span></button>
        </div>
      </div>`;
    top.querySelector<HTMLButtonElement>("[data-new-question]").onclick = () => actions.edit();
    top.querySelector<HTMLButtonElement>("[data-paper-marks]").onclick = actions.openPracticePacks;
    const bar = top.querySelector<HTMLElement>(".mn-library-bar");
    const appliedEl = top.querySelector<HTMLElement>("[data-applied]")!;
    const scopeButton = top.querySelector<HTMLButtonElement>("[data-scope]")!;
    actions.hydrate(top);

    const panel = root.createDiv({ cls: "mn-library-panel" });
    panel.innerHTML = `<div data-results></div>`;
    const anchor = top.querySelector<HTMLElement>("[data-filter-anchor]");
    const pop = anchor?.querySelector<HTMLElement>("[data-filter-pop]");
    const toggle = anchor?.querySelector<HTMLButtonElement>("[data-filter-toggle]");
    const popSearch = anchor?.querySelector<HTMLInputElement>("[data-filter-search]");
    const popList = anchor?.querySelector<HTMLElement>("[data-filter-list]");
    const results = panel.querySelector<HTMLElement>("[data-results]");
    if (!anchor || !pop || !toggle || !popSearch || !popList || !results) return;
    const selected = new Set<string>();
    const syncSearch = bindLibrarySearch(bar, value => {
      this.query = value;
      this.pageState.page = 0;
      selected.clear();
      draw();
    });
    const resetFilters = () => {
      this.filter = "all";
      this.path = "";
      this.query = "";
      this.pageState.page = 0;
      draw();
    };
    panel.onclick = event => {
      const step = pagerStep(event, "data-lib-page");
      if (step) {
        this.pageState.page += step;
        draw();
        panel.scrollIntoView({ block: "start" });
      }
      if ((event.target as Element).closest("[data-lib-reset]")) resetFilters();
    };

    const renderApplied = () => {
      const tags = appliedTags();
      bar.classList.toggle("has-tags", tags.length > 0);
      syncSearch(this.query);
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
      this.pageState.page = 0;
      draw();
    });

    const draw = () => {
      const matches = rowsFor();
      const mistakes = matches.filter(question => notebookQids.has(question.qid));
      const candidates = notebookView && this.filter === "notebook" ? rowsFor("filter") : matches;
      const rows = notebookView ? candidates.filter(question => notebookQids.has(question.qid) || this.answers.submitted(question.qid)) : matches;
      top.querySelector(".mn-text-seg-count").textContent = String(mistakes.length);
      const visible = new Set(rows.map(question => question.qid));
      for (const qid of selected) if (!visible.has(qid)) selected.delete(qid);
      renderApplied();
      const hasFilter = appliedTags().length > 0 || Boolean(this.query.trim());
      const head = notebookView ? `<div class="mn-notebook-head mn-library-notebook-head"><span class="mn-page-meta">${escapeHtml(scopeLabel)} ${mistakes.length} 题</span>
        ${mistakes.length ? actionButton({ label: `练这些错题（${mistakes.length} 题）`, variant: "primary", attrs: "data-notebook-practice" }) : ""}</div>` : "";
      if (!rows.length) {
        const message = notebookView ? hasFilter ? "没找到符合的错题" : "这里没有错题了" : hasFilter ? "没有匹配的题目" : "暂无题目";
        results.innerHTML = head + emptyState(message, "", hasFilter ? actionButton({ label: "清除筛选", attrs: "data-lib-reset" }) : "");
        return;
      }
      const practiceItems = (questions: Question[]) => questions.map(({ qid }) => ({ qid, paperId: links.get(qid).paperId }));
      if (notebookView) {
        const metrics = this.answers.metrics(rows, this.pageState, actions.collapsed);
        const slice = paginate(rows, this.pageState, results, metrics);
        results.innerHTML = head + slice.items.map(question => this.answers.card(question, numberFor(question), contextFor(question), actions.collapsed)).join("") + pagerHtml("data-lib-page", slice);
        const practice = results.querySelector<HTMLButtonElement>("[data-notebook-practice]");
        if (practice) practice.onclick = () => actions.practice(practiceItems(mistakes));
        this.answers.bind(results, slice.items, qid => links.get(qid).paperId, actions);
        actions.hydrate(results);
        return;
      }
      let slice = paginate(rows, this.pageState, results, ROW_METRICS);
      if (this.focusQid) {
        const index = rows.findIndex(question => question.qid === this.focusQid);
        this.focusQid = "";
        if (index >= 0) {
          this.pageState.page = Math.floor(index / this.pageState.size);
          slice = paginate(rows, this.pageState, results, ROW_METRICS);
        }
      }
      const start = slice.page * slice.size;
      const picked = rows.filter(question => selected.has(question.qid));
      const due = this.path && this.path !== UNCLASSIFIED ? tagQueueItems(state, this.path).filter(item => visible.has(item.qid)) : [];
      const visibleUncat = rows.filter(question => !topics(question.tags).length).length;
      const aiDisabled = Boolean(job?.running);
      const batch = selected.size ? `<div class="mn-library-bulk">
          ${actionButton({ label: "关联知识点", size: "sm", attrs: "data-batch" })}
          ${actionButton({ label: "移出分类", size: "sm", attrs: "data-batch-remove" })}
          ${actionButton({ label: "手动标注知识点", size: "sm", attrs: "data-batch-manual" })}
          ${actionButton({ label: `练习 ${picked.length} 题`, variant: "primary", size: "sm", attrs: "data-practice" })}
          ${actionButton({ label: "生成重练包", size: "sm", attrs: "data-practice-pack" })}
          ${actionButton({ label: "取消选择", size: "sm", attrs: "data-batch-cancel" })}</div>` : "";
      const table = collapsibleCard({ id: "lib-list", collapsed: actions.collapsed.has("lib-list"), className: "mn-library-table",
        headLead: `<label><input type="checkbox" data-all> ${selected.size ? `已选 ${selected.size} 题` : `全选 ${rows.length} 题`}</label>`,
        actions: `
          ${job?.running ? `<span class="mn-topic-hint">AI 正在分析…</span>${actionButton({ label: "取消分析", size: "sm", attrs: "data-ai-cancel" })}` : ""}
          <span class="mn-library-coverage">已分类 <span class="mn-num">${rows.length - visibleUncat}</span>，未分类 <span class="mn-num">${visibleUncat}</span></span>
          ${visibleUncat ? actionButton({ label: "AI 给题目分类", icon: "sparkles", size: "sm", variant: "primary", attrs: "data-ai" + (aiDisabled ? " disabled" : "") }) : ""}
        `,
        body: slice.items.map((question, offset) => {
          const index = start + offset;
          const number = numberFor(question);
          const context = contextFor(question);
          const card = state.cards.find(entry => entry.qid === question.qid);
          const archived = card?.status === "archived";
          return `<div class="mn-library-row" data-row="${index}" data-notebook-qid="${escapeHtml(question.qid)}">
            <input type="checkbox" aria-label="选择${number}" ${selected.has(question.qid) ? "checked" : ""}>
            <div><button class="mn-question-link" type="button" data-detail>${escapeHtml(questionDisplayTitle(question.stem))}</button>
            <div class="mn-library-info"><span>${number}</span><span>${escapeHtml(context)}</span></div></div>
            <span class="mn-library-actions">${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}${card ? iconButton({
              label: archived ? "恢复复习卡" : "归档复习卡",
              icon: archived ? "archive-restore" : "archive",
              attrs: archived ? `data-card-restore="${question.qid}"` : `data-card-archive="${question.qid}"`,
            }) : ""}</span></div>`;
        }).join("") + pagerHtml("data-lib-page", slice),
      });
      const practicePoint = due.length ? actionButton({ label: `练这个知识点待复习（${due.length} 题）`, variant: "primary", attrs: "data-practice-point" }) : "";
      results.innerHTML = practicePoint + table + batch;
      const all = results.querySelector<HTMLInputElement>("[data-all]");
      if (all) {
        all.checked = selected.size === rows.length;
        all.indeterminate = selected.size > 0 && !all.checked;
        all.onchange = () => {
          selected.clear();
          if (all.checked) rows.forEach(question => selected.add(question.qid));
          draw();
        };
      }
      results.onclick = event => {
        const target = event.target as HTMLElement;
        if (target.closest("[data-batch-cancel]")) {
          selected.clear();
          draw();
          return;
        }
        if (target.closest("[data-practice]")) actions.practice(practiceItems(picked));
        if (target.closest("[data-practice-pack]")) {
          const items = practiceItems(picked);
          new ConfirmActionModal(app, "生成重练包？",
            `从「${scopeLabel}」按列表顺序导出跨页勾选的 ${items.length} 题，生成学生卷和答案解析卷两份 Markdown。学生卷不附答案。`,
            "生成重练包", async () => {
            const result = await actions.createPracticePack(scopeLabel, items);
            selected.clear();
            draw();
            new Notice(`已生成 ${items.length} 题，可在题库「${PRACTICE_LABELS.title}」${PRACTICE_LABELS.enter}。\n学生卷：${result.studentPath}\n答案解析：${result.answerPath}`, 10000);
          }).open();
          return;
        }
        if (target.closest("[data-practice-point]")) actions.practice(due.map(item => ({ ...item, paperId: links.get(item.qid).paperId })));
        if (target.closest("[data-batch-remove]")) {
          new ConfirmActionModal(app, "移出分类？", `将清除所选 ${picked.length} 道题的知识点，保留题目和作答记录。`, "移出分类", async () => {
            const result = await runBatch(picked, question =>
              actions.save({ kind: "edit", qid: question.qid, previous: question.tags, tags: [] }));
            selected.clear();
            result.failures.forEach(({ item }) => selected.add(item.qid));
            draw();
            new Notice(batchResultMessage("移出分类", result), 8000);
          }, true).open();
        }
        if (target.closest("[data-ai-cancel]")) {
          actions.analysis.cancel(paper?.id || "");
          actions.render();
          return;
        }
        if (target.closest("[data-ai]")) {
          new TopicSuggestions(app, rows, catalog(state), actions.save, numberFor).open();
        }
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
        if (!question) return;
        if (target.closest("[data-edit]")) actions.edit(question);
        if (target.closest("[data-card-archive]")) actions.toggleArchive(question.qid, true);
        if (target.closest("[data-card-restore]")) actions.toggleArchive(question.qid, false);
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
      const base = rowsFor("point");
      const statusBase = rowsFor("filter");
      const statusEntries = Object.entries(filters).filter(([, label]) => !keyword || label.toLowerCase().includes(keyword));
      const statusCount = (key: Filter) => statusBase.filter(question => filterMatched(question, key)).length;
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
          rowsHtml += `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-point="" aria-pressed="${on}"><span class="mn-pop-name">全部知识点</span><span class="mn-pop-count">${base.length}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }
        rowsHtml += visible.map(node => {
          const on = this.path === node;
          const depth = node === UNCLASSIFIED ? 1 : node.split("/").length;
          const leaf = node === UNCLASSIFIED ? node : node.split("/").pop() || node;
          const count = base.filter(question => node === UNCLASSIFIED
            ? !topics(question.tags).length
            : question.tags.some(tag => belongsTo(tag, node))).length;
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
      popSearch.focus();
    };
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      setPopOpen(pop.hidden);
    });
    pop.addEventListener("click", event => {
      const target = event.target as HTMLElement;
      if (target.closest("[data-filter-done]")) {
        setPopOpen(false);
        toggle.focus();
      }
      if (target.closest("[data-manage-topics]")) {
        setPopOpen(false);
        actions.manage();
        return;
      }
      if (target.closest("[data-filter-clear]")) {
        resetFilters();
        drawPopList();
      }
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
        draw();
        drawPopList();
        popList.querySelector<HTMLElement>(`[data-lib-filter="${this.filter}"]`)?.focus({ preventScroll: true });
        return;
      }
      const pointButton = target.closest<HTMLElement>("[data-lib-point]");
      if (pointButton) {
        this.path = pointButton.dataset.libPoint || "";
        this.pageState.page = 0;
        draw();
        drawPopList();
        popList.querySelector<HTMLElement>(`[data-lib-point="${CSS.escape(this.path)}"]`)?.focus({ preventScroll: true });
      }
    });

    top.querySelectorAll<HTMLElement>("[data-library-view]").forEach(button => button.onclick = () => {
      const next = button.dataset.libraryView as QuestionLibrary["view"];
      if (this.view === next) return;
      this.view = next;
      this.pageState.page = 0;
      this.focusQid = "";
      this.answers.reset();
      actions.render();
      root.querySelector<HTMLElement>(`[data-library-view="${next}"]`)?.focus({ preventScroll: true });
    });

    const scopes = new Map<string, string>([["all", "全部卷子"]]);
    state.papers.forEach(item => scopes.set(item.id, `${item.title}　${paperQuestions.get(item.id)?.size ?? 0} 题`));
    scopeButton.onclick = () => new ScopePicker(app, scopes, key => {
      const next = key === "all" ? "" : key;
      if (this.scopeId === next) return;
      this.scopeId = next;
      this.answers.reset();
      this.pageState.page = 0;
      actions.choosePaper(next);
      actions.render();
    }).open();

    this.redraw = draw;
    draw();
  }
}
