import { App, Notice, setIcon, type EventRef } from "obsidian";
import type { MistakeNotebookStore } from "../adapters/store";
import { practiceRows } from "../domain/practice-package";
import type { PracticePackage } from "../types";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, emptyState, searchBox } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";
import { PRACTICE_LABELS as labels } from "./practice-labels";
import { PracticeDraft, nextPending, type MarkChoice, type MarkFilter, type QueueRow } from "./practice-queue";

const header = `<h2 class="mn-app-modal-title">${labels.title}</h2>`;
const filters = Object.keys(labels.filters) as MarkFilter[];
const shortcuts: Record<string, MarkChoice> = { "1": "wrong", "2": "right", "3": "skip" };

function rowLabel(row: QueueRow): string {
  const status = labels.filters[row.status];
  return row.problem ? `${status}：${row.problem}` : row.choice ? `${status}：${labels.choices[row.choice]}` : status;
}

function tileHtml(row: QueueRow, selected: boolean): string {
  const title = escapeHtml(`${row.heading} ${rowLabel(row)}`);
  const lock = row.status === "recorded" ? '<span data-lock aria-hidden="true"></span>' : "";
  return `<button type="button" class="mn-practice-tile" data-status="${row.status}" data-choice="${row.choice || ""}"
    data-qid="${escapeHtml(row.item.qid)}" aria-current="${selected}" title="${title}" aria-label="${title}">
    ${escapeHtml(row.heading)}${row.choice ? `<small>${labels.choices[row.choice]}</small>` : ""}${lock}</button>`;
}

function focusHtml(row: QueueRow, single: boolean): string {
  const stem = row.entry && !row.problem ? row.entry.question.stem : "该题暂不可回填";
  const source = row.entry && !row.problem ? `原卷 ${row.entry.paper.title} Q${row.item.order}` : "";
  const time = row.status === "recorded" ? formatTime(row.attempt.timestamp) : "";
  const canMark = row.status === "pending" || row.status === "marked";
  const move = (step: number, label: string) => actionButton({
    label, size: "sm", attrs: `data-move="${step}"${single ? " disabled" : ""}`,
  });
  const actions = canMark ? Object.entries(shortcuts).map(([key, choice]) => `<div><kbd class="mn-kbd">${key}</kbd>${actionButton({
    label: labels.choices[choice],
    variant: choice === "wrong" ? "danger" : "subtle",
    className: "mn-practice-mark",
    attrs: `data-mark="${choice}" aria-keyshortcuts="${key}" aria-pressed="${row.choice === choice}"`,
  })}</div>`).join("") : "";
  return `<article class="mn-practice-focus" tabindex="-1" aria-label="${escapeHtml(row.heading + " " + rowLabel(row))}">
    <div class="mn-practice-focus-head"><h3>${escapeHtml(row.heading)}</h3><span>${escapeHtml(rowLabel(row))}</span>
      <div>${move(-1, "上一题")}${move(1, "下一题")}</div></div>
    <p class="mn-practice-stem">${escapeHtml(stem)}</p>
    <div class="mn-practice-source"><span>${escapeHtml(source)}</span>${escapeHtml(time)}
      ${row.status === "marked" ? actionButton({ label: "清除标记", size: "sm", attrs: "data-clear-mark" }) : ""}
    </div></article>
    ${actions ? `<div class="mn-practice-actions">${actions}</div>
    <p class="mn-practice-guide">数字键标记后自动跳到下一道待回填题，左右方向键切题。未做不计分，可稍后补填。</p>` : ""}`;
}

export class PracticePicker extends AppModal {
  private folder: string;
  private packs: PracticePackage[] = [];
  private pack?: PracticePackage;
  private currentQid: string | null = null;
  private filter: MarkFilter = "all";
  private search = "";
  private drafts = new Map<string, PracticeDraft>();
  private confirmation?: ConfirmActionModal;
  private packageEventRefs: EventRef[] = [];

  constructor(app: App, private store: MistakeNotebookStore, private refresh: () => void) {
    super(app, { size: "lg", className: "mn-practice-marks" });
    this.folder = store.dataFolder;
    const packageFolder = store.paperFolder.replace(/\/+$/, "") + "/重练包/";
    const refreshIfPackageFile = (file: { path: string }) => {
      if (file.path.startsWith(packageFolder)) void this.refreshPackages();
    };
    this.packageEventRefs.push(app.vault.on("create", refreshIfPackageFile));
    this.packageEventRefs.push(app.vault.on("delete", refreshIfPackageFile));
    this.packageEventRefs.push(app.vault.on("rename", (file, oldPath) => {
      if (oldPath.startsWith(packageFolder) || file.path.startsWith(packageFolder)) void this.refreshPackages();
    }));
  }

  onClose(): void {
    this.packageEventRefs.forEach(ref => this.app.vault.offref(ref));
    this.packageEventRefs = [];
    super.onClose();
  }

  async onOpen(): Promise<void> {
    this.setFrame({ header, body: '<p role="status">正在读取重练包…</p>' });
    try {
      await this.refreshPackages();
    } catch (error) {
      this.setFrame({
        header,
        body: '<p role="alert">' + escapeHtml(error.message) + '</p>' + actionButton({ label: "重试", attrs: "data-retry" }),
      });
      this.contentEl.querySelector<HTMLButtonElement>("[data-retry]").onclick = () => void this.onOpen();
    }
  }

  private async refreshPackages(): Promise<void> {
    if (!this.contentEl.isConnected || this.folder !== this.store.dataFolder) return;
    const previousPackId = this.pack?.id;
    const next = await this.store.listPracticePackages();
    if (!this.contentEl.isConnected) return;
    this.packs = next;
    if (previousPackId && !next.some(pack => pack.id === previousPackId)) {
      this.drafts.delete(previousPackId);
      this.pack = undefined;
      this.currentQid = null;
      this.filter = "all";
      this.renderList();
      new Notice("回填卷文件已删除或移动，已从列表移除");
      return;
    }
    if (this.pack) {
      this.pack = next.find(pack => pack.id === this.pack?.id);
      if (this.pack) this.renderPack();
      else this.renderList();
      return;
    }
    this.renderList();
  }

  close(): void {
    if (this.confirmation?.contentEl.isConnected) return;
    const drafts = [...this.drafts.values()].filter(draft => draft.size);
    if (!drafts.length) return super.close();
    const total = drafts.reduce((sum, draft) => sum + draft.size, 0);
    this.confirmation = new ConfirmActionModal(this.app, "放弃未提交的标记？",
      `${drafts.length} 份重练包共 ${total} 题未提交。关闭后这些标记无法恢复，已回填的成绩不受影响。`,
      "放弃标记", () => {
        this.drafts.clear();
        super.close();
      }, true);
    this.confirmation.open();
  }

  private renderList(): void {
    this.contentEl.onclick = null;
    this.contentEl.onkeydown = null;
    this.pack = undefined;
    this.currentQid = null;
    this.filter = "all";
    if (!this.packs.length) {
      this.setFrame({
        header,
        body: emptyState("暂无可回填的重练包", "在题库的题目列表勾选题目，点「生成重练包」。旧版重练包需要重新生成。"),
      });
      return;
    }
    const placeholder = "搜索学生卷文件名或路径";
    this.setFrame({
      header,
      body: searchBox({ placeholder, ariaLabel: placeholder, value: this.search, attrs: "data-search" })
        + '<p role="status"></p><div data-packs class="mn-practice-packs"></div>',
    });
    setIcon(this.contentEl.querySelector<HTMLElement>("[data-icon=search]"), "search");
    const search = this.contentEl.querySelector<HTMLInputElement>("[data-search]");
    const list = this.contentEl.querySelector<HTMLElement>("[data-packs]");
    const summaries = this.packs.map(pack => {
      const draft = this.drafts.get(pack.id) ?? new PracticeDraft();
      const { counts } = draft.queue(practiceRows(this.store.snapshot, pack));
      const status = filters.filter(key => key !== "all" && (counts[key] || key === "pending" || key === "recorded"))
        .map(key => `${labels.filters[key]} ${counts[key]}`).join("，");
      const label = counts.pending || counts.marked ? labels.enter : counts.recorded ? labels.review : "查看详情";
      return { pack, draft, counts, status, label };
    });
    const draw = () => {
      this.search = search.value.trim();
      const query = this.search.toLowerCase();
      const matches = summaries.filter(({ pack }) => pack.studentPath.toLowerCase().includes(query));
      this.contentEl.querySelector('[role="status"]').textContent = matches.length ? `共 ${matches.length} 份，最新生成的在前` : "没有匹配的重练包，请清空搜索";
      list.innerHTML = matches.map(({ pack, counts, status, label }, index) =>
        `<article class="mn-practice-row${counts.marked ? " has-draft" : ""}">
          <div><strong>${escapeHtml(pack.studentPath)}</strong><span>${escapeHtml(formatTime(pack.generatedAt))}，共 ${counts.all} 题，${status}</span></div>
          ${actionButton({ label, attrs: `data-pack="${index}"` })}</article>`).join("");
      list.querySelectorAll<HTMLButtonElement>("[data-pack]").forEach(button => {
        button.onclick = () => {
          const { pack, draft } = matches[Number(button.dataset.pack)];
          this.pack = pack;
          this.drafts.set(pack.id, draft);
          this.renderPack();
        };
      });
    };
    search.oninput = draw;
    draw();
    search.focus();
  }

  private renderPack(): void {
    const pack = this.pack;
    if (!pack) return;
    if (this.folder !== this.store.dataFolder) {
      new Notice("题库已切换，请重新打开");
      this.close();
      return;
    }
    const draft = this.drafts.get(pack.id);
    const { rows, counts, recorded, batch } = draft.queue(practiceRows(this.store.snapshot, pack));
    const visible = rows.filter(row => this.filter === "all" || row.status === this.filter);
    const current = visible.find(row => row.item.qid === this.currentQid)
      ?? visible.find(row => row.status === "pending") ?? visible.find(row => row.status === "marked") ?? visible[0];
    this.currentQid = current?.item.qid ?? null;
    const buttons = filters.map(key => actionButton({
      label: `${labels.filters[key]} ${counts[key]}`, size: "sm",
      attrs: `data-filter="${key}" aria-pressed="${this.filter === key}"`, className: "mn-practice-filter",
    })).join("");
    const queue = visible.map(row => tileHtml(row, row === current)).join("");
    const focus = current ? focusHtml(current, visible.length === 1)
      : emptyState("没有符合当前筛选的题目", "", actionButton({ label: "清除筛选", attrs: 'data-filter="all"' }));
    const editable = counts.pending + counts.marked > 0;
    const summary = editable
      ? `${labels.filters.marked}：${labels.choices.right} ${counts.right}，${labels.choices.wrong} ${counts.wrong}，${labels.choices.skip} ${counts.skip}`
      : counts.recorded ? `${labels.filters.recorded}：${labels.choices.right} ${recorded.right}，${labels.choices.wrong} ${recorded.wrong}`
        : `${labels.filters.invalid} ${counts.invalid} 题`;
    const submit = editable ? actionButton({
      label: `${labels.submit} ${batch.length} 题`, variant: "primary", attrs: batch.length ? "data-save-marks" : "data-save-marks disabled",
    }) : "";
    const expanded = this.contentEl.querySelector<HTMLDetailsElement>(".mn-practice-meta")?.open;
    const previousGrid = this.contentEl.querySelector<HTMLElement>(".mn-practice-queue");
    const scroll = previousGrid?.scrollTop ?? 0;
    const bodyScroll = previousGrid?.closest(".mn-app-modal-body")?.scrollTop ?? 0;
    this.setFrame({
      header: `<div class="mn-app-modal-title-row">${header}
        ${editable ? actionButton({ label: "撤销上一步", size: "sm", attrs: draft.canUndo ? "data-undo" : "data-undo disabled" }) : ""}</div>`,
      body: `<details class="mn-practice-meta"${expanded ? " open" : ""}><summary>${escapeHtml(pack.studentPath.split("/").pop())}</summary>
        <div>学生卷：${escapeHtml(pack.studentPath)}</div><div>答案解析：${escapeHtml(pack.answerPath)}</div>
        <div>按生成时的题号核对。已提交的成绩不能修改。</div></details>
        <div class="mn-practice-filters">${buttons}</div>
        ${queue ? `<div class="mn-practice-queue" role="group" aria-label="题号">${queue}</div>` : ""}${focus}`,
      footer: actionButton({ label: labels.back, attrs: "data-back" })
        + `<div class="mn-practice-summary" role="status">${summary}</div>` + submit,
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-lock]").forEach(icon => setIcon(icon, "lock"));
    const grid = this.contentEl.querySelector<HTMLElement>(".mn-practice-queue");
    if (grid) {
      grid.scrollTop = scroll;
      const tile = grid.querySelector<HTMLElement>('[aria-current="true"]');
      const bounds = grid.getBoundingClientRect();
      const rect = tile.getBoundingClientRect();
      if (rect.top < bounds.top) grid.scrollTop -= bounds.top - rect.top;
      else if (rect.bottom > bounds.bottom) grid.scrollTop += rect.bottom - bounds.bottom;
      grid.closest(".mn-app-modal-body").scrollTop = bodyScroll;
    }
    this.contentEl.querySelector<HTMLElement>(".mn-practice-focus, .mn-empty button")?.focus({ preventScroll: true });
    this.contentEl.onclick = event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled || this.confirmation?.contentEl.isConnected) return;
      const data = button.dataset;
      if (button.hasAttribute("data-back")) return this.renderList();
      if (button.hasAttribute("data-save-marks")) return this.submit(pack, draft);
      if (data.filter) this.filter = data.filter as MarkFilter;
      else if (data.qid) this.currentQid = data.qid;
      else if (data.move) return this.move(visible, Number(data.move));
      else if (data.mark) return this.mark(rows, current, data.mark as MarkChoice);
      else if (button.hasAttribute("data-clear-mark")) return this.mark(rows, current);
      else if (button.hasAttribute("data-undo")) {
        this.currentQid = draft.undo() ?? this.currentQid;
        this.filter = "all";
      } else return;
      this.renderPack();
    };
    this.contentEl.onkeydown = event => {
      if (!this.pack || !current || event.defaultPrevented || event.isComposing || event.repeat
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || this.confirmation?.contentEl.isConnected) return;
      if ((event.target as Element).closest("input,textarea,select,[contenteditable]")) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        this.move(visible, event.key === "ArrowLeft" ? -1 : 1);
      } else if (shortcuts[event.key] && (current.status === "pending" || current.status === "marked")) {
        event.preventDefault();
        this.mark(rows, current, shortcuts[event.key]);
      }
    };
  }

  private move(visible: QueueRow[], step: number): void {
    if (visible.length < 2) return;
    const index = visible.findIndex(row => row.item.qid === this.currentQid);
    this.currentQid = visible[(index + step + visible.length) % visible.length].item.qid;
    this.renderPack();
  }

  private mark(rows: QueueRow[], current: QueueRow, choice?: MarkChoice): void {
    if (!current || current.status === "recorded" || current.status === "invalid") return;
    const draft = this.drafts.get(this.pack.id);
    draft.change(current.item.qid, choice);
    const next = choice && nextPending(rows, current.item.qid);
    this.currentQid = (next || current).item.qid;
    if (this.filter !== "all" && this.filter !== (choice && !next ? "marked" : "pending")) this.filter = "all";
    this.renderPack();
    if (choice && !next) {
      const save = this.contentEl.querySelector<HTMLButtonElement>("[data-save-marks]");
      new Notice(save?.disabled ? "未做可稍后补填，本次没有可提交的成绩。" : "已全部标记，可以核对并提交。");
    }
  }

  private submit(pack: PracticePackage, draft: PracticeDraft): void {
    const { counts, batch } = draft.queue(practiceRows(this.store.snapshot, pack));
    if (!batch.length) return this.renderPack();
    const { choices, filters } = labels;
    this.confirmation = new ConfirmActionModal(this.app, `${labels.confirm} ${batch.length} 题？`,
      `${pack.studentPath}：${choices.right} ${counts.right} 题，${choices.wrong} ${counts.wrong} 题。`
      + `${choices.skip} ${counts.skip} 题，${filters.pending} ${counts.pending} 题，可稍后补填。`
      + `${filters.recorded} ${counts.recorded} 题，${filters.invalid} ${counts.invalid} 题。`
      + "将按当前时间记录作答并更新复习计划，提交后不可撤销。",
      labels.confirm, async () => {
        await this.store.submitPracticeMarks(pack, batch, this.folder);
        this.drafts.delete(pack.id);
        this.renderList();
        new Notice(`${filters.recorded} ${batch.length} 题。`);
        this.refresh();
      });
    this.confirmation.open();
  }
}
