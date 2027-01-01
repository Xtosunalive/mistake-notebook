import { setIcon } from "obsidian";
import type { NotebookState, Question } from "../types";
import { UNCLASSIFIED } from "../domain/knowledge";
import { t } from "../i18n";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton } from "./components";
import { pagerHtml, paginate, pagerStep } from "./paging";
import { topicPaperRows } from "./topic-papers";

interface TopicActions {
  edit: (question: Question) => void;
  link: (qids: string[]) => void;
  unlink: (qids: string[]) => void;
}

export class TopicQuestions {
  private rows: ReturnType<typeof topicPaperRows>;
  private selected = new Set<string>();
  private folded = new Set<string | null>();
  private pageState = { page: 0, size: 0 };
  private list: HTMLElement;
  private pager: HTMLElement;
  private batch: HTMLElement;
  private toggle: HTMLButtonElement;
  private multi = false;

  constructor(state: NotebookState, questions: Question[], private path: string, private actions: TopicActions) {
    this.rows = topicPaperRows(state, questions);
  }

  mount(pane: HTMLElement): void {
    this.list = pane.createDiv({ cls: "mn-topic-list" });
    this.pager = pane.createDiv({ cls: "mn-topic-pager" });
    this.pager.onclick = event => {
      const step = pagerStep(event, "data-topic-page");
      if (!step) return;
      this.pageState.page += step;
      this.renderPage();
      this.list.scrollTop = 0;
    };
    this.toggle = pane.querySelector("[data-topic-multi]");
    this.toggle.disabled = !this.rows.length;
    this.toggle.onclick = () => this.setMulti(!this.multi);
    this.batch = pane.createDiv({ cls: "mn-topic-batch" });
    this.batch.innerHTML = `<label class="mn-topic-all"><input type="checkbox" data-select-all>${escapeHtml(t("全选"))}</label>
      <span class="mn-topic-selected" role="status"></span>
      ${this.path && this.path !== UNCLASSIFIED ? actionButton({ label: "移出分类", attrs: "data-unlink" }) : ""}
      ${actionButton({ label: "关联知识点", variant: "primary", attrs: "data-link" })}`;
    this.batch.querySelector<HTMLInputElement>("[data-select-all]").onchange = event => {
      const checked = (event.target as HTMLInputElement).checked;
      this.selected.clear();
      if (checked) for (const row of this.rows) this.selected.add(row.question.qid);
      this.list.querySelectorAll<HTMLInputElement>("input").forEach(box => box.checked = checked);
      this.updateSelection();
    };
    this.batch.querySelector<HTMLButtonElement>("[data-link]").onclick = () => this.actions.link([...this.selected]);
    const unlink = this.batch.querySelector<HTMLButtonElement>("[data-unlink]");
    if (unlink) unlink.onclick = () => this.actions.unlink([...this.selected]);
    this.setMulti(this.multi);
  }

  cancelMulti(): boolean {
    if (!this.multi) return false;
    this.setMulti(false);
    this.toggle.focus();
    return true;
  }

  private setMulti(multi: boolean): void {
    this.multi = multi;
    if (!multi) this.selected.clear();
    this.batch.hidden = !multi;
    this.toggle.setAttribute("aria-pressed", String(multi));
    this.toggle.lastElementChild.textContent = multi ? t("取消") : t("多选");
    this.renderPage();
    this.updateSelection();
  }

  private updateSelection(): void {
    const count = this.selected.size;
    const all = this.batch.querySelector<HTMLInputElement>("[data-select-all]");
    all.checked = count > 0 && count === this.rows.length;
    all.indeterminate = count > 0 && !all.checked;
    this.batch.querySelector(".mn-topic-selected").textContent = count ? t("已选 {count} 题", { count }) : "";
    this.batch.querySelectorAll("button").forEach(button => button.disabled = !count);
  }

  private renderPage(): void {
    const slice = paginate(this.rows, this.pageState, this.list, { row: 56, rowNarrow: 74, reserve: 100 });
    this.list.empty();
    this.pager.innerHTML = slice.pages > 1 ? pagerHtml("data-topic-page", slice) : "";
    if (!slice.total) {
      const text = this.path === UNCLASSIFIED ? t("所有题目都已分类") : this.path ? t("暂无关联题目") : t("请先导入卷子或新增题目");
      this.list.createDiv({ cls: "mn-topic-hint", text });
      return;
    }
    let section: HTMLDetailsElement;
    let previous: string | null;
    for (const { paper, question, order } of slice.items) {
      const id = paper?.id ?? null;
      if (!section || previous !== id) {
        previous = id;
        const details = this.list.createEl("details", { cls: "mn-topic-paper" });
        details.open = !this.folded.has(id);
        details.ontoggle = () => {
          if (!details.isConnected) return;
          if (details.open) this.folded.delete(id);
          else this.folded.add(id);
        };
        const summary = details.createEl("summary");
        setIcon(summary.createSpan(), "file-text");
        summary.createSpan({ text: paper?.title || t("未关联试卷") });
        setIcon(summary.createSpan(), "chevron-down");
        section = details;
      }
      const row = section.createDiv({ cls: "mn-topic-item" });
      const label = questionDisplayTitle(question.stem);
      const content = this.multi ? row.createEl("label") : row.createEl("button", { cls: "mn-topic-question" });
      if (this.multi) {
        const box = content.createEl("input", { type: "checkbox" });
        box.checked = this.selected.has(question.qid);
        box.onchange = () => {
          if (box.checked) this.selected.add(question.qid);
          else this.selected.delete(question.qid);
          this.updateSelection();
        };
      } else {
        content.onclick = () => this.actions.edit(question);
        content.title = t("编辑知识点");
      }
      content.createEl("small", { text: String(order).padStart(2, "0") });
      content.createSpan({ cls: "mn-topic-question-text", text: label });
      if (!this.multi) setIcon(content.createSpan(), "chevron-right");
    }
  }
}
