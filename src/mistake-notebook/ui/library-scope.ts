import { App, FuzzySuggestModal, type FuzzyMatch } from "obsidian";
import { t } from "../i18n";
import type { NotebookState, PracticePackage } from "../types";
import { practiceRows, practiceSources, type PracticeInspection } from "../domain/practice-package";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, linkButton } from "./components";
import { ConfirmActionModal } from "./modals";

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
    aria-label="${escapeHtml(t("选择卷子范围：{name}", { name: label }))}" title="${name}"><span class="mn-scope-name">${name}</span><span class="mn-scope-count">${escapeHtml(t("{count} 题", { count }))}</span></button>`;
}

export function practiceTitle(pack: PracticePackage): string {
  return pack.studentPath.split("/").pop().replace(/\.md$/i, "");
}

function scopeChoices(state: NotebookState, counts: Map<string, Set<string>>, packs: PracticePackage[],
  dirty: (pack: PracticePackage) => boolean) {
  const choices = new Map<string, ScopeChoice>();
  choices.set("all", { group: "", label: t("全部卷子"), paperId: "" });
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
    choices.set("paper:" + paper.id, { group: t("原卷"), paperId: paper.id, detail: repeated.has(paper.title) ? paper.path : "",
      label: `${paper.title}　${t("{count} 题", { count: counts.get(paper.id)?.size ?? 0 })}` });
  }
  for (const pack of packs.slice().sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))) {
    const sources = practiceSources(state, pack, counts).map(({ paper, selected, total }) => {
      if (!paper) return t("原卷登记已失效");
      const name = repeated.has(paper.title) ? paper.path : paper.title;
      return t("{name} 选入 {selected} / {total} 题", { name, selected, total });
    }).join(t("、"));
    const path = repeated.has(practiceTitle(pack)) ? pack.studentPath + "　" : "";
    const gradable = practiceRows(state, pack).filter(row => !row.readOnly);
    const done = gradable.filter(row => row.attempt).length;
    choices.set("practice:" + pack.id, {
      group: t("重练卷"), pack, label: `${practiceTitle(pack)}　${gradable.length < pack.items.length ? t("{count} 题可判分（共 {total} 题）", { count: gradable.length, total: pack.items.length }) : t("{count} 题", { count: gradable.length })}`,
      detail: `${path}${sources}　${formatTime(pack.generatedAt)}　${t("已提交 {count} 题", { count: done })}${dirty(pack) ? t("，有草稿") : ""}`,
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
  removePack: (practiceId: string) => Promise<void>;
  onRemoved?: (practiceId: string) => void;
}

export class ScopePicker extends FuzzySuggestModal<string> {
  private first = new Set<string>();
  private choices: Map<string, ScopeChoice>;
  private related = new Set<string>();
  private relatedOnly = false;
  private toolbar: HTMLElement;
  private loading = false;
  private warning = "";
  private inspections: PracticeInspection[] = [];

  constructor(app: App, private options: ScopeOptions, private choose: (choice: ScopeChoice) => void) {
    super(app);
    this.choices = scopeChoices(options.state, options.counts, [], options.dirty);
    this.limit = this.choices.size;
    this.setPlaceholder(t("搜索卷子"));
    this.emptyStateText = t("没有匹配的卷子");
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
      this.inspections = inspections;
      if (!this.toolbar.isConnected) return;
      const available = inspections.filter(item => item.status === "available").map(item => item.pack);
      const unavailable = inspections.length - available.length;
      if (unavailable) this.warning = t("{count} 份重练卷暂不可用，请核对文件。", { count: unavailable });
      this.choices = scopeChoices(state, counts, available, dirty);
      for (const { status, pack, reason } of inspections) {
        if (status === "available" || !dirty(pack)) continue;
        this.choices.set("draft:" + pack.id, {
          group: t("暂存草稿"), label: practiceTitle(pack), pack, draftOnly: true,
          detail: t("{reason}。可查看草稿，恢复文件后才能提交。", { reason }),
        });
      }
      this.limit = this.choices.size;
      this.related = new Set(available.filter(pack => pack.items.some(item => item.paperId === paperId))
        .map(pack => "practice:" + pack.id));
    } catch (error) {
      this.inspections = [];
      this.warning = t("重练卷读取失败：{error}", { error: error instanceof Error ? error.message : String(error) });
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
    if (this.loading) tools.push(`<span role="status">${escapeHtml(t("正在核对重练卷…"))}</span>`);
    if (this.options.paperId && !this.loading && this.related.size) {
      tools.push(actionButton({ label: this.relatedOnly ? "显示全部卷子" : escapeHtml(t("关联重练卷（{count}）", { count: this.related.size })),
        size: "sm", attrs: `data-related aria-pressed="${this.relatedOnly}"` }));
    }
    if (this.warning) {
      tools.push(`<span role="alert">${escapeHtml(this.warning)}</span>`,
        linkButton({ label: "重试", attrs: "data-retry-packs" }),
        linkButton({ label: "查看对账", attrs: "data-reconcile-packs" }));
    }
    if (!this.loading) {
      for (const item of this.inspections) {
        if (item.status === "missing") {
          tools.push(`<span>${escapeHtml(practiceTitle(item.pack))}</span>`,
            actionButton({ label: "这份重练卷已删除", size: "sm", variant: "danger", attrs: `data-forget-practice="${escapeHtml(item.pack.id)}"` }));
        } else if (item.status === "available") {
          tools.push(`<span>${escapeHtml(practiceTitle(item.pack))}</span>`,
            actionButton({ label: "删除重练卷", size: "sm", variant: "danger", attrs: `data-delete-practice="${escapeHtml(item.pack.id)}"` }));
        }
      }
    }
    if (!this.warning && !this.loading && this.choices.size === this.options.state.papers.length + 1) {
      tools.push(`<span>${escapeHtml(t("暂无重练卷。在题目列表勾选题目后生成。"))}</span>`);
    } else if (!this.warning && !this.loading && this.options.paperId && !this.related.size) {
      tools.push(`<span>${escapeHtml(t("此原卷暂无关联重练卷。"))}</span>`);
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
      const practiceId = button.dataset.forgetPractice || button.dataset.deletePractice;
      if (practiceId) {
        const missing = Boolean(button.dataset.forgetPractice);
        new ConfirmActionModal(
          this.app,
          missing ? "这份重练卷已删除？" : "删除重练卷？",
          missing
            ? "只从重练卷清单去掉这份登记。作答、题目、复习卡和原卷都保留。"
            : "只删除这一对学生卷和解析卷，并去掉登记。作答、题目、复习卡和原卷都保留。",
          missing ? "去掉登记" : "删除重练卷",
          async () => {
            await this.options.removePack(practiceId);
            this.options.onRemoved?.(practiceId);
            if (this.toolbar.isConnected) await this.load();
          },
          true,
        ).open();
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
