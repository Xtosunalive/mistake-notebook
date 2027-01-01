import { App, Notice } from "obsidian";
import { watchPracticeFiles } from "../adapters/practice-source";
import type { MistakeNotebookStore } from "../adapters/store";
import { practiceRows, type PaperMark } from "../domain/practice-package";
import type { PracticePackage } from "../types";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, emptyState } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";

export class PracticePicker extends AppModal {
  private folder: string;
  private stopWatching?: () => void;
  private request = 0;
  private current?: PracticePackage;
  private packs: PracticePackage[] = [];
  private updateStatus?: (message: string) => void;
  private onFocus = () => void this.recheck();

  constructor(app: App, private store: MistakeNotebookStore, private refresh: () => void) {
    super(app, { size: "lg", className: "mn-practice-marks" });
    this.folder = store.dataFolder;
  }

  onOpen(): void {
    this.stopWatching = watchPracticeFiles(this.app, this.store.paperFolder,
      this.store.path("practice_packages.json"), this.onFocus, () => this.packs);
    this.contentEl.ownerDocument.defaultView.addEventListener("focus", this.onFocus);
    void this.recheck();
  }

  onClose(): void {
    this.request++;
    this.stopWatching?.();
    this.contentEl.ownerDocument.defaultView.removeEventListener("focus", this.onFocus);
    this.current = undefined;
    this.updateStatus = undefined;
    super.onClose();
  }

  private async recheck(): Promise<void> {
    const request = ++this.request;
    const header = '<h2 class="mn-app-modal-title">纸面回填</h2>';
    const previous = this.contentEl.querySelector<HTMLInputElement>("[data-search]");
    if (this.current) this.updateStatus?.("正在核对重练卷…");
    else if (!previous) this.setFrame({ header, body: '<p role="status">正在读取重练卷…</p>' });
    try {
      if (this.folder !== this.store.dataFolder) throw new Error("题库已切换，请重新打开");
      const inspections = await this.store.inspectPracticePackages();
      if (request !== this.request || !this.contentEl.isConnected) return;
      this.packs = inspections.map(item => item.pack);
      if (this.folder !== this.store.dataFolder) throw new Error("题库已切换，请重新打开");
      if (this.current) {
        const found = inspections.find(item => item.pack.id === this.current.id);
        if (!found || found.pack.generatedAt !== this.current.generatedAt
          || JSON.stringify(found.pack.items) !== JSON.stringify(this.current.items)) {
          throw new Error("重练卷登记已变化，请返回列表核对");
        }
        if (found.status !== "available") throw new Error(found.reason);
        this.current = found.pack;
        if (this.updateStatus) this.updateStatus("");
        else this.openPack(found.pack);
        return;
      }
      const packs = inspections.filter(item => item.status === "available").map(item => item.pack);
      const unavailable = inspections.length - packs.length;
      const warning = unavailable ? `有 ${unavailable} 份重练卷暂不可用，请在对账中核对。` : "";
      if (!packs.length) {
        this.setFrame({ header, body: emptyState("暂无可回填的重练卷", warning || "在题库的题目列表勾选题目，点「生成重练卷」。") });
        return;
      }
      const recorded = new Map<string, Set<string>>();
      for (const attempt of this.store.snapshot.attempts) {
        if (!attempt.practice_id) continue;
        const qids = recorded.get(attempt.practice_id) ?? new Set<string>();
        qids.add(attempt.qid);
        recorded.set(attempt.practice_id, qids);
      }
      this.setFrame({ header, body: `${warning}<label class="mn-library-field">搜索重练卷文件名或路径<input type="search" data-search></label>
        <p role="status"></p><div data-packs></div>` });
      const search = this.contentEl.querySelector<HTMLInputElement>("[data-search]");
      search.value = previous?.value ?? "";
      const list = this.contentEl.querySelector<HTMLElement>("[data-packs]");
      const draw = () => {
        const matches = packs.filter(pack => pack.studentPath.toLowerCase().includes(search.value.trim().toLowerCase()));
        this.contentEl.querySelector('[role="status"]').textContent = matches.length ? `共 ${matches.length} 份，最新生成的在前` : "没有匹配的重练卷，请清空搜索";
        list.innerHTML = matches.map((pack, index) => {
          const remaining = pack.items.filter(item => !recorded.get(pack.id)?.has(item.qid)).length;
          return `<div class="mn-suggestion-row"><strong>${escapeHtml(pack.studentPath)}</strong>
            <span>${escapeHtml(formatTime(pack.generatedAt))}，共 ${pack.items.length} 题，${remaining ? `待回填 ${remaining} 题` : "已完成"}</span>
            ${actionButton({ label: remaining ? "回填成绩" : "查看成绩", attrs: `data-pack="${index}"` })}</div>`;
        }).join("");
        list.querySelectorAll<HTMLButtonElement>("[data-pack]").forEach(button => {
          button.onclick = () => {
            this.current = matches[Number(button.dataset.pack)];
            void this.recheck();
          };
        });
      };
      search.oninput = draw;
      draw();
      search.focus();
    } catch (error) {
      if (request !== this.request || !this.contentEl.isConnected) return;
      if (this.updateStatus) return this.updateStatus(error.message);
      this.current = undefined;
      this.setFrame({ header, body: `<p role="alert">${escapeHtml(error.message)}</p>${actionButton({ label: "重试", attrs: "data-retry" })}` });
      this.contentEl.querySelector<HTMLButtonElement>("[data-retry]").onclick = () => void this.recheck();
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
      body: `<div class="mn-library-field">重练卷：<span data-student></span><br>重练解析卷：<span data-key></span></div>
        <p role="status" data-check></p>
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
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => {
      this.current = undefined;
      this.updateStatus = undefined;
      void this.recheck();
    };
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save-marks]");
    const marks = new Map<number, PaperMark>();
    let blocked = false;
    this.updateStatus = message => {
      blocked = Boolean(message);
      this.contentEl.querySelector("[data-student]").textContent = this.current.studentPath;
      this.contentEl.querySelector("[data-key]").textContent = this.current.answerPath;
      this.contentEl.querySelector("[data-check]").textContent = message;
      if (submit) submit.disabled = blocked || !marks.size;
    };
    this.updateStatus("");
    if (!pending) return;
    this.contentEl.querySelectorAll<HTMLInputElement>('input[type="radio"]').forEach(input => {
      input.onchange = () => {
        const index = Number(input.name.slice(5));
        if (input.value === "skip") marks.delete(index);
        else marks.set(index, { qid: rows[index].item.qid, correct: input.value === "right" });
        submit.disabled = blocked || !marks.size;
        submit.querySelector("span").textContent = `提交回填（${marks.size} 题）`;
      };
    });
    submit.onclick = () => {
      const selected = this.current;
      const batch = [...marks.values()];
      const right = batch.filter(mark => mark.correct).length;
      new ConfirmActionModal(this.app, `确认回填 ${batch.length} 题？`,
        `${selected.studentPath}：对 ${right} 题，错 ${batch.length - right} 题，未做 ${pending - batch.length} 题。将按当前时间记录作答并更新复习计划，提交后不可撤销。`,
        "确认回填", async () => {
          if (blocked || !this.current) throw new Error("重练卷状态已变化，请重新核对");
          await this.store.submitPracticeMarks(selected, batch, this.folder);
          this.close();
          new Notice(`已回填 ${batch.length} 题，未做的题可稍后补填。`);
          this.refresh();
        }).open();
    };
  }
}
