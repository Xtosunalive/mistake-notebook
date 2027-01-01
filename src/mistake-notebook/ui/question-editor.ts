import { App, Notice } from "obsidian";
import { topics } from "../domain/knowledge";
import type { QuestionInput } from "../domain/question-edit";
import { t } from "../i18n";
import type { Question } from "../types";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";

export class QuestionEditor extends AppModal {
  constructor(app: App, private save: (input: QuestionInput) => Promise<void>, private question?: Question) {
    super(app, { size: "md", className: "mn-question-editor" });
  }

  onOpen(): void {
    const q = this.question;
    const field = (name: string, title: string, value = "", rows = 1) =>
      `<label class="mn-library-field">${escapeHtml(title)}<textarea name="${name}" rows="${rows}">${escapeHtml(value)}</textarea></label>`;
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(q ? t("编辑题目 #{no}", { no: q.question_no }) : t("新增题目"))}</h2>`,
      body: `<p class="mn-topic-hint">${escapeHtml(q ? t("修改会同步到所有关联卷子的错题本。原卷和历史成绩保留。") : t("保存时会创建一份单题卷。"))}</p>
        ${field("stem", t("题干"), q?.stem, 2)}
        ${field("options", t("选项（每行一个，非选择题留空）"), q?.options.join("\n"), 3)}
        <label class="mn-confirm-option"><input type="checkbox" name="subjective"${q?.type === "subjective" ? " checked" : ""}><span>${escapeHtml(t("作为主观自评题（查看参考答案后自判对错）"))}</span><span class="mn-topic-hint" data-subjective-hint></span></label>
        ${field("answer", t("标准答案"), q?.answer, q?.type === "subjective" ? 2 : 1)}
        ${field("explain", t("解析"), q?.explain, 2)}
        ${field("tags", t("知识点，用 / 分层，多个用逗号分隔"), topics(q?.tags ?? []).join("，"))}`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save]");
    const value = (name: string) => this.contentEl.querySelector<HTMLTextAreaElement>(`[name="${name}"]`).value;
    const optionsField = this.contentEl.querySelector<HTMLTextAreaElement>('[name="options"]');
    const subjectiveBox = this.contentEl.querySelector<HTMLInputElement>('[name="subjective"]');
    const hint = this.contentEl.querySelector<HTMLElement>("[data-subjective-hint]");
    const syncSubjective = () => {
      const hasOptions = optionsField.value.split("\n").some(line => line.trim());
      subjectiveBox.disabled = hasOptions;
      if (hasOptions) subjectiveBox.checked = false;
      hint.textContent = hasOptions ? t("有选项时自动按选择题判分，主观开关不可用") : "";
    };
    optionsField.addEventListener("input", syncSubjective);
    syncSubjective();
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        const subjective = Boolean(subjectiveBox?.checked);
        await this.save({
          stem: value("stem"),
          answer: value("answer"),
          explain: value("explain"),
          options: value("options").split("\n"),
          tags: value("tags").split(/[,，]/).map(tag => tag.trim()).filter(Boolean),
          type: subjective ? "subjective" : this.question?.type === "subjective" ? "fill_blank" : undefined,
        });
        this.close();
      } catch (error) {
        new Notice(error.message);
        submit.disabled = false;
      }
    };
  }
}
