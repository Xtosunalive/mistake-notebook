import { App, Notice } from "obsidian";
import { paperQuestionIds, practiceRows, type PracticeInspection } from "../domain/practice-package";
import { canAutoGrade } from "../domain/grading";
import { practiceTitle, scopeButton, ScopePicker } from "./library-scope";
import type { PracticeSession } from "./practice-session";
import { renderPractice, renderPracticeReturn, type SourceActions } from "./practice-answer";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { belongsTo, catalog, topicBranches, topics, UNCLASSIFIED } from "../domain/knowledge";
import { tagQueueItems, type ReviewSessionItem } from "../domain/review-queue";
import { matchesQuestionSearch } from "../domain/question-search";
import { t } from "../i18n";
import type { NotebookState, Paper, PracticePackage, Question } from "../types";
import { batchResultMessage, runBatch } from "./batch";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, appliedFilterTags, collapsibleCard, emptyState, filterPopover, iconButton, searchBox } from "./components";
import { LibraryAnswers, type AnswerActions } from "./library-answers";
import { bindLibrarySearch } from "./library-search";
import { ConfirmActionModal } from "./modals";
import { ManualTopicModal, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { TopicSuggestions } from "./topic-suggestions";
import { applyPagerClick, pagerHtml, paginate, type PageState } from "./paging";

const filters = { all: "全部", missing: "未分类", fresh: "未作答", wrong: "曾答错", notebook: "错题本中" };
type Filter = keyof typeof filters;

interface LibraryActions extends AnswerActions, SourceActions {
  analysis: TopicAnalysis;
  hydrate: (root: HTMLElement) => void;
  manage: () => void;
  save: SaveKnowledge;
  edit: (question?: Question) => void;
  detail: (qid: string, paperId?: string) => void;
  toggleArchive: (qid: string, archived: boolean) => void;
  practice: (items: ReviewSessionItem[]) => void;
  choosePaper: (id: string) => boolean;
  createPracticePack: (scope: string, items: ReviewSessionItem[]) => Promise<PracticePackage>;
  session: PracticeSession;
  inspectPacks: () => Promise<PracticeInspection[]>;
  removePack: (practiceId: string) => Promise<void>;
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

  beforeLeave(app: App, proceed: () => void): void {
    this.answers.beforeLeave(app, proceed);
  }

  render(app: App, root: HTMLElement, state: NotebookState, paper: Paper | undefined, actions: LibraryActions): void {
    root.empty();
    const { session } = actions;
    const { pack, answering } = session;
    const notebookView = this.view === "notebook";
    const byPaper = Boolean(this.scopeId && paper?.id === this.scopeId);
    const paperQuestions = paperQuestionIds(state);
    const chooseScope = () => {
      if (session.busy) return;
      session.cancelSwitch();
      const scope = this.scopeId;
      const current = () => session.isActive && !session.busy && session.answering === answering
        && this.scopeId === scope && session.pack?.id === pack?.id && root.isConnected && root.querySelector("[data-scope]");
      new ScopePicker(app, {
        state, counts: paperQuestions, paperId: byPaper ? paper.id : "",
        inspect: actions.inspectPacks, dirty: choice => session.hasDraft(choice),
        reconcile: () => { if (current()) actions.reconcile(); },
        removePack: actions.removePack,
        onRemoved: (id) => {
          if (!current()) return;
          if (session.pack?.id === id) {
            session.reset();
            this.view = "list";
          }
          actions.render();
        },
      }, choice => {
        if (!current()) return;
        if (choice.pack ? answering && choice.pack.id === pack?.id : !pack && choice.paperId === scope) return;
        const select = () => {
          if (!current()) return;
          if (choice.pack) return void session.activate(choice.pack, Boolean(choice.draftOnly));
          if (!actions.choosePaper(choice.paperId)) return;
          session.reset();
          this.scopeId = choice.paperId;
          if (pack) {
            this.view = "list";
            this.open();
          } else {
            this.answers.reset();
            this.pageState.page = 0;
          }
          actions.render();
        };
        if (answering) session.confirmLeave(select);
        else this.beforeLeave(app, select);
      }).open();
    };
    if (answering) {
      this.redraw = null;
      renderPractice(root, state, session, actions, chooseScope);
      return;
    }
    const tagList = [...new Set(catalog(state).flatMap(topicBranches))]
      .sort((left, right) => left.localeCompare(right, "zh-CN"));
    const hasUncat = state.questions.some(question => !topics(question.tags).length);
    if (this.path && this.path !== UNCLASSIFIED && !tagList.includes(this.path)) this.path = "";
    if (this.path === UNCLASSIFIED && !hasUncat) this.path = "";

    const papers = new Map(state.papers.map(item => [item.id, item] as const));
    const questionPapers = new Map<string, string[]>();
    const questionNumbers = new Map<string, string[]>();
    const links = new Map<string, { paperId: string; order: number }>();
    for (const link of state.paper_links) {
      const linkedPaper = papers.get(link.paper_id);
      if (!linkedPaper || !paperQuestions.get(link.paper_id)?.has(link.qid)) continue;
      if (byPaper && link.paper_id !== paper?.id) continue;
      if (!questionPapers.has(link.qid)) questionPapers.set(link.qid, []);
      questionPapers.get(link.qid).push(linkedPaper.title);
      if (!questionNumbers.has(link.qid)) questionNumbers.set(link.qid, []);
      questionNumbers.get(link.qid).push(t("第 {order} 题", { order: link.order }));
      if (!links.has(link.qid)) links.set(link.qid, { paperId: link.paper_id, order: link.order });
    }
    const ordered = pack ? practiceRows(state, pack) : [];
    const selectable = ordered.filter(row => row.entry);
    const numbers = new Map(ordered.map(row => [row.item.qid, row.heading]));
    const scopeQuestions = pack ? selectable.map(({ item, entry, problem }) => {
      links.set(item.qid, item);
      questionPapers.set(item.qid, [`${entry.paper.title} Q${item.order}${problem ? t("（已失效）") : ""}`]);
      return entry.question;
    }) : state.questions
      .filter(question => links.has(question.qid))
      .sort((left, right) => byPaper
        ? (links.get(left.qid)?.order || 0) - (links.get(right.qid)?.order || 0)
        : left.question_no - right.question_no);
    const answered = new Set(state.attempts.map(attempt => attempt.qid));
    const wrong = new Set(state.attempts.filter(attempt => !attempt.is_correct).map(attempt => attempt.qid));
    const notebookQids = new Set(state.cards.filter(card => card.in_notebook).map(card => card.qid));
    const pending = scopeQuestions.filter(question => !topics(question.tags).length);
    const job = byPaper && paper ? actions.analysis.status(paper.id, pending) : null;
    const numberFor = (question: Question) => pack ? numbers.get(question.qid) : byPaper
      ? t("第 {order} 题", { order: links.get(question.qid)?.order ?? 0 })
      : `#${question.question_no}`;
    const pointMatched = (question: Question) => !this.path
      || (this.path === UNCLASSIFIED ? !topics(question.tags).length : question.tags.some(tag => belongsTo(tag, this.path)));
    const searchMatched = (question: Question) => {
      return matchesQuestionSearch(state, question, this.query, {
        paperTitles: questionPapers.get(question.qid) ?? [],
        numbers: [numberFor(question), ...(questionNumbers.get(question.qid) ?? [])].filter((item): item is string => Boolean(item)),
      });
    };
    const filterMatched = (question: Question, key: Filter) => key === "all" ? true
      : key === "missing" ? !topics(question.tags).length
      : key === "fresh" ? !answered.has(question.qid)
      : key === "wrong" ? wrong.has(question.qid)
      : notebookQids.has(question.qid);
    const rowsFor = (except?: "filter" | "point") => scopeQuestions.filter(question =>
      (except === "filter" || filterMatched(question, this.filter)) && (except === "point" || pointMatched(question)) && searchMatched(question));
    const sep = t("、");
    const contextFor = (question: Question) => byPaper ? topics(question.tags).join(sep) || t("未分类") : questionPapers.get(question.qid).join(sep);
    const filterLabel = (key: Filter) => t(filters[key] as "全部" | "未分类" | "未作答" | "曾答错" | "错题本中");
    const appliedTags = () => {
      const tags: Array<{ kind: string; label: string }> = [];
      if (this.filter !== "all") tags.push({ kind: "filter", label: filterLabel(this.filter) });
      if (this.path) tags.push({ kind: "point", label: this.path === UNCLASSIFIED ? t("未分类") : this.path.split("/").join(" / ") });
      return tags;
    };

    const top = root.createDiv({ cls: "mn-library-top" });
    const scopeLabel = pack ? practiceTitle(pack) : byPaper ? paper?.title || t("全部卷子") : t("全部卷子");
    const scopeCount = pack?.items.length ?? scopeQuestions.length;
    top.innerHTML = `<div class="mn-library-page-head"><div class="mn-library-coverage">${iconButton({ label: "新增题目", icon: "plus", attrs: "data-new-question" })}</div></div>
      <div class="mn-library-bar">
        ${scopeButton(scopeLabel, scopeCount)}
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
          ${searchBox({ attrs: "data-lib-query", value: this.query, placeholder: t("搜题干、选项、答案、解析、错因、卷子名…"), ariaLabel: t("搜索题库"), className: "mn-library-search" })}
          ${iconButton({ label: "清空搜索", icon: "x", attrs: "data-search-clear" })}
        </div>
        <div class="mn-text-seg mn-library-view-seg" role="group" aria-label="${escapeHtml(t("题库看法"))}">
          <button class="mn-text-seg-btn${notebookView ? "" : " is-active"}" type="button" aria-pressed="${!notebookView}" data-library-view="list">${escapeHtml(t("题目列表"))}</button>
          <button class="mn-text-seg-btn${notebookView ? " is-active" : ""}" type="button" aria-pressed="${notebookView}" data-library-view="notebook">${escapeHtml(t("错题作答"))}<span class="mn-text-seg-count"></span></button>
        </div>
      </div>`;
    top.querySelector<HTMLButtonElement>("[data-new-question]").onclick = () => this.beforeLeave(app, () => actions.edit());
    renderPracticeReturn(root, top, session, next => this.beforeLeave(app, next));
    const missing = ordered.filter(row => !row.entry);
    if (session.problem || missing.length) {
      const notice = top.createDiv({ cls: "mn-operation-notice" });
      notice.textContent = session.problem || missing.map(row => row.heading + " " + row.problem).join("、");
      notice.insertAdjacentHTML("beforeend", actionButton({ label: "重新读取", attrs: "data-read" }));
      notice.querySelector("button").onclick = () => void session.refresh();
    }
    const bar = top.querySelector<HTMLElement>(".mn-library-bar");
    const appliedEl = top.querySelector<HTMLElement>("[data-applied]")!;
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
    if (notebookView) results.oninput = () => session.cancelPending();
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
      if (applyPagerClick(event, "data-lib-page", this.pageState)) {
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
      const head = notebookView ? `<div class="mn-notebook-head mn-library-notebook-head"><span class="mn-page-meta">${escapeHtml(t("{scope} {count} 题", { scope: scopeLabel, count: mistakes.length }))}</span>
        ${mistakes.length ? actionButton({ label: escapeHtml(t("练这些错题（{count} 题）", { count: mistakes.length })), variant: "primary", attrs: "data-notebook-practice" }) : ""}</div>` : "";
      if (!rows.length && (notebookView || hasFilter || !missing.length)) {
        const message = notebookView ? hasFilter ? t("没找到符合的错题") : t("这里没有错题了") : hasFilter ? t("没有匹配的题目") : t("暂无题目");
        results.innerHTML = head + emptyState(message, "", hasFilter ? actionButton({ label: "清除筛选", attrs: "data-lib-reset" }) : "");
        return;
      }
      const practiceItems = (questions: Question[]) => questions.map(({ qid }) => ({ qid, paperId: links.get(qid).paperId }));
      if (notebookView) {
        const slice = paginate(rows, this.pageState);
        results.innerHTML = head + slice.items.map(question => this.answers.card(question, numberFor(question), contextFor(question), actions.collapsed)).join("") + pagerHtml("data-lib-page", slice);
        const practice = results.querySelector<HTMLButtonElement>("[data-notebook-practice]");
        if (practice) practice.onclick = () => actions.practice(practiceItems(mistakes));
        this.answers.bind(results, slice.items, qid => links.get(qid).paperId, actions);
        actions.hydrate(results);
        return;
      }
      const listed = missing.length && !hasFilter ? ordered.map(row => row.entry?.question ?? row) : rows;
      let slice = paginate(listed, this.pageState);
      const focusId = this.focusQid;
      if (focusId) {
        const index = rows.findIndex(question => question.qid === focusId);
        this.focusQid = "";
        if (index >= 0) {
          this.pageState.page = Math.floor(index / this.pageState.size);
          slice = paginate(listed, this.pageState);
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
          ${actionButton({ label: escapeHtml(t("练习 {count} 题", { count: picked.length })), variant: "primary", size: "sm", attrs: "data-practice" })}
          ${actionButton({ label: "生成重练卷", size: "sm", attrs: "data-practice-pack" })}
          ${actionButton({ label: "取消选择", size: "sm", attrs: "data-batch-cancel" })}</div>` : "";
      const table = collapsibleCard({ id: "lib-list", collapsed: actions.collapsed.has("lib-list"), className: "mn-library-table",
        headLead: `<label><input type="checkbox" data-all> ${escapeHtml(selected.size ? t("已选 {count} 题", { count: selected.size }) : t("全选 {count} 题", { count: rows.length }))}</label>`,
        actions: `
          ${job?.running ? `<span class="mn-topic-hint">${escapeHtml(t("AI 正在分析…"))}</span>${actionButton({ label: "取消分析", size: "sm", attrs: "data-ai-cancel" })}` : ""}
          <span class="mn-library-coverage">${escapeHtml(t("已分类"))} <span class="mn-num">${rows.length - visibleUncat}</span>${escapeHtml(t("，"))}${escapeHtml(t("未分类"))} <span class="mn-num">${visibleUncat}</span></span>
          ${visibleUncat ? actionButton({ label: "AI 给题目分类", icon: "sparkles", size: "sm", variant: "primary", attrs: "data-ai" + (aiDisabled ? " disabled" : "") }) : ""}
        `,
        body: slice.items.map((question, offset) => {
          const index = start + offset;
          if ("problem" in question) {
            return `<div class="mn-library-row"><input type="checkbox" disabled aria-label="${escapeHtml(t("{heading} 已失效", { heading: question.heading }))}">
              <span>${question.heading}　${escapeHtml(question.problem)}</span></div>`;
          }
          const number = numberFor(question);
          const context = contextFor(question);
          const card = state.cards.find(entry => entry.qid === question.qid);
          const archived = card?.status === "archived";
          return `<div class="mn-library-row" data-row="${index}" data-notebook-qid="${escapeHtml(question.qid)}">
            <input type="checkbox" aria-label="${escapeHtml(t("选择{number}", { number }))}" ${selected.has(question.qid) ? "checked" : ""}>
            <div><button class="mn-question-link" type="button" data-detail>${escapeHtml(questionDisplayTitle(question.stem))}</button>
            <div class="mn-library-info"><span>${number}</span><span>${escapeHtml(context)}</span></div></div>
            <span class="mn-library-actions">${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}${card ? iconButton({
              label: archived ? "恢复复习卡" : "归档复习卡",
              icon: archived ? "archive-restore" : "archive",
              attrs: archived ? `data-card-restore="${question.qid}"` : `data-card-archive="${question.qid}"`,
            }) : ""}</span></div>`;
        }).join("") + pagerHtml("data-lib-page", slice),
      });
      const practicePoint = due.length ? actionButton({ label: escapeHtml(t("练这个知识点待复习（{count} 题）", { count: due.length })), variant: "primary", attrs: "data-practice-point" }) : "";
      results.innerHTML = practicePoint + table + batch;
      if (focusId) {
        const row = Array.from(results.querySelectorAll<HTMLElement>("[data-notebook-qid]"))
          .find(element => element.dataset.notebookQid === focusId);
        row?.querySelector<HTMLElement>("[data-detail]")?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: "nearest" });
      }
      const all = results.querySelector<HTMLInputElement>("[data-all]");
      if (all) {
        all.disabled = !rows.length;
        all.checked = selected.size > 0 && selected.size === rows.length;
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
        if (target.closest("[data-practice]")) {
          const items = practiceItems(picked);
          const whole = pack && items.length === pack.items.length && items.every(({ qid, paperId }, index) =>
            qid === pack.items[index].qid && paperId === pack.items[index].paperId);
          if (whole) void session.activate(pack, true);
          else actions.practice(items);
          return;
        }
        if (target.closest("[data-practice-pack]")) {
          const gradable = picked.filter(question => canAutoGrade(question));
          const excluded = picked.filter(question => !canAutoGrade(question));
          if (!gradable.length) {
            new Notice(t("无可自动判分题"));
            return;
          }
          const items = practiceItems(gradable);
          new ConfirmActionModal(app, "生成重练卷？",
            t("从「{scope}」按列表顺序导出跨页勾选的 {count} 题，生成两份 Markdown。用「重练卷」作答，用「重练解析卷」核对答案。", {
              scope: scopeLabel,
              count: items.length,
            }) + (excluded.length ? ` ${t("已排除主观题：")}${excluded.map(numberFor).join(t("、"))}` : ""),
            "生成重练卷", async () => {
            const result = await actions.createPracticePack(scopeLabel, items);
            selected.clear();
            draw();
            if (!top.isConnected) return;
            top.querySelector("[data-generated]")?.remove();
            const receipt = top.createDiv({ cls: "mn-notebook-head" });
            receipt.dataset.generated = "";
            receipt.setAttribute("role", "status");
            receipt.innerHTML = `<strong>${escapeHtml(t("已生成「{title}」，选取 {selected} / {total} 题", {
              title: practiceTitle(result),
              selected: items.length,
              total: scopeCount,
            }))}</strong>
              <div class="mn-button-row">${actionButton({ label: "打开重练卷", size: "sm", attrs: "data-student" })}
              ${actionButton({ label: "开始作答", size: "sm", variant: "primary", attrs: "data-start" })}</div>`;
            receipt.querySelector<HTMLButtonElement>("[data-student]").onclick = () => void session.openFile(result);
            receipt.querySelector<HTMLButtonElement>("[data-start]").onclick = () => void session.activate(result, true);
            top.scrollIntoView({ block: "nearest" });
          }).open();
          return;
        }
        if (target.closest("[data-practice-point]")) actions.practice(due.map(item => ({ ...item, paperId: links.get(item.qid).paperId })));
        if (target.closest("[data-batch-remove]")) {
          new ConfirmActionModal(app, "移出分类？", t("将清除所选 {count} 道题的知识点，保留题目和作答记录。", { count: picked.length }), "移出分类", async () => {
            const result = await runBatch(picked, question =>
              actions.save({ kind: "edit", qid: question.qid, previous: question.tags, tags: [] }));
            selected.clear();
            result.failures.forEach(({ item }) => selected.add(item.qid));
            draw();
            new Notice(batchResultMessage(t("移出分类"), result), 8000);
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
        const question = listed[Number(row.dataset.row)];
        if (!question || "problem" in question) return;
        if (target.closest("[data-edit]")) actions.edit(question);
        if (target.closest("[data-card-archive]")) actions.toggleArchive(question.qid, true);
        if (target.closest("[data-card-restore]")) actions.toggleArchive(question.qid, false);
        if (target.closest("[data-detail]")) actions.detail(question.qid, pack || byPaper ? links.get(question.qid).paperId : undefined);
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
      const statusEntries = (Object.keys(filters) as Filter[])
        .map(key => [key, filterLabel(key)] as const)
        .filter(([, label]) => !keyword || label.toLowerCase().includes(keyword));
      const statusCount = (key: Filter) => statusBase.filter(question => filterMatched(question, key)).length;
      let statusHtml = "";
      if (statusEntries.length) {
        statusHtml = `<span class="mn-pop-label">${escapeHtml(t("状态"))}</span>${statusEntries.map(([key, label]) => {
          const on = this.filter === key;
          return `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-filter="${key}" aria-pressed="${on}"><span class="mn-pop-name">${escapeHtml(label)}</span><span class="mn-pop-count">${statusCount(key)}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }).join("")}`;
      }
      let pointHtml = "";
      const allTopicsLabel = t("全部知识点");
      if (!keyword || allTopicsLabel.toLowerCase().includes(keyword) || visible.length) {
        let rowsHtml = "";
        if (!keyword || allTopicsLabel.toLowerCase().includes(keyword)) {
          const on = !this.path;
          rowsHtml += `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-point="" aria-pressed="${on}"><span class="mn-pop-name">${escapeHtml(allTopicsLabel)}</span><span class="mn-pop-count">${base.length}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }
        rowsHtml += visible.map(node => {
          const on = this.path === node;
          const depth = node === UNCLASSIFIED ? 1 : node.split("/").length;
          const leaf = node === UNCLASSIFIED ? t("未分类") : node.split("/").pop() || node;
          const fullPath = node === UNCLASSIFIED ? t("未分类") : node.split("/").join(" / ");
          const count = base.filter(question => node === UNCLASSIFIED
            ? !topics(question.tags).length
            : question.tags.some(tag => belongsTo(tag, node))).length;
          return `<button class="mn-pop-row${on ? " is-active" : ""}" type="button" data-lib-point="${escapeHtml(node)}" aria-pressed="${on}" style="padding-left:${10 + (depth - 1) * 18}px" title="${escapeHtml(t("完整路径：{path}", { path: fullPath }))}"><span class="mn-pop-name">${escapeHtml(leaf)}</span><span class="mn-pop-count">${count}</span><span class="mn-pop-check">${on ? '<span data-icon="check" aria-hidden="true"></span>' : ""}</span></button>`;
        }).join("");
        pointHtml = `<span class="mn-pop-label">${escapeHtml(t("知识点"))}</span>${rowsHtml}`;
      }
      popList.innerHTML = statusHtml || pointHtml ? statusHtml + pointHtml : `<div class="mn-pop-empty">${escapeHtml(t("没有符合的条件"))}</div>`;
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
      this.beforeLeave(app, () => {
        session.cancelPending();
        this.view = next;
        this.pageState.page = 0;
        this.focusQid = "";
        this.answers.reset();
        actions.render();
        root.querySelector<HTMLElement>(`[data-library-view="${next}"]`)?.focus({ preventScroll: true });
      });
    });

    top.querySelector<HTMLButtonElement>("[data-scope]").onclick = chooseScope;

    this.redraw = () => {
      // 重绘（含翻页）时若焦点在详情内，按当前聚焦的原题重新定位。
      const active = results.ownerDocument.activeElement;
      if (results.contains(active) && active?.matches("[data-detail]")) {
        this.focusQid = active.closest<HTMLElement>("[data-notebook-qid]")?.dataset.notebookQid ?? "";
      }
      draw();
    };
    draw();
  }
}
