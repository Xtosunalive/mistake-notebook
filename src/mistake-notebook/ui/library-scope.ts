import { App, FuzzySuggestModal, type FuzzyMatch } from "obsidian";
import type { NotebookState, PracticePackage } from "../types";
import { practiceRows, practiceSources, type PracticeInspection } from "../domain/practice-package";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, linkButton } from "./components";

interface ScopeChoice {
  label: string;
  group: string;
  detail?: string;
  paperId?: string;
  pack?: PracticePackage;
  draftOnly?: boolean;
}

export function scopeButton(label: string, count: number): string {
  const name = escapeHtml(label);
  return `<button class="mn-scope-button" type="button" data-scope aria-haspopup="dialog"
    aria-label="选择卷子范围：${name}" title="${name}"><span class="mn-scope-name">${name}</span><span class="mn-scope-count">${count} 题</span></button>`;
}

export function practiceTitle(pack: PracticePackage): string {
  return pack.studentPath.split("/").pop().replace(/\.md$/i, "");
}

function scopeChoices(state: NotebookState, counts: Map<string, Set<string>>, packs: PracticePackage[],
  dirty: (pack: PracticePackage) => boolean) {
  const choices = new Map<string, ScopeChoice>();
  choices.set("all", { group: "", label: "全部卷子", paperId: "" });
  const titles = new Set<string>();
  const repeated = new Set<string>();
  for (const paper of state.papers) {
    if (titles.has(paper.title)) repeated.add(paper.title);
    titles.add(paper.title);
  }
  for (const pack of packs) {
    const title = practiceTitle(pack);
    if (titles.has(title)) repeated.add(title);
    titles.add(title);
  }
  for (const paper of state.papers) {
    choices.set("paper:" + paper.id, { group: "原卷", paperId: paper.id, detail: repeated.has(paper.title) ? paper.path : "",
      label: `${paper.title}　${counts.get(paper.id)?.size ?? 0} 题` });
  }
  for (const pack of packs.slice().sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))) {
    const sources = practiceSources(state, pack, counts).map(({ paper, selected, total }) => {
      if (!paper) return "原卷登记已失效";
      const name = repeated.has(paper.title) ? paper.path : paper.title;
      return `${name} 选入 ${selected} / ${total} 题`;
    }).join("、");
    const path = repeated.has(practiceTitle(pack)) ? pack.studentPath + "　" : "";
    const done = practiceRows(state, pack).filter(row => row.attempt).length;
    choices.set("practice:" + pack.id, {
      group: "重练卷", pack, label: `${practiceTitle(pack)}　${pack.items.length} 题`,
      detail: `${path}${sources}　${formatTime(pack.generatedAt)}　已提交 ${done} 题${dirty(pack) ? "，有草稿" : ""}`,
    });
  }
  return choices;
}

interface ScopeOptions {
  state: NotebookState;
  counts: Map<string, Set<string>>;
  paperId: string;
  dirty: (pack: PracticePackage) => boolean;
  inspect: () => Promise<PracticeInspection[]>;
  reconcile: () => void;
}

export class ScopePicker extends FuzzySuggestModal<string> {
  private first = new Set<string>();
  private choices: Map<string, ScopeChoice>;
  private related = new Set<string>();
  private relatedOnly = false;
  private toolbar: HTMLElement;
  private loading = false;
  private warning = "";

  constructor(app: App, private options: ScopeOptions, private choose: (choice: ScopeChoice) => void) {
    super(app);
    this.choices = scopeChoices(options.state, options.counts, [], options.dirty);
    this.limit = this.choices.size;
    this.setPlaceholder("搜索卷子");
    this.emptyStateText = "没有匹配的卷子";
  }

  onOpen() {
    super.onOpen();
    this.toolbar = document.createElement("div");
    this.toolbar.className = "mn-modal mn-button-row mn-scope-tools";
    this.resultContainerEl.before(this.toolbar);
    void this.load();
  }

  private async load() {
    if (this.loading) return;
    this.loading = true;
    this.relatedOnly = false;
    this.related.clear();
    this.warning = "";
    const { state, counts, paperId, inspect, dirty } = this.options;
    this.choices = scopeChoices(state, counts, [], dirty);
    this.updateResults();
    try {
      const inspections = await inspect();
      if (!this.toolbar.isConnected) return;
      const available = inspections.filter(item => item.status === "available").map(item => item.pack);
      const unavailable = inspections.length - available.length;
      if (unavailable) this.warning = `${unavailable} 份重练卷暂不可用，请核对文件。`;
      this.choices = scopeChoices(state, counts, available, dirty);
      for (const { status, pack, reason } of inspections) {
        if (status === "available" || !dirty(pack)) continue;
        this.choices.set("draft:" + pack.id, {
          group: "暂存草稿", label: practiceTitle(pack), pack, draftOnly: true,
          detail: reason + "。可查看草稿，恢复文件后才能提交。",
        });
      }
      this.limit = this.choices.size;
      this.related = new Set(available.filter(pack => pack.items.some(item => item.paperId === paperId))
        .map(pack => "practice:" + pack.id));
    } catch (error) {
      this.warning = "重练卷读取失败：" + (error instanceof Error ? error.message : String(error));
    } finally {
      this.loading = false;
      if (this.toolbar.isConnected) this.updateResults();
    }
  }

  private updateResults() {
    this.renderTools();
    this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
  }

  private renderTools() {
    const tools: string[] = [];
    if (this.loading) tools.push('<span role="status">正在核对重练卷…</span>');
    if (this.options.paperId && !this.loading && this.related.size) {
      tools.push(actionButton({ label: this.relatedOnly ? "显示全部卷子" : `关联重练卷（${this.related.size}）`,
        size: "sm", attrs: `data-related aria-pressed="${this.relatedOnly}"` }));
    }
    if (this.warning) {
      tools.push(`<span role="alert">${escapeHtml(this.warning)}</span>`,
        linkButton({ label: "重试", attrs: "data-retry-packs" }),
        linkButton({ label: "查看对账", attrs: "data-reconcile-packs" }));
    } else if (!this.loading && this.choices.size === this.options.state.papers.length + 1) {
      tools.push("<span>暂无重练卷。在题目列表勾选题目后生成。</span>");
    } else if (!this.loading && this.options.paperId && !this.related.size) {
      tools.push("<span>此原卷暂无关联重练卷。</span>");
    }
    this.toolbar.hidden = !tools.length;
    this.toolbar.innerHTML = tools.join("");
    this.toolbar.onclick = event => {
      const button = (event.target as HTMLElement).closest("button");
      if (!button) return;
      if (button.hasAttribute("data-retry-packs")) return void this.load();
      if (button.hasAttribute("data-reconcile-packs")) {
        this.close();
        this.options.reconcile();
        return;
      }
      this.relatedOnly = !this.relatedOnly;
      this.updateResults();
      this.inputEl.focus();
    };
  }

  onNoSuggestion() {
    super.onNoSuggestion();
    if (!this.inputEl.value) return;
    const clear = this.resultContainerEl.createDiv({ cls: "mn-modal mn-scope-tools" });
    clear.innerHTML = linkButton({ label: "清空搜索", attrs: "data-clear-scope" });
    clear.querySelector("button").onclick = () => {
      this.inputEl.value = "";
      this.updateResults();
      this.inputEl.focus();
    };
  }

  getItems() {
    return [...this.choices.keys()].filter(key => !this.relatedOnly || this.related.has(key));
  }

  getItemText(key: string) {
    const item = this.choices.get(key);
    return [item.group, item.label, item.detail].filter(Boolean).join(" ");
  }

  getSuggestions(query: string) {
    const matches = new Map(super.getSuggestions(query).map(result => [result.item, result]));
    const ordered = this.getItems().filter(key => matches.has(key));
    this.first.clear();
    let last = "";
    for (const key of ordered) {
      const group = this.choices.get(key).group;
      if (group !== last) this.first.add(key);
      last = group;
    }
    return ordered.map(key => matches.get(key));
  }

  renderSuggestion({ item }: FuzzyMatch<string>, el: HTMLElement) {
    const choice = this.choices.get(item);
    if (this.first.has(item)) el.createDiv({ cls: "suggestion-note" }).textContent = choice.group;
    const title = el.createDiv({ cls: "suggestion-title" });
    title.textContent = choice.label;
    if (choice.paperId === "") title.dataset.allScope = "";
    if (choice.draftOnly) title.dataset.draftScope = choice.pack.id;
    else if (choice.pack) title.dataset.practiceScope = choice.pack.id;
    if (choice.detail) el.createDiv({ cls: "suggestion-note" }).textContent = choice.detail;
  }

  onChooseItem(key: string) { this.choose(this.choices.get(key)); }
}
