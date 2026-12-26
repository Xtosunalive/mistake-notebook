import { App, Notice } from "obsidian";
import { topics } from "../domain/knowledge";
import type { QuestionInput } from "../domain/question-edit";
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
      `<label class="mn-library-field">${title}<textarea name="${name}" rows="${rows}">${escapeHtml(value)}</textarea></label>`;
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${q ? "编辑题目 #" + q.question_no : "新增题目"}</h2>`,
      body: `<p class="mn-topic-hint">${q ? "修改会同步到所有关联卷子的题库视图和随卷错题本。原卷和历史判分保留。" : "自动生成一份单题原卷，方便追溯和练习。"}</p>
        ${field("stem", "题干", q?.stem, 2)}
        ${field("options", "选择题选项，每行一个，其他题型留空", q?.options.join("\n"), 3)}
        ${field("answer", "标答", q?.answer)}
        ${field("explain", "解析", q?.explain, 2)}
        ${field("tags", "知识点，用 / 分层，多个用逗号分隔", topics(q?.tags ?? []).join("，"))}`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save" }),
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save]");
    const value = (name: string) => this.contentEl.querySelector<HTMLTextAreaElement>(`[name="${name}"]`).value;
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await this.save({ stem: value("stem"), answer: value("answer"), explain: value("explain"),
          options: value("options").split("\n"), tags: value("tags").split(/[,，]/).map(tag => tag.trim()).filter(Boolean) });
        this.close();
      } catch (error) {
        new Notice(error.message);
        submit.disabled = false;
      }
    };
  }
}
