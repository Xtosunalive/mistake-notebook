import { App, Notice } from "obsidian";
import { parseSuggestions, suggestionPrompt, type Suggestion } from "../domain/topic-suggestions";
import type { Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";
import type { SaveKnowledge } from "./topic-editor";

export class TopicSuggestions extends AppModal {
  private raw = "";

  constructor(app: App, private questions: Question[], private paths: string[], private save: SaveKnowledge,
    private number: (question: Question) => string) {
    super(app, { size: "md", className: "mn-topic-suggestions" });
  }

  onOpen(): void {
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">AI 辅助补全知识点</h2>',
      body: `<strong>本次整理 ${this.questions.length} 道未分类题</strong>
        <p>复制题干、选项、标答、解析和已有知识点目录，发给你选择的 AI。</p>
        ${actionButton({ label: "复制题目和提示词", attrs: "data-copy-questions" })}
        <label class="mn-library-field">把 AI 返回的 JSON 数组粘贴到这里
          <textarea rows="6" spellcheck="false" data-response placeholder='[{"id":"…","tags":["英语/语法/时态"]}]'>${escapeHtml(this.raw)}</textarea>
        </label>`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "核对建议", variant: "primary", attrs: "data-preview" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    this.contentEl.querySelector<HTMLButtonElement>("[data-copy-questions]").onclick = async () => {
      try {
        await navigator.clipboard.writeText(suggestionPrompt(this.questions, this.paths));
        new Notice("已复制，请粘贴到你选择的 AI 中");
      } catch { new Notice("复制失败，请检查剪贴板权限"); }
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-preview]").onclick = () => {
      this.raw = this.contentEl.querySelector<HTMLTextAreaElement>("[data-response]").value;
      try { this.preview(parseSuggestions(this.raw, this.questions)); }
      catch (error) { new Notice(error.message); }
    };
  }

  private preview(entries: Suggestion[]): void {
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">核对知识点建议</h2>',
      body: `<p>${this.questions.length} 题中有 ${entries.length} 题收到建议。可直接修改，多个知识点用逗号分隔。只保存勾选项。</p>
        ${entries.map(({ question, tags }) => `<div class="mn-suggestion-row">
          <label><input type="checkbox" checked> ${escapeHtml(this.number(question))}　${escapeHtml(question.stem)}</label>
          <input class="mn-topic-input" type="text" aria-label="${escapeHtml(this.number(question))}知识点" value="${escapeHtml(tags.join("，"))}">
        </div>`).join("")}`,
      footer: actionButton({ label: "返回修改", attrs: "data-back" }) + actionButton({ label: "应用所选", variant: "primary", attrs: "data-apply" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => this.onOpen();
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
        await this.save({ kind: "suggest", entries: selected });
        this.close();
        new Notice(`已为 ${selected.length} 题补充知识点`);
      } catch (error) {
        new Notice(error.message);
        submit.disabled = false;
      }
    };
  }
}
