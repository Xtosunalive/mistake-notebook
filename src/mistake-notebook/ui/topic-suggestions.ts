import { App, Notice } from "obsidian";
import { analyzeTopics, askModel, readConnection } from "../adapters/topic-model";
import { topics } from "../domain/knowledge";
import { parseSuggestions, suggestionPrompt, type Suggestion, type TopicScope } from "../domain/topic-suggestions";
import type { Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";
import { TopicConnectionModal } from "./topic-connection";
import type { SaveKnowledge } from "./topic-editor";

export class TopicSuggestions extends AppModal {
  private raw = "";
  private mode: TopicScope;
  private missing: Question[];
  private run = 0;

  constructor(app: App, private questions: Question[], private paths: string[], private save: SaveKnowledge,
    private number: (question: Question) => string, private suggestions: Suggestion[] = []) {
    super(app, { size: "md", className: "mn-topic-suggestions" });
    this.missing = questions.filter(q => !topics(q.tags).length);
    this.mode = this.missing.length ? "missing" : "review";
  }

  onOpen(): void {
    if (this.suggestions.length) this.preview(this.suggestions);
    else this.setup();
  }

  onClose(): void {
    this.run++;
    super.onClose();
  }

  private setup(): void {
    const connection = readConnection(this.app);
    const configured = connection.endpoint && connection.model;
    const review = this.mode === "review";
    const batch = review ? this.questions : this.missing;
    const canSwitch = this.missing.length && this.missing.length !== this.questions.length;
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">AI 整理知识点</h2>',
      body: `<div class="mn-ai-line"><strong>${review ? "复核全部 " : "补全未分类 "}${batch.length} 题</strong>
        ${canSwitch ? actionButton({ label: review ? "只补未分类" : "复核全部题目", size: "sm", attrs: "data-switch-scope" }) : ""}</div>
        <p>${review ? "逐题比较已有分类和 AI 建议，勾选后才会替换该题的知识点。" : "AI 会优先使用已有目录，核对后再保存。"}</p>
        <div class="mn-ai-line"><span>${configured ? escapeHtml(connection.model) : "连接模型后可直接分析"}</span>
          ${actionButton({ label: "AI 整理设置", attrs: "data-settings", size: "sm" })}</div>
        <p class="mn-topic-hint">${configured ? "分析时发送题干、选项、标答、解析和目录至 " + escapeHtml(connection.endpoint) : "也可以复制题目和提示词，交给你选择的 AI。"}</p>
        <p role="status" data-model-status></p>
        <details ${configured ? "" : "open"}><summary>手动复制与粘贴</summary>
          ${actionButton({ label: "复制题目和提示词", attrs: "data-copy-questions" })}
          <label class="mn-library-field">粘贴 AI 返回的 JSON 数组
            <textarea rows="4" spellcheck="false" data-response placeholder='[{"id":"…","tags":["英语/语法/时态"]}]'>${escapeHtml(this.raw)}</textarea>
          </label>
          ${actionButton({ label: "核对建议", variant: configured ? "subtle" : "primary", attrs: "data-preview" })}
        </details>`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + (configured ? actionButton({ label: "开始分析", variant: "primary", attrs: "data-analyze" }) : ""),
    });
    const el = this.contentEl;
    const raw = el.querySelector<HTMLTextAreaElement>("[data-response]");
    const status = el.querySelector<HTMLElement>("[data-model-status]");
    const change = el.querySelector<HTMLButtonElement>("[data-switch-scope]");
    if (change) change.onclick = () => {
      this.mode = review ? "missing" : "review";
      this.raw = "";
      this.setup();
    };
    el.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    el.querySelector<HTMLButtonElement>("[data-settings]").onclick = () => {
      this.raw = raw.value;
      new TopicConnectionModal(this.app, () => this.setup()).open();
    };
    el.querySelector<HTMLButtonElement>("[data-copy-questions]").onclick = async () => {
      try {
        await navigator.clipboard.writeText(suggestionPrompt(batch, this.paths, this.mode));
        new Notice("已复制，请粘贴到你选择的 AI 中");
      } catch { new Notice("复制失败，请检查剪贴板权限"); }
    };
    el.querySelector<HTMLButtonElement>("[data-preview]").onclick = () => {
      this.raw = raw.value;
      try { this.preview(parseSuggestions(this.raw, batch, this.mode)); }
      catch (error) { new Notice(error.message); }
    };
    const analyze = el.querySelector<HTMLButtonElement>("[data-analyze]");
    if (analyze) analyze.onclick = async () => {
      const run = ++this.run;
      const current = () => this.run === run && this.contentEl.isConnected
        && JSON.stringify(readConnection(this.app)) === JSON.stringify(connection);
      const controls = el.querySelectorAll<HTMLButtonElement>("button:not([data-cancel])");
      controls.forEach(button => button.disabled = true);
      status.setText(`正在分析 ${batch.length} 题…`);
      try {
        const entries = await analyzeTopics(batch, this.paths, this.mode, prompt => askModel(this.app, connection, prompt), current);
        if (current()) this.preview(entries);
      } catch (error) { status.setText(error.message); }
      finally { controls.forEach(button => button.disabled = false); }
    };
  }

  private preview(entries: Suggestion[]): void {
    const review = this.mode === "review";
    const total = review ? this.questions.length : this.missing.length;
    if (!entries.length) throw new Error("本批没有可用建议，可稍后手动补充");
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">核对知识点建议</h2>',
      body: `<p>${total} 题中有 ${entries.length} 题收到建议。多个知识点用逗号分隔。${review ? "勾选后将替换该题在所有卷子中的分类。" : "只保存勾选项。"}</p>
        ${entries.map(({ question, tags }) => `<div class="mn-suggestion-row">
          <label><input type="checkbox" ${review || this.suggestions.length ? "" : "checked"}> ${escapeHtml(this.number(question))}　${escapeHtml(question.stem)}</label>
          ${review ? `<span class="mn-topic-hint">已有分类　${escapeHtml(topics(question.tags).join("、") || "未分类")}</span>` : ""}
          <input class="mn-topic-input" type="text" aria-label="${escapeHtml(this.number(question))}知识点" value="${escapeHtml(tags.join("，"))}">
        </div>`).join("")}`,
      footer: actionButton({ label: "返回整理", attrs: "data-back" }) + actionButton({ label: "应用所选", variant: "primary", attrs: "data-apply" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => this.setup();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-apply]");
    submit.onclick = async () => {
      const selected = Array.from(this.contentEl.querySelectorAll(".mn-suggestion-row")).flatMap((row, index) => {
        if (!row.querySelector<HTMLInputElement>('input[type="checkbox"]').checked) return [];
        const tags = row.querySelector<HTMLInputElement>('input[type="text"]').value.split(/[,，]/);
        return [{ question: entries[index].question, tags }];
      });
      if (!selected.length) return void new Notice("请勾选要应用的建议");
      submit.disabled = true;
      try {
        await this.save({ kind: "suggest", entries: selected, review });
        this.close();
        new Notice(`已为 ${selected.length} 题更新知识点`);
      } catch (error) {
        new Notice(error.message);
        submit.disabled = false;
      }
    };
  }
}
