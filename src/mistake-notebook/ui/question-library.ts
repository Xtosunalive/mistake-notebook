import { App, FuzzySuggestModal, Notice } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { belongsTo, catalog, topics, UNCLASSIFIED } from "../domain/knowledge";
import { choiceKey, choiceOptions, gradeAnswer } from "../domain/grading";
import type { ReviewSessionItem } from "../domain/review-queue";
import type { Attempt, NotebookState, Paper, Question } from "../types";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, appliedFilterTags, emptyState, filterPopover, iconButton, searchBox } from "./components";
import { ManualTopicModal, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { TopicSuggestions } from "./topic-suggestions";
import { pagerHtml, paginate, pagerStep, type PageMetrics, type PageState } from "./paging";

const filters = { all: "全部", missing: "未分类", fresh: "未作答", wrong: "曾答错", notebook: "错题本中" };
type Filter = keyof typeof filters;
const ROW_METRICS: PageMetrics = { row: 73, rowNarrow: 112, reserve: 56 };
const NOTEBOOK_ROW_METRICS: PageMetrics = { row: 280, rowNarrow: 420, reserve: 56 };
type LibraryAnswer = { answer: string; submitted: boolean; result: boolean | null };

interface LibraryActions {
  analysis: TopicAnalysis;
  render: () => void;
  hydrate: (root: HTMLElement) => void;
  manage: () => void;
  save: SaveKnowledge;
  edit: (question?: Question) => void;
  detail: (qid: string, paperId?: string) => void;
  practice: (items: ReviewSessionItem[]) => void;
  answer: (question: Question, paperId: string, answer: string) => Promise<Attempt>;
  choosePaper: (id: string) => void;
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

function answerDisplay(question: Question, answer: string): string {
  if (question.type !== "single_choice") return answer;
  const key = choiceKey(question.options, answer);
  return choiceOptions(question.options).find(option => option.key === key)?.text || answer;
}

function answerCardHtml(options: {
  question: Question;
  number: string;
  context: string;
  answer: LibraryAnswer;
}): string {
  const { question, number, context, answer } = options;
  const submitted = answer.submitted;
  const correctChoice = question.type === "single_choice" ? choiceKey(question.options, question.answer) : "";
  const userChoice = submitted && question.type === "single_choice" ? choiceKey(question.options, answer.answer) : "";
  const answerField = question.type === "single_choice"
    ? `<div class="mn-options${submitted ? " is-disabled" : ""}">${choiceOptions(question.options).map(({ key, text }) => {
        let stateClass = "";
        let mark = "";
        if (submitted) {
          if (key === correctChoice) { stateClass = "is-correct"; mark = "正确答案"; }
          else if (key === userChoice) { stateClass = "is-wrong"; mark = "你选的"; }
          else stateClass = "is-dimmed";
        } else if (answer.answer === key) {
          stateClass = "is-selected";
        }
        return `<label class="mn-option${stateClass ? ` ${stateClass}` : ""}"><input type="radio" name="mn-library-answer-${escapeHtml(question.qid)}" value="${escapeHtml(key)}" data-lib-answer="${escapeHtml(question.qid)}" ${answer.answer === key ? "checked" : ""} ${submitted ? "disabled" : ""}><span class="mn-option-letter">${escapeHtml(key)}</span><span class="mn-option-copy">${escapeHtml(text)}</span>${mark ? `<span class="mn-option-mark">${mark}</span>` : ""}</label>`;
      }).join("")}</div>`
    : `<input class="mn-text-answer" type="text" data-lib-answer="${escapeHtml(question.qid)}" value="${escapeHtml(answer.answer)}" placeholder="${question.type === "spelling" ? "输入正确拼写" : "在这里输入答案"}" autocomplete="off" ${submitted ? "disabled" : ""}>`;
  const feedback = submitted ? `<div class="mn-session-feedback">
      <div class="mn-feedback-verdict"><strong>${answer.result ? "答对了" : "答错了"}</strong></div>
      <div class="mn-feedback-compare">
        <div class="mn-feedback-block"><span class="mn-feedback-label">你的作答</span><strong>${escapeHtml(answerDisplay(question, answer.answer))}</strong></div>
        <div class="mn-feedback-block"><span class="mn-feedback-label">正确答案</span><strong>${escapeHtml(answerDisplay(question, question.answer))}</strong></div>
      </div>
      ${question.explain ? `<div class="mn-feedback-explanation"><span class="mn-feedback-label">解析</span><p>${escapeHtml(question.explain)}</p></div>` : ""}
    </div>` : "";
  return `<article class="mn-question-card mn-library-answer-card" data-lib-answer-row="${escapeHtml(question.qid)}">
      <div class="mn-question-head"><div class="mn-question-heading"><span class="mn-qid">${escapeHtml(number)}</span><span class="mn-answer-context">${escapeHtml(context)}</span></div>${iconButton({ icon: "history", label: "作答记录", attrs: `data-history="${escapeHtml(question.qid)}"` })}</div>
      <div class="mn-question-body"><p class="mn-stem-text">${escapeHtml(questionDisplayTitle(question.stem))}</p>${answerField}${feedback}</div>
      <div class="mn-session-actions"><div class="mn-session-action-group">${actionButton({
        label: submitted ? "练这道题" : "提交答案",
        variant: "primary",
        attrs: submitted
          ? `data-practice-one="${escapeHtml(question.qid)}"`
          : `data-lib-submit="${escapeHtml(question.qid)}"${answer.answer.trim() ? "" : " disabled"}`,
      })}</div></div>
    </article>`;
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
  private answers = new Map<string, LibraryAnswer>();
  private redraw: (() => void) | null = null;

  open(focusId = "", state?: NotebookState, paperId?: string): void {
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
    const tagList = [...new Set(state.questions.flatMap(question => topics(question.tags)))]
      .sort((left, right) => left.localeCompare(right, "zh-CN"));
    const hasUncat = state.questions.some(question => !topics(question.tags).length);
    if (this.path && this.path !== UNCLASSIFIED && !tagList.includes(this.path)) this.path = "";
    if (this.path === UNCLASSIFIED && !hasUncat) this.path = "";

    const papers = new Map(state.papers.map(item => [item.id, item] as const));
    const links = new Map<string, { paperId: string; order: number; paperTitle: string }>();
    for (const link of state.paper_links) {
      const linkedPaper = papers.get(link.paper_id);
      if (!linkedPaper || (byPaper && link.paper_id !== paper?.id)) continue;
      if (!links.has(link.qid)) links.set(link.qid, { paperId: link.paper_id, order: link.order, paperTitle: linkedPaper.title });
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
      const key = this.query.trim().toLowerCase();
      if (!key) return true;
      const paperTitle = links.get(question.qid)?.paperTitle || "";
      return [question.stem, numberFor(question), ...topics(question.tags), paperTitle]
        .some(text => text.toLowerCase().includes(key));
    };
    const filterMatched = (question: Question, key: Filter) => key === "all" ? true
      : key === "missing" ? !topics(question.tags).length
      : key === "fresh" ? !answered.has(question.qid)
      : key === "wrong" ? wrong.has(question.qid)
      : notebookQids.has(question.qid);
    const submittedQids = new Set([...this.answers.entries()]
      .filter(([, answer]) => answer.submitted)
      .map(([qid]) => qid));
    const matchView = (question: Question) => notebookView
      ? notebookQids.has(question.qid) || submittedQids.has(question.qid)
      : true;
    const rowsFor = (options: { skipFilter?: boolean; skipPoint?: boolean; skipSearch?: boolean; skipView?: boolean } = {}) => scopeQuestions.filter(question => {
      if (!options.skipView && !matchView(question)) return false;
      if (!options.skipFilter && !filterMatched(question, this.filter)) return false;
      if (!options.skipPoint && !pointMatched(question)) return false;
      return options.skipSearch || searchMatched(question);
    });
    const appliedTags = () => {
      const tags: Array<{ kind: string; label: string }> = [];
      if (this.filter !== "all") tags.push({ kind: "filter", label: filters[this.filter] });
      if (this.path) tags.push({ kind: "point", label: this.path === UNCLASSIFIED ? UNCLASSIFIED : this.path.split("/").join(" / ") });
      if (this.query.trim()) tags.push({ kind: "search", label: "搜：" + this.query.trim() });
      return tags;
    };

    const top = root.createDiv({ cls: "mn-library-top" });
    const scopeLabel = byPaper ? paper?.title || "全部卷子" : "全部卷子";
    const scopeCount = scopeQuestions.length;
    const notebookCount = scopeQuestions.filter(question => notebookQids.has(question.qid)).length;
    top.innerHTML = `<div class="mn-page-head mn-library-page-head"><h1>题库</h1>${iconButton({ label: "新增题目", icon: "plus", attrs: "data-new-question" })}</div>
      <div class="mn-library-bar">
        <button class="mn-scope-button" type="button" data-scope aria-label="选择卷子范围">${escapeHtml(scopeLabel)}<span class="mn-scope-count">${scopeCount} 题</span></button>
        ${filterPopover({
          id: "mn-lib-filter",
          placeholder: "输入搜条件或知识点…",
          searchLabel: "搜索筛选条件",
          queryLabel: "搜题目",
          queryPlaceholder: "搜题干、卷子名…",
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
          ${searchBox({ attrs: "data-lib-query", value: this.query, placeholder: "搜题干、卷子名…", ariaLabel: "搜索题库", className: "mn-library-search" })}
        </div>
        <div class="mn-text-seg mn-library-view-seg" role="group" aria-label="题库看法">
          <button class="mn-text-seg-btn${notebookView ? "" : " is-active"}" type="button" aria-pressed="${!notebookView}" data-library-view="list">题目列表</button>
          <button class="mn-text-seg-btn${notebookView ? " is-active" : ""}" type="button" aria-pressed="${notebookView}" data-library-view="notebook">错题作答<span class="mn-text-seg-count">${notebookCount}</span></button>
        </div>
      </div>`;
    top.querySelector<HTMLButtonElement>("[data-new-question]").onclick = () => actions.edit();
    top.querySelector<HTMLButtonElement>("[data-search-toggle]").onclick = () => {
      const bar = top.querySelector<HTMLElement>(".mn-library-bar");
      const wrap = top.querySelector<HTMLElement>(".mn-library-search-wrap");
      const input = wrap?.querySelector<HTMLInputElement>("[data-lib-query]");
      const open = bar?.classList.toggle("search-open");
      if (open) input?.focus();
      else if (input) {
        input.value = this.query;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    const appliedEl = top.querySelector<HTMLElement>("[data-applied]")!;
    const scopeButton = top.querySelector<HTMLButtonElement>("[data-scope]")!;
    actions.hydrate(top);

    const panel = root.createDiv({ cls: "mn-card mn-library-panel" });
    panel.innerHTML = `<div data-results></div>`;
    const anchor = top.querySelector<HTMLElement>("[data-filter-anchor]");
    const pop = anchor?.querySelector<HTMLElement>("[data-filter-pop]");
    const toggle = anchor?.querySelector<HTMLButtonElement>("[data-filter-toggle]");
    const popSearch = anchor?.querySelector<HTMLInputElement>("[data-filter-search]");
    const popList = anchor?.querySelector<HTMLElement>("[data-filter-list]");
    const queryInput = top.querySelector<HTMLInputElement>("[data-lib-query]");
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
      draw();
    });

    const draw = () => {
      const notebookView = this.view === "notebook";
      const rows = rowsFor();
      renderApplied();
      if (!rows.length) {
        if (notebookView) {
          const hasFilter = this.filter !== "all" || Boolean(this.path) || Boolean(this.query.trim());
          results.innerHTML = `<div class="mn-notebook-head mn-library-notebook-head"><span class="mn-page-meta">${escapeHtml(scopeLabel)} ${rows.length} 题</span>${hasFilter ? actionButton({ label: "清除筛选", size: "sm", attrs: "data-clear-notebook" }) : ""}</div>${emptyState(hasFilter ? "没找到符合的错题" : "这里没有错题了", "")}`;
        } else {
          results.innerHTML = emptyState(rowsFor({ skipSearch: true }).length ? "没有匹配的题目" : "暂无题目", "");
        }
        return;
      }
      let slice = paginate(rows, this.pageState, results, notebookView ? NOTEBOOK_ROW_METRICS : ROW_METRICS);
      if (this.focusQid) {
        const index = rows.findIndex(question => question.qid === this.focusQid);
        this.focusQid = "";
        if (index >= 0) {
          this.pageState.page = Math.floor(index / this.pageState.size);
          slice = paginate(rows, this.pageState, results, notebookView ? NOTEBOOK_ROW_METRICS : ROW_METRICS);
        }
      }
      const start = slice.page * slice.size;
      const practice = notebookView
        ? rows.flatMap(({ qid }) => {
            const link = links.get(qid);
            return link ? [{ qid, paperId: link.paperId }] : [];
          })
        : rows.flatMap(({ qid }) => {
            if (selected.size && !selected.has(qid)) return [];
            const link = links.get(qid);
            return link ? [{ qid, paperId: link.paperId }] : [];
          });
      if (notebookView) {
        const hasFilter = this.filter !== "all" || Boolean(this.path) || Boolean(this.query.trim());
        results.innerHTML = `<div class="mn-notebook-head mn-library-notebook-head">
            <span class="mn-page-meta">${escapeHtml(scopeLabel)} <span class="mn-num">${rows.length}</span> 题</span>
            <div class="mn-button-row">
              ${hasFilter ? actionButton({ label: "清除筛选", size: "sm", attrs: "data-clear-notebook" }) : ""}
              ${actionButton({ label: `作答 ${practice.length} 题`, variant: "primary", size: "sm", attrs: "data-practice" + (practice.length ? "" : " disabled") })}
            </div>
          </div>${slice.items.map((question, offset) => {
            const index = start + offset;
            const answer = this.answers.get(question.qid) || { answer: "", submitted: false, result: null };
            const names = topics(question.tags);
            const number = numberFor(question);
            const context = byPaper ? names.join("、") || UNCLASSIFIED : papers.get(links.get(question.qid)?.paperId || "")?.title || "未关联卷子";
            return answerCardHtml({ question, number, context, answer });
          }).join("")}${pagerHtml("data-lib-page", slice)}`;
        results.oninput = event => {
          const input = event.target as HTMLInputElement;
          const qid = input.dataset.libAnswer || "";
          if (!input.value && input.type === "radio") return;
          const answer = this.answers.get(qid) || { answer: "", submitted: false, result: null };
          if (answer.submitted) return;
          answer.answer = input.value;
          this.answers.set(qid, answer);
          if (input.type === "radio") {
            results.querySelectorAll<HTMLInputElement>(`input[name="${input.name}"]`).forEach(option => {
              option.closest(".mn-option")?.classList.toggle("is-selected", option.checked);
            });
          }
          const submit = results.querySelector<HTMLButtonElement>(`[data-lib-submit="${CSS.escape(qid)}"]`);
          if (submit) submit.disabled = !input.value.trim();
        };
        results.onclick = event => {
          const target = event.target as HTMLElement;
          const step = pagerStep(event, "data-lib-page");
          if (step) {
            this.pageState.page += step;
            draw();
            return;
          }
          if (target.closest("[data-clear-notebook]")) {
            this.filter = "all";
            this.path = "";
            this.query = "";
            queryInput.value = "";
            this.pageState.page = 0;
            draw();
            return;
          }
          if (target.closest("[data-practice]")) {
            actions.practice(practice);
            return;
          }
          const practiceOne = target.closest<HTMLElement>("[data-practice-one]");
          if (practiceOne) {
            const practiceItem = practice.find(item => item.qid === practiceOne.dataset.practiceOne);
            if (practiceItem) actions.practice([practiceItem]);
            return;
          }
          const submit = target.closest<HTMLButtonElement>("[data-lib-submit]");
          if (submit) {
            const qid = submit.dataset.libSubmit || "";
            const question = rows.find(item => item.qid === qid);
            const link = links.get(qid);
            const answer = this.answers.get(qid) || { answer: "", submitted: false, result: null };
            if (!question || !link || !answer.answer.trim()) return;
            submit.disabled = true;
            void actions.answer(question, link.paperId, answer.answer).then(attempt => {
              this.answers.set(qid, { answer: answer.answer, submitted: true, result: attempt.is_correct });
              actions.render();
            }).catch((error: unknown) => {
              submit.disabled = false;
              new Notice(error instanceof Error ? error.message : String(error));
            });
          }
        };
        actions.hydrate(results);
        return;
      }
      const picked = rows.filter(question => selected.has(question.qid));
      const visibleUncat = rowsFor({ skipView: true, skipFilter: true }).filter(question => !topics(question.tags).length).length;
      const aiDisabled = Boolean(job?.running);
      results.innerHTML = `<div class="mn-library-head">
          <label><input type="checkbox" data-all> ${selected.size ? `已选 ${selected.size} 题` : `全选 ${rows.length} 题`}</label>
          ${job?.running ? '<span class="mn-topic-hint">AI 正在分析…</span>' : ""}
          <span class="mn-library-coverage">已分类 <span class="mn-num">${rows.length - visibleUncat}</span>，未分类 <span class="mn-num">${visibleUncat}</span></span>
          ${visibleUncat ? actionButton({ label: "AI 给题目分类", icon: "sparkles", size: "sm", variant: "primary", attrs: "data-ai" + (aiDisabled ? " disabled" : "") }) : ""}
        </div>
        <div class="mn-library-bulk">
          ${selected.size ? actionButton({ label: "关联知识点", size: "sm", attrs: "data-batch" }) : ""}
          ${selected.size ? actionButton({ label: "手动标注知识点", size: "sm", attrs: "data-batch-manual" }) : ""}
          ${actionButton({ label: notebookView ? `作答 ${practice.length} 题` : `练习 ${practice.length} 题`, variant: "primary", size: "sm", attrs: "data-practice" + (practice.length ? "" : " disabled") })}
        </div>${slice.items.map((question, offset) => {
          const index = start + offset;
          const names = topics(question.tags);
          const number = numberFor(question);
          const context = byPaper ? names.join("、") || UNCLASSIFIED : papers.get(links.get(question.qid)?.paperId || "")?.title || "未关联卷子";
          return `<div class="mn-library-row" data-row="${index}" data-notebook-qid="${escapeHtml(question.qid)}">
            <input type="checkbox" aria-label="选择${number}" ${selected.has(question.qid) ? "checked" : ""}>
            <div><button class="mn-question-link" type="button" data-detail>${escapeHtml(questionDisplayTitle(question.stem))}</button>
            <div class="mn-library-info"><span>${number}</span><span>${escapeHtml(context)}</span></div></div>
            ${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}</div>`;
        }).join("")}${pagerHtml("data-lib-page", slice)}`;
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
        const step = pagerStep(event, "data-lib-page");
        if (step) {
          this.pageState.page += step;
          draw();
          return;
        }
        if (target.closest("[data-practice]")) actions.practice(practice);
        if (target.closest("[data-ai]")) {
          const rows = rowsFor();
          if (!rows.length) return void new Notice("当前范围没有题目");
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
      const base = rowsFor({ skipFilter: true });
      const statusEntries = Object.entries(filters).filter(([, label]) => !keyword || label.toLowerCase().includes(keyword));
      const statusCount = (key: Filter) => base.filter(question => filterMatched(question, key)).length;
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
      window.setTimeout(() => popSearch.focus(), 30);
    };
    toggle.addEventListener("click", event => {
      event.stopPropagation();
      setPopOpen(pop.hidden);
    });
    pop.addEventListener("click", event => {
      const target = event.target as HTMLElement;
      if (target.closest("[data-filter-done]")) setPopOpen(false);
      if (target.closest("[data-manage-topics]")) {
        setPopOpen(false);
        actions.manage();
        return;
      }
      if (target.closest("[data-filter-clear]")) {
        this.filter = "all";
        this.path = "";
        this.query = "";
        queryInput.value = "";
        this.pageState.page = 0;
        draw();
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
        popList.querySelector<HTMLElement>(`[data-lib-point="${this.path}"]`)?.focus({ preventScroll: true });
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
      if (event.key === "Enter" && !event.isComposing) event.preventDefault();
    });

    top.querySelectorAll<HTMLElement>("[data-library-view]").forEach(button => button.onclick = () => {
      const next = button.dataset.libraryView as QuestionLibrary["view"];
      if (this.view === next) return;
      this.view = next;
      this.pageState.page = 0;
      this.focusQid = "";
      draw();
      top.querySelectorAll<HTMLElement>("[data-library-view]").forEach(option => {
        const on = option.dataset.libraryView === this.view;
        option.classList.toggle("is-active", on);
        option.setAttribute("aria-pressed", String(on));
      });
    });

    const scopes = new Map<string, string>([["all", "全部卷子"]]);
    state.papers.forEach(item => scopes.set(item.id, `${item.title}　${state.questions.filter(question => links.has(question.qid)).length} 题`));
    scopeButton.onclick = () => new ScopePicker(app, scopes, key => {
      const next = key === "all" ? "" : key;
      if (this.scopeId === next) return;
      this.scopeId = next;
      this.pageState.page = 0;
      actions.choosePaper(next);
      actions.render();
    }).open();

    this.redraw = draw;
    draw();
  }
}
