import { App, Notice, SuggestModal } from "obsidian";
import { catalog, isCause, topicPath, topics, UNCLASSIFIED, type KnowledgeChange } from "../domain/knowledge";
import type { Knowledge, NotebookState, Question } from "../types";
import { batchResultMessage, runBatch } from "./batch";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";

export type SaveKnowledge = (change: KnowledgeChange) => Promise<void>;

export function annotationRow(question: Question, knowledge: Knowledge, attemptId?: string, learnable = false): string {
  const causes = attemptId ? knowledge.causes[attemptId] : [];
  const names = topics(question.tags);
  const label = attemptId ? "编辑知识点与错因" : "编辑知识点";
  // 答对也能查：提交后知识点名成为学习入口；未提交时的折叠区不加通向学习材料的入口。
  const nameHtml = learnable && names.length
    ? names.map((name) => `<button type="button" class="mn-link-button mn-annotation-learn" data-learn-topic="${escapeHtml(name)}" aria-label="学习${escapeHtml(name)}">${escapeHtml(name)}</button>`).join('<span class="mn-annotation-sep">、</span>')
    : escapeHtml(names.join("、") || UNCLASSIFIED);
  return `<div class="mn-annotation">
    <div><span>知识点</span> ${nameHtml}</div>
    ${attemptId ? `<div><span>本次错因</span> ${escapeHtml(causes?.join("、") || "待标注")}</div>` : ""}
    ${actionButton({ label, size: "sm", attrs: `data-edit-topic="${escapeHtml(question.qid)}" data-attempt="${escapeHtml(attemptId || "")}"` })}
  </div>`;
}

export class TopicPicker extends SuggestModal<string> {
  constructor(app: App, private names: string[], private choose: (name: string) => void, private allowNew = true) {
    super(app);
    this.setPlaceholder(allowNew ? "搜索或新建，用 / 分隔层级" : "搜索知识点");
    this.emptyStateText = "没有匹配的知识点";
  }

  getSuggestions(query: string): string[] {
    const key = query.trim().replace(/^#/, "");
    const matches = this.names.filter(name => name.toLowerCase().includes(key.toLowerCase()));
    if (key && this.allowNew && !matches.includes(key)) matches.splice(Math.min(matches.length, 8), 0, key);
    return matches;
  }

  renderSuggestion(name: string, el: HTMLElement): void {
    el.setText(this.names.includes(name) ? name : "新建　" + name);
  }

  onChooseSuggestion(name: string): void {
    try { this.choose(topicPath(name)); }
    catch (error) { new Notice(error.message); }
  }
}

export class TopicEditor extends AppModal {
  private selected: string[];
  private causes: string[];

  constructor(app: App, private state: NotebookState, private question: Question, private save: SaveKnowledge, private attemptId?: string) {
    super(app, { size: "md", className: "mn-topic-editor" });
    this.selected = topics(question.tags);
    this.causes = attemptId ? [...(state.knowledge.causes[attemptId] ?? [])] : [];
  }

  onOpen(): void {
    const legacy = this.question.tags.filter(isCause).map(tag => tag.slice(3)).filter(Boolean);
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${this.attemptId ? "编辑知识点与本次错因" : "编辑知识点"}</h2>`,
      body: `<p class="mn-topic-stem">${escapeHtml(questionDisplayTitle(this.question.stem))}</p>
        ${this.attemptId ? "<h3>知识点</h3>" : ""}<div class="mn-topic-choices" data-topics></div>
        <p class="mn-topic-hint">修改知识点会更新关联卷子和历史统计。</p>
        ${this.attemptId ? `<h3>本次错因</h3><div class="mn-topic-choices" data-causes></div>
          <input type="text" class="mn-topic-input" data-custom-cause placeholder="其他错因，按回车添加" aria-label="其他错因">` : ""}`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save" }),
    });
    const tags = this.contentEl.querySelector<HTMLElement>("[data-topics]");
    const renderTags = () => {
      tags.innerHTML = this.selected.map((name, i) => actionButton({
        label: escapeHtml(name) + " ×", attrs: `data-remove="${i}" aria-label="移除 ${escapeHtml(name)}"`,
      })).join("") + actionButton({ label: "＋ 添加知识点", attrs: "data-add-topic" });
    };
    renderTags();
    tags.onclick = event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      if (button.hasAttribute("data-add-topic")) {
        new TopicPicker(this.app, catalog(this.state), name => {
          if (!this.selected.includes(name)) this.selected.push(name);
          renderTags();
        }).open();
      } else {
        this.selected.splice(Number(button.dataset.remove), 1);
        renderTags();
      }
    };
    const custom = this.contentEl.querySelector<HTMLInputElement>("[data-custom-cause]");
    if (custom) {
      const choices = this.contentEl.querySelector<HTMLElement>("[data-causes]");
      const names = new Set([...legacy, "概念不清", "审题疏忽", "时态混淆", "拼写错误", "不会", ...this.causes]);
      const renderCauses = () => {
        choices.innerHTML = [...names].map(name => actionButton({ label: escapeHtml(name),
          attrs: `data-cause="${escapeHtml(name)}" aria-pressed="${this.causes.includes(name)}"`,
        })).join("");
      };
      renderCauses();
      choices.onclick = event => {
        const button = (event.target as Element).closest("button");
        if (!button) return;
        const name = button.dataset.cause;
        this.causes = this.causes.includes(name) ? this.causes.filter(value => value !== name) : [...this.causes, name];
        renderCauses();
      };
      custom.onkeydown = event => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        const name = custom.value.trim();
        if (!name) return;
        names.add(name);
        if (!this.causes.includes(name)) this.causes.push(name);
        custom.value = "";
        renderCauses();
      };
    }
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save]");
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await this.save({ kind: "edit", qid: this.question.qid, tags: this.selected, previous: this.question.tags,
          attemptId: this.attemptId, causes: [...this.causes, custom?.value.trim() || ""],
          previousCauses: this.state.knowledge.causes[this.attemptId] });
        this.close();
      } catch (error) {
        new Notice(error.message);
      } finally {
        submit.disabled = false;
      }
    };
  }
}

/** 批量手动标注：只从已有知识点里选，不在这里新建（新建只在管理知识点页顶部）。 */
export class ManualTopicModal extends AppModal {
  private selected: string[];
  private remaining: Question[];

  constructor(app: App, private state: NotebookState, private questions: Question[], private save: SaveKnowledge) {
    super(app, { size: "md", className: "mn-topic-editor" });
    this.remaining = questions;
    const union = new Set<string>();
    this.questions.forEach(question => topics(question.tags).forEach(name => union.add(name)));
    this.selected = [...union];
  }

  onOpen(): void {
    const names = catalog(this.state);
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">手动标注知识点</h2>`,
      body: `<p class="mn-topic-stem">已选 ${this.remaining.length} 题，保存后都标成下面选中的知识点。</p>
        <div class="mn-topic-choices" data-topics></div>
        <p class="mn-topic-hint" role="status" data-batch-status></p>
        <p class="mn-topic-hint">只使用已有知识点；需要新分类请到「管理知识点」新增。</p>`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save" }),
    });
    const box = this.contentEl.querySelector<HTMLElement>("[data-topics]");
    const renderChoices = () => {
      box.innerHTML = names.length
        ? names.map(name => actionButton({
            label: escapeHtml(name),
            attrs: `data-topic-choice="${escapeHtml(name)}" aria-pressed="${this.selected.includes(name)}"`,
          })).join("")
        : '<span class="mn-topic-hint">还没有知识点，先到「管理知识点」新增。</span>';
    };
    renderChoices();
    box.onclick = event => {
      const button = (event.target as Element).closest("button");
      if (!button) return;
      const name = button.dataset.topicChoice || "";
      this.selected = this.selected.includes(name) ? this.selected.filter(value => value !== name) : [...this.selected, name];
      button.setAttribute("aria-pressed", String(this.selected.includes(name)));
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save]");
    submit.onclick = async () => {
      const status = this.contentEl.querySelector<HTMLElement>("[data-batch-status]");
      const setControlsDisabled = (disabled: boolean) => {
        this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button").forEach(control => {
          control.disabled = disabled;
        });
      };
      submit.disabled = true;
      setControlsDisabled(true);
      try {
        const result = await runBatch(this.remaining, question =>
          this.save({ kind: "edit", qid: question.qid, tags: [...this.selected], previous: question.tags }));
        if (!result.failures.length) {
          this.close();
          new Notice(`已为 ${result.succeeded.length} 题更新知识点`);
          return;
        }
        this.remaining = result.failures.map(({ item }) => item);
        if (status) {
          status.setAttribute("role", "alert");
          const reason = result.failures[0].error;
          status.textContent = batchResultMessage("标注知识点", result) + (reason ? ` 最近错误：${reason}` : "");
        }
      } catch (error) {
        if (status) {
          status.setAttribute("role", "alert");
          status.textContent = error instanceof Error ? error.message : String(error);
        }
      } finally {
        submit.disabled = false;
        setControlsDisabled(false);
      }
    };
  }
}
