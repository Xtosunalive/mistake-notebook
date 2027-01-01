import { App, Notice } from "obsidian";
import { analyzeTopics, askModel, readConnection } from "../adapters/topic-model";
import { topics } from "../domain/knowledge";
import { parseSuggestions, suggestionPrompt, type Suggestion, type TopicScope } from "../domain/topic-suggestions";
import { getLocale, t } from "../i18n";
import type { Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";
import { TopicConnectionModal } from "./topic-connection";
import type { SaveKnowledge } from "./topic-editor";

export class TopicSuggestions extends AppModal {
  private drafts: Record<TopicScope, string> = { missing: "", review: "" };
  private manual = false;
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
    const configured = Boolean(connection.endpoint && connection.model);
    const manual = this.manual || !configured;
    const review = this.mode === "review";
    const batch = review ? this.questions : this.missing;
    const canSwitch = this.missing.length > 0 && this.missing.length < this.questions.length;
    const scope = canSwitch ? `<div class="mn-ai-options" role="group" aria-label="${escapeHtml(t("分析范围"))}">
      <label><input type="radio" name="scope" value="missing" ${review ? "" : "checked"}>${escapeHtml(t("未分类（{count} 题）", { count: this.missing.length }))}</label>
      <label><input type="radio" name="scope" value="review" ${review ? "checked" : ""}>${escapeHtml(t("全部（{count} 题）", { count: this.questions.length }))}</label>
    </div>` : `<strong>${escapeHtml(review ? t("复核已有分类（{count} 题）", { count: batch.length }) : t("补全未分类题（{count} 题）", { count: batch.length }))}</strong>`;
    const alternative = configured ? actionButton({
      label: manual ? "使用模型" : "手动粘贴", attrs: "data-switch-method", className: "mn-ai-secondary",
    }) : "";
    const primary = manual
      ? actionButton({ label: "核对建议", variant: "primary", attrs: "data-preview" })
      : actionButton({ label: "开始分析", variant: "primary", attrs: "data-analyze" });
    const paste = `<div class="mn-ai-line">
        <label for="mn-ai-response">${escapeHtml(t("AI 返回的 JSON"))}</label>
        ${actionButton({ label: "复制题目和提示词", size: "sm", attrs: "data-copy-questions" })}
      </div><textarea id="mn-ai-response" rows="5" spellcheck="false" data-response placeholder="${escapeHtml(t("粘贴 AI 返回的内容"))}">${escapeHtml(this.drafts[this.mode])}</textarea>`;
    const model = `<div class="mn-ai-line"><span>${escapeHtml(t("模型"))}</span><strong>${escapeHtml(connection.model)}</strong></div>
      <details><summary>${escapeHtml(t("发送内容与地址"))}</summary>
        <p class="mn-topic-hint">${escapeHtml(t("题目标识、题干、选项、标准答案、解析、知识点目录{extra}", { extra: review ? t("和已有分类") : "" }))}<br>${escapeHtml(connection.endpoint)}</p>
      </details>`;
    this.setFrame({
      header: `<div class="mn-app-modal-title-row"><h2 class="mn-app-modal-title">${escapeHtml(t("AI 给题目分类"))}</h2>
        ${actionButton({ label: configured ? "模型设置" : "连接模型", attrs: "data-settings", size: "sm" })}</div>`,
      body: `<div class="mn-ai-setup">${scope}${manual ? paste : model}
        <div class="mn-ai-feedback"><span role="status" data-model-status></span></div></div>`,
      footer: alternative + actionButton({ label: "取消", attrs: "data-cancel" }) + primary,
    });
    const el = this.contentEl;
    const status = el.querySelector<HTMLElement>("[data-model-status]");
    const raw = el.querySelector<HTMLTextAreaElement>("[data-response]");
    el.querySelectorAll<HTMLInputElement>('input[name="scope"]').forEach(input => {
      input.onchange = () => {
        this.mode = input.value as TopicScope;
        this.setup();
        el.querySelector<HTMLInputElement>('input:checked')?.focus();
      };
    });
    const change = el.querySelector<HTMLButtonElement>("[data-switch-method]");
    if (change) change.onclick = () => {
      this.manual = !manual;
      this.setup();
    };
    el.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    const settings = el.querySelector<HTMLButtonElement>("[data-settings]");
    settings.onclick = () => {
      new TopicConnectionModal(this.app, () => this.setup()).open();
    };
    if (manual) {
      const preview = el.querySelector<HTMLButtonElement>("[data-preview]");
      preview.disabled = !raw.value.trim();
      raw.oninput = () => {
        this.drafts[this.mode] = raw.value;
        preview.disabled = !raw.value.trim();
        status.empty();
      };
      el.querySelector<HTMLButtonElement>("[data-copy-questions]").onclick = async () => {
        try {
          await navigator.clipboard.writeText(suggestionPrompt(batch, this.paths, this.mode));
          new Notice(t("已复制，请粘贴到 AI 对话中"));
        } catch { new Notice(t("复制失败，请检查剪贴板权限")); }
      };
      preview.onclick = () => {
        try { this.preview(parseSuggestions(raw.value, batch, this.mode)); }
        catch (error) { status.setText(error.message); }
      };
      return;
    }
    const analyze = el.querySelector<HTMLButtonElement>("[data-analyze]");
    const sameConnection = () => JSON.stringify(readConnection(this.app)) === JSON.stringify(connection);
    analyze.onclick = async () => {
      if (!sameConnection()) {
        this.setup();
        return;
      }
      const run = ++this.run;
      const current = () => this.run === run && status.isConnected && sameConnection();
      const controls = el.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button:not([data-cancel]), input");
      controls.forEach(button => button.disabled = true);
      status.setAttribute("role", "status");
      status.parentElement.removeClass("mn-ai-error");
      status.setText(t("正在分析 {count} 题…", { count: batch.length }));
      try {
        const entries = await analyzeTopics(batch, this.paths, this.mode, prompt => askModel(this.app, connection, prompt), current);
        if (current()) this.preview(entries);
      } catch (error) {
        if (run !== this.run || !status.isConnected) return;
        status.setAttribute("role", "alert");
        status.setText(error.message || t("分析失败，请重试"));
        const feedback = status.parentElement;
        feedback.addClass("mn-ai-error");
        analyze.querySelector("span").textContent = t("重试");
        feedback.append(settings, analyze);
        feedback.scrollIntoView({ block: "nearest" });
      } finally {
        controls.forEach(button => button.disabled = false);
      }
    };
  }

  private preview(entries: Suggestion[]): void {
    const review = this.mode === "review";
    const total = review ? this.questions.length : this.missing.length;
    const currentKey = (entry: Suggestion) => JSON.stringify(entry.question.tags);
    const sameCurrent = entries.filter(entry => JSON.stringify(entry.tags) === currentKey(entry));
    const actionable = entries.filter(entry => JSON.stringify(entry.tags) !== currentKey(entry));
    if (!actionable.length) throw new Error(t("AI 未给出新建议：{count} 条与现分类相同，请手动标注或重新分析", { count: sameCurrent.length }));
    const missing = total - actionable.length - sameCurrent.length;
    const note = review ? t("保存后，关联卷子中的分类也会更新。") : "";
    const excludedText = sameCurrent.length
      ? (getLocale() === "zh"
        ? `已排除 ${sameCurrent.length} 条与现分类相同的建议。`
        : t("已排除 {count} 条与现分类相同的建议。", { count: sameCurrent.length }))
      : "";
    const sep = t("、");
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(t("核对知识点（{count} 题）", { count: actionable.length }))}</h2>`,
      body: `<div class="mn-topic-hint mn-suggestion-summary" role="status">
          ${escapeHtml(excludedText)}
          ${escapeHtml(missing ? t("另有 {count} 题没有建议。", { count: missing }) : t("所有题目都有建议。"))}
          ${escapeHtml(note)}${note ? " " : ""}${escapeHtml(t("多个知识点用逗号分隔。"))}
        </div>
        <fieldset class="mn-suggestion-list">
          <legend class="mn-visually-hidden">${escapeHtml(t("选择要保存的知识点建议"))}</legend>
          ${actionable.map(({ question, tags }) => {
            const number = this.number(question);
            const current = topics(question.tags).join(sep) || t("未分类");
            return `<div class="mn-suggestion-row">
              <label class="mn-suggestion-question">
                <input type="checkbox" ${review || this.suggestions.length ? "" : "checked"} aria-label="${escapeHtml(t("选择 {number}", { number }))}">
                <span class="mn-suggestion-number">${escapeHtml(number)}</span>
                <span class="mn-suggestion-stem">${escapeHtml(question.stem)}</span>
              </label>
              ${review ? `<span class="mn-topic-hint mn-suggestion-current">${escapeHtml(t("已有分类：{current}", { current }))}</span>` : ""}
              <input class="mn-topic-input" type="text" aria-label="${escapeHtml(t("{number}知识点", { number }))}" value="${escapeHtml(tags.join("，"))}">
            </div>`;
          }).join("")}
        </fieldset>`,
      footer: actionButton({ label: "返回", attrs: "data-back" }) + actionButton({ label: "保存所选", variant: "primary", attrs: "data-apply" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => this.setup();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-apply]");
    const updateCount = () => {
      const count = this.contentEl.querySelectorAll(".mn-suggestion-row input:checked").length;
      submit.disabled = count === 0;
      submit.querySelector("span").textContent = count ? t("保存 {count} 题", { count }) : t("保存所选");
    };
    this.contentEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach(box => box.onchange = updateCount);
    updateCount();
    const controls = this.contentEl.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, [data-back]");
    submit.onclick = async () => {
      const selected = Array.from(this.contentEl.querySelectorAll(".mn-suggestion-row")).flatMap((row, index) => {
        if (!row.querySelector<HTMLInputElement>('input[type="checkbox"]').checked) return [];
        const tags = row.querySelector<HTMLInputElement>('input[type="text"]').value.split(/[,，]/);
        return [{ question: actionable[index].question, tags }];
      });
      if (!selected.length) return;
      submit.disabled = true;
      controls.forEach(control => control.disabled = true);
      try {
        await this.save({ kind: "suggest", entries: selected, review });
        this.close();
        new Notice(t("已为 {count} 题更新知识点", { count: selected.length }));
      } catch (error) {
        new Notice(error.message);
        controls.forEach(control => control.disabled = false);
        updateCount();
      }
    };
  }
}
