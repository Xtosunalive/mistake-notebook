import { App, FuzzySuggestModal, Notice } from "obsidian";
import type { TopicAnalysis } from "../adapters/topic-analysis";
import { catalog, topicIndex, topics } from "../domain/knowledge";
import type { ReviewSessionItem } from "../domain/review-queue";
import type { NotebookState, Paper, Question } from "../types";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, emptyState, iconButton, linkButton, searchBox } from "./components";
import { TopicPicker, type SaveKnowledge } from "./topic-editor";
import { TopicSuggestions } from "./topic-suggestions";

const modes = { all: "全部题目", paper: "按卷子", topics: "按知识点", mistakes: "错题本" };
const filters = { all: "全部", missing: "未分类", fresh: "未作答", wrong: "曾答错" };
type Mode = keyof typeof modes;
type Filter = keyof typeof filters;

interface LibraryActions {
  analysis: TopicAnalysis;
  render: () => void;
  hydrate: (root: HTMLElement) => void;
  notebook: () => void;
  choosePaper: (id: string) => void;
  manage: () => void;
  save: SaveKnowledge;
  edit: (question?: Question) => void;
  annotate: (qid: string) => void;
  detail: (qid: string, paperId?: string) => void;
  practice: (items: ReviewSessionItem[]) => void;
}

class ScopePicker extends FuzzySuggestModal<string> {
  constructor(app: App, private choices: Map<string, string>, private choose: (value: string) => void) {
    super(app);
    this.setPlaceholder("搜索范围");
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
  private limit = 50;

  open(mode: Mode, focusId = "", state?: NotebookState, paperId?: string): void {
    this.mode = mode;
    this.query = "";
    this.filter = "all";
    this.limit = 50;
    if (focusId && state) {
      const link = state.paper_links.find(item => item.paper_id === paperId && item.qid === focusId);
      if (link) this.limit = Math.max(this.limit, link.order);
    }
  }

  render(app: App, root: HTMLElement, state: NotebookState, paper: Paper | undefined, actions: LibraryActions): void {
    if (this.mode === "mistakes") actions.notebook();
    else root.empty();
    const bar = root.createDiv({ cls: "mn-library-bar" });
    root.prepend(bar);
    bar.innerHTML = `<div class="mn-library-tabs">${Object.entries(modes).map(([key, label]) =>
      actionButton({ label, size: "sm", attrs: `data-library-mode="${key}" aria-pressed="${this.mode === key}"` })).join("")}</div>
      ${actionButton({ label: "新增题目", icon: "plus", size: "sm", attrs: "data-new-question" })}`;
    bar.querySelectorAll<HTMLElement>("[data-library-mode]").forEach(button => button.onclick = () => {
      this.open(button.dataset.libraryMode as Mode);
      actions.render();
    });
    bar.querySelector<HTMLButtonElement>("[data-new-question]").onclick = () => actions.edit();
    if (this.mode === "mistakes") {
      const ids = new Set(state.paper_links.filter(link => link.paper_id === paper?.id).map(link => link.qid));
      const mistakes = new Set(state.cards.filter(card => card.in_notebook).map(card => card.qid));
      const rows = state.questions.filter(q => ids.has(q.qid) && mistakes.has(q.qid));
      bar.insertAdjacentHTML("beforeend", actionButton({ label: "AI 整理知识点", icon: "sparkles", size: "sm", attrs: "data-ai" }));
      bar.querySelector<HTMLButtonElement>("[data-ai]").onclick = () => {
        if (!rows.length) return void new Notice("本卷当前没有待做错题，请到按卷子查看全部题目");
        new TopicSuggestions(app, rows, catalog(state), actions.save, q => "#" + q.question_no).open();
      };
      return;
    }

    const byPaper = this.mode === "paper";
    const byTopic = this.mode === "topics";
    const groups = byTopic ? topicIndex(state) : null;
    if (groups && !groups.has(this.path)) this.path = "";
    const selectedPath = this.path || "全部知识点";
    const scopes = new Map<string, string>();
    if (byPaper) state.papers.forEach(p => scopes.set(p.id, p.title));
    if (byTopic) groups.forEach((group, path) => scopes.set(path, (path || "全部知识点") + "　" + group.questions.length + " 题"));
    const links = new Map<string, { paperId: string; order: number }>();
    const papers = new Set(state.papers.map(p => p.id));
    for (const link of state.paper_links) {
      if (!papers.has(link.paper_id) || (byPaper && link.paper_id !== paper?.id)) continue;
      if (!links.has(link.qid)) links.set(link.qid, { paperId: link.paper_id, order: link.order });
    }
    const questions = groups?.get(this.path).questions ?? state.questions;
    const pool = byPaper ? questions.filter(q => links.has(q.qid)).sort((a, b) => links.get(a.qid).order - links.get(b.qid).order) : questions;
    const numberFor = (q: Question) => byPaper ? "第 " + links.get(q.qid).order + " 题" : "#" + q.question_no;
    const answered = new Set(state.attempts.map(attempt => attempt.qid));
    const wrong = new Set(state.attempts.filter(attempt => !attempt.is_correct).map(attempt => attempt.qid));
    const pending = pool.filter(q => !topics(q.tags).length);
    const job = byPaper && paper ? actions.analysis.status(paper.id, pending) : null;
    let hint = pool.length ? "已全部分类，可复核已有知识点" : "可导入卷子或新增题目";
    if (pending.length) hint = `还有 ${pending.length} 题未分类，可直接练习或先补充`;
    if (job?.running) hint = `AI 正在整理 ${pending.length} 题，可继续练习`;
    else if (job?.error && pending.length) hint = job.error;
    else if (job && pending.length) hint = `AI 已补全 ${job.saved} 题，还有 ${pending.length} 题待确认`;
    else if (job?.saved) hint = `AI 已补全 ${job.saved} 题，本卷已全部分类`;
    const panel = root.createDiv({ cls: "mn-card mn-library-panel" });
    const scopeName = byPaper ? paper?.title || "暂无卷子" : selectedPath;
    panel.innerHTML = `<div class="mn-library-bar">
      ${this.mode === "all" ? "<strong>题库</strong>" : actionButton({ label: escapeHtml(scopeName), icon: "chevrons-up-down", attrs: "data-scope" })}
      ${linkButton({ label: "管理知识点", attrs: "data-manage-topics" })}
    </div>
    <div class="mn-library-coverage">
      <div><strong>${pool.length - pending.length} / ${pool.length} 题已有知识点</strong>
      <div class="mn-topic-hint" role="status">${escapeHtml(hint)}</div></div>
      ${pending.length ? actionButton({ label: "手动标注", size: "sm", attrs: "data-manual" }) : ""}
      ${job?.error && pending.length ? actionButton({ label: "重试", size: "sm", attrs: "data-ai-retry" }) : ""}
      ${job?.suggestions.length ? actionButton({ label: `核对 ${job.suggestions.length} 题`, size: "sm", attrs: "data-review-ai" }) : ""}
      ${actionButton({ label: "AI 整理知识点", icon: "sparkles", size: "sm", attrs: "data-ai" + (job?.running ? " disabled" : "") })}
    </div>
    <div class="mn-library-bar">
      ${searchBox({ placeholder: "搜索题干、题号、知识点", ariaLabel: "搜索题目", value: this.query, attrs: "data-query" })}
      <div class="mn-library-tabs">${Object.entries(filters).map(([key, label]) => actionButton({ label, size: "sm", attrs: `data-filter="${key}"` })).join("")}</div>
    </div><div data-results></div>`;
    const scope = panel.querySelector<HTMLButtonElement>("[data-scope]");
    if (scope) scope.onclick = () => new ScopePicker(app, scopes, key => {
      this.open(this.mode);
      if (byPaper) actions.choosePaper(key);
      else this.path = key;
      actions.render();
    }).open();
    panel.querySelector<HTMLButtonElement>("[data-manage-topics]").onclick = actions.manage;
    const input = panel.querySelector<HTMLInputElement>("[data-query]");
    const results = panel.querySelector<HTMLElement>("[data-results]");
    const selected = new Set<string>();
    const draw = () => {
      panel.querySelectorAll<HTMLElement>("[data-filter]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.filter === this.filter)));
      const key = this.query.trim().toLowerCase();
      const rows = (this.filter === "missing" ? pending : pool).filter(q => {
        if (this.filter === "fresh" && answered.has(q.qid)) return false;
        if (this.filter === "wrong" && !wrong.has(q.qid)) return false;
        return !key || [q.stem, numberFor(q), ...topics(q.tags)].some(text => text.toLowerCase().includes(key));
      });
      if (!rows.length) {
        results.innerHTML = emptyState(pool.length ? "没有匹配的题目" : "暂无题目", "");
        return;
      }
      const practice = rows.flatMap(({ qid }) => {
        if (selected.size && !selected.has(qid)) return [];
        const link = links.get(qid);
        return link ? [{ qid, paperId: link.paperId }] : [];
      });
      results.innerHTML = `<div class="mn-library-bar mn-library-bulk">
        <label><input type="checkbox" data-all> ${selected.size ? `已选 ${selected.size} 题` : `全选 ${rows.length} 题`}</label>
        ${selected.size ? actionButton({ label: "关联知识点", size: "sm", attrs: "data-batch" }) : ""}
        ${actionButton({ label: `练习 ${practice.length} 题`, variant: "primary", size: "sm", attrs: "data-practice" + (practice.length ? "" : " disabled") })}
      </div>${rows.slice(0, this.limit).map((q, index) => {
        const names = topics(q.tags);
        const number = numberFor(q);
        const status = wrong.has(q.qid) ? "曾答错" : answered.has(q.qid) ? "已答对" : "未作答";
        return `<div class="mn-library-row" data-row="${index}" data-notebook-qid="${escapeHtml(q.qid)}">
          <input type="checkbox" aria-label="选择${number}" ${selected.has(q.qid) ? "checked" : ""}>
          <div><button class="mn-question-link" type="button" data-detail>${escapeHtml(questionDisplayTitle(q.stem))}</button>
          <div class="mn-library-info"><span>${number}</span><span>${status}</span>
          ${linkButton({ label: escapeHtml(names.join("、") || "＋ 标注知识点"), attrs: "data-annotate", className: "mn-library-tag" })}</div></div>
          ${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}</div>`;
      }).join("")}${rows.length > this.limit ? actionButton({ label: "显示更多", attrs: "data-more" }) : ""}`;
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
        if (target.closest("[data-practice]")) actions.practice(practice);
        if (target.closest("[data-more]")) {
          this.limit += 50;
          draw();
        }
        if (target.closest("[data-batch]")) {
          const qids = [...selected];
          new TopicPicker(app, catalog(state), path => {
            void actions.save({ kind: "add", path, qids }).catch(error => new Notice(error.message));
          }).open();
        }
        const row = target.closest<HTMLElement>("[data-row]");
        if (!row) return;
        const question = rows[Number(row.dataset.row)];
        if (target.closest("[data-edit]")) actions.edit(question);
        if (target.closest("[data-detail]")) actions.detail(question.qid, byPaper ? paper?.id : undefined);
        if (target.closest("[data-annotate]")) actions.annotate(question.qid);
        if (target.matches('input[type="checkbox"]')) {
          if (selected.has(question.qid)) selected.delete(question.qid);
          else selected.add(question.qid);
          draw();
          results.querySelector<HTMLInputElement>(`[data-row="${row.dataset.row}"] input`)?.focus({ preventScroll: true });
        }
      };
      actions.hydrate(results);
    };
    const filter = (value: Filter) => {
      this.filter = value;
      this.query = input.value;
      this.limit = 50;
      selected.clear();
      draw();
    };
    input.oninput = event => { if (!(event as InputEvent).isComposing) filter(this.filter); };
    input.addEventListener("compositionend", () => filter(this.filter));
    panel.querySelectorAll<HTMLElement>("[data-filter]").forEach(button => button.onclick = () => filter(button.dataset.filter as Filter));
    if (pending.length) {
      panel.querySelector<HTMLButtonElement>("[data-manual]").onclick = () => {
        input.value = "";
        filter("missing");
        if (pending.length === 1) actions.annotate(pending[0].qid);
      };
    }
    panel.querySelector<HTMLButtonElement>("[data-ai]").onclick = () => {
      if (!pool.length) return void new Notice("请先导入卷子或新增题目");
      new TopicSuggestions(app, pool, catalog(state), actions.save, numberFor).open();
    };
    const retry = panel.querySelector<HTMLButtonElement>("[data-ai-retry]");
    if (retry) retry.onclick = () => {
      void actions.analysis.start(paper.id, true);
      actions.render();
    };
    const review = panel.querySelector<HTMLButtonElement>("[data-review-ai]");
    if (review) review.onclick = () => new TopicSuggestions(app, pool, catalog(state), actions.save, numberFor, job.suggestions).open();
    draw();
  }
}
