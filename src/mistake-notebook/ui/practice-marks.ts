import { App, Notice } from "obsidian";
import type { MistakeNotebookStore } from "../adapters/store";
import { practiceRows, type PaperMark } from "../domain/practice-package";
import type { PracticePackage } from "../types";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, emptyState } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";

export class PracticePicker extends AppModal {
  private folder: string;

  constructor(app: App, private store: MistakeNotebookStore, private refresh: () => void) {
    super(app, { size: "lg", className: "mn-practice-marks" });
    this.folder = store.dataFolder;
  }

  async onOpen(): Promise<void> {
    const header = `<h2 class="mn-app-modal-title">纸面回填</h2>`;
    this.setFrame({ header, body: `<p role="status">正在读取重练包…</p>` });
    try {
      const packs = await this.store.listPracticePackages();
      if (!this.contentEl.isConnected) return;
      if (this.folder !== this.store.dataFolder) throw new Error("题库已切换，请重新打开");
      if (!packs.length) {
        this.setFrame({ header, body: emptyState("暂无可回填的重练包", "在题库的题目列表勾选题目，点「生成重练包」。旧版重练包需要重新生成。") });
        return;
      }
      const counts = new Map<string, number>();
      for (const attempt of this.store.snapshot.attempts) {
        if (attempt.practice_id) counts.set(attempt.practice_id, (counts.get(attempt.practice_id) || 0) + 1);
      }
      this.setFrame({ header, body: `<label class="mn-library-field">搜索学生卷文件名或路径<input type="search" data-search></label>
        <p role="status"></p><div data-packs></div>` });
      const search = this.contentEl.querySelector<HTMLInputElement>("[data-search]");
      const list = this.contentEl.querySelector<HTMLElement>("[data-packs]");
      const draw = () => {
        const matches = packs.filter(pack => pack.studentPath.toLowerCase().includes(search.value.trim().toLowerCase()));
        this.contentEl.querySelector('[role="status"]').textContent = matches.length ? `共 ${matches.length} 份，最新生成的在前` : "没有匹配的重练包，请清空搜索";
        list.innerHTML = matches.map((pack, index) => {
          const remaining = pack.items.length - (counts.get(pack.id) ?? 0);
          return `<div class="mn-suggestion-row"><strong>${escapeHtml(pack.studentPath)}</strong>
            <span>${escapeHtml(formatTime(pack.generatedAt))}，共 ${pack.items.length} 题，${remaining ? `待回填 ${remaining} 题` : "已完成"}</span>
            ${actionButton({ label: remaining ? "回填成绩" : "查看成绩", attrs: `data-pack="${index}"` })}</div>`;
        }).join("");
        list.querySelectorAll<HTMLButtonElement>("[data-pack]").forEach(button => {
          button.onclick = () => this.openPack(matches[Number(button.dataset.pack)]);
        });
      };
      search.oninput = draw;
      draw();
      search.focus();
    } catch (error) {
      this.setFrame({ header, body: `<p role="alert">${escapeHtml(error.message)}</p>${actionButton({ label: "重试", attrs: "data-retry" })}` });
      this.contentEl.querySelector<HTMLButtonElement>("[data-retry]").onclick = () => void this.onOpen();
    }
  }

  private openPack(pack: PracticePackage): void {
    if (this.folder !== this.store.dataFolder) {
      new Notice("题库已切换，请重新打开");
      this.close();
      return;
    }
    const rows = practiceRows(this.store.snapshot, pack);
    const pending = rows.filter(row => !row.attempt && !row.problem).length;
    const markFields = (index: number) => [["skip", "未做"], ["right", "对"], ["wrong", "错"]].map(([value, label]) =>
      `<label><input type="radio" name="mark-${index}" value="${value}" ${value === "skip" ? "checked" : ""}>${label}</label>`).join("");
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">纸面回填</h2>`,
      body: `<div class="mn-library-field">学生卷：${escapeHtml(pack.studentPath)}<br>答案卷：${escapeHtml(pack.answerPath)}</div>
        <p>按生成时的题号核对。未做不计分，可稍后补填。已提交的成绩不能修改。</p>
        ${rows.map(({ entry, heading, item, attempt, problem }, index) => {
          const label = `${heading}　${entry ? escapeHtml(entry.paper.title) : "原卷已失效"} Q${item.order}`;
          const result = attempt ? `已回填：${attempt.is_correct ? "对" : "错"}` : problem;
          return `<section class="mn-suggestion-row"><strong>${label}</strong>
            ${entry && !problem ? `<span>${escapeHtml(entry.question.stem)}</span>` : ""}
            ${result || `<div class="mn-library-coverage" role="radiogroup" aria-label="${label}">${markFields(index)}</div>`}</section>`;
        }).join("")}`,
      footer: `${actionButton({ label: "返回列表", attrs: "data-back" })}${pending ? actionButton({ label: "提交回填", variant: "primary", attrs: "data-save-marks disabled" }) : ""}`,
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => void this.onOpen();
    if (!pending) return;
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save-marks]");
    const marks = new Map<number, PaperMark>();
    this.contentEl.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach(input => {
      input.onchange = () => {
        const index = Number(input.name.slice(5));
        if (input.value === "skip") marks.delete(index);
        else marks.set(index, { qid: rows[index].item.qid, correct: input.value === "right" });
        submit.disabled = !marks.size;
        submit.querySelector("span").textContent = `提交回填（${marks.size} 题）`;
      };
    });
    submit.onclick = () => {
      const batch = [...marks.values()];
      const right = batch.filter(mark => mark.correct).length;
      new ConfirmActionModal(this.app, `确认回填 ${batch.length} 题？`,
        `${pack.studentPath}：对 ${right} 题，错 ${batch.length - right} 题，未做 ${pending - batch.length} 题。将按当前时间记录作答并更新复习计划，提交后不可撤销。`,
        "确认回填", async () => {
          await this.store.submitPracticeMarks(pack, batch, this.folder);
          this.close();
          new Notice(`已回填 ${batch.length} 题，未做的题可稍后补填。`);
          this.refresh();
        }).open();
    };
  }
}
