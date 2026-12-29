import { App, Notice } from "obsidian";
import type { MistakeNotebookStore } from "../adapters/store";
import { practiceRows, type PaperMark } from "../domain/practice-package";
import type { PracticePackage } from "../types";
import { escapeHtml, formatTime } from "../utils";
import { actionButton, emptyState } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";

type MarkChoice = "right" | "wrong" | "skip";
type MarkFilter = "all" | "pending" | "marked" | "recorded" | "invalid";
type PracticeRow = ReturnType<typeof practiceRows>[number];

interface PracticeStats {
  total: number;
  pending: number;
  marked: number;
  recorded: number;
  invalid: number;
  right: number;
  wrong: number;
  skip: number;
}

interface DraftHistoryEntry {
  qid: string;
  previous?: MarkChoice;
}

const FILTERS: Array<{ key: MarkFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "pending", label: "待回填" },
  { key: "marked", label: "已标" },
  { key: "recorded", label: "已回填" },
  { key: "invalid", label: "失效" },
];

export class PracticePicker extends AppModal {
  private folder: string;
  private packs: PracticePackage[] = [];
  private packId: string | null = null;
  private currentQid: string | null = null;
  private filter: MarkFilter = "all";
  private search = "";
  private drafts = new Map<string, Map<string, MarkChoice>>();
  private histories = new Map<string, DraftHistoryEntry[]>();
  private keydownBound = false;

  constructor(app: App, private store: MistakeNotebookStore, private refresh: () => void) {
    super(app, { size: "lg", className: "mn-practice-marks" });
    this.folder = store.dataFolder;
  }

  async onOpen(): Promise<void> {
    if (!this.keydownBound) {
      this.contentEl.addEventListener("keydown", event => this.handleKeydown(event));
      this.keydownBound = true;
    }
    const header = '<h2 class="mn-app-modal-title">纸面回填</h2>';
    this.setFrame({ header, body: '<p role="status">正在读取重练包…</p>' });
    try {
      this.packs = await this.store.listPracticePackages();
      if (!this.contentEl.isConnected) return;
      if (this.folder !== this.store.dataFolder) throw new Error("题库已切换，请重新打开");
      this.renderList();
    } catch (error) {
      this.setFrame({
        header,
        body: '<p role="alert">' + escapeHtml(error.message) + '</p>' + actionButton({ label: "重试", attrs: "data-retry" }),
      });
      this.contentEl.querySelector<HTMLButtonElement>("[data-retry]").onclick = () => void this.onOpen();
    }
  }

  private rows(pack = this.currentPack()): PracticeRow[] {
    return pack ? practiceRows(this.store.snapshot, pack) : [];
  }

  private currentPack(): PracticePackage | undefined {
    return this.packs.find(pack => pack.id === this.packId);
  }

  private draft(packId: string): Map<string, MarkChoice> {
    let draft = this.drafts.get(packId);
    if (!draft) {
      draft = new Map<string, MarkChoice>();
      this.drafts.set(packId, draft);
    }
    return draft;
  }

  private history(packId: string): DraftHistoryEntry[] {
    let entries = this.histories.get(packId);
    if (!entries) {
      entries = [];
      this.histories.set(packId, entries);
    }
    return entries;
  }

  private status(row: PracticeRow, packId: string): { key: Exclude<MarkFilter, "all">; label: string } {
    if (row.problem) return { key: "invalid", label: row.problem };
    if (row.attempt) return { key: "recorded", label: row.attempt.is_correct ? "已回填：对" : "已回填：错" };
    const choice = this.draft(packId).get(row.item.qid);
    if (choice === "right") return { key: "marked", label: "已标：对" };
    if (choice === "wrong") return { key: "marked", label: "已标：错" };
    if (choice === "skip") return { key: "marked", label: "已标：未做" };
    return { key: "pending", label: "待回填" };
  }

  private stats(rows: PracticeRow[], packId: string): PracticeStats {
    const stats: PracticeStats = { total: rows.length, pending: 0, marked: 0, recorded: 0, invalid: 0, right: 0, wrong: 0, skip: 0 };
    for (const row of rows) {
      const choice = this.draft(packId).get(row.item.qid);
      if (row.problem) stats.invalid += 1;
      else if (row.attempt) stats.recorded += 1;
      else if (choice === "right") { stats.marked += 1; stats.right += 1; }
      else if (choice === "wrong") { stats.marked += 1; stats.wrong += 1; }
      else if (choice === "skip") { stats.marked += 1; stats.skip += 1; }
      else stats.pending += 1;
    }
    return stats;
  }

  private renderList(): void {
    if (!this.packs.length) {
      this.setFrame({
        header: '<h2 class="mn-app-modal-title">纸面回填</h2>',
        body: emptyState("暂无可回填的重练包", "在题库的题目列表勾选题目，点「生成重练包」。旧版重练包需要重新生成。"),
      });
      return;
    }
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">纸面回填</h2>',
      body: '<label class="mn-library-field">搜索学生卷文件名或路径<input type="search" data-search value="' + escapeHtml(this.search) + '"></label><p role="status"></p><div data-packs class="mn-practice-packs"></div>',
    });
    const search = this.contentEl.querySelector<HTMLInputElement>("[data-search]");
    const list = this.contentEl.querySelector<HTMLElement>("[data-packs]");
    const draw = () => {
      this.search = search.value.trim();
      const query = this.search.toLowerCase();
      const matches = this.packs.filter(pack => pack.studentPath.toLowerCase().includes(query));
      this.contentEl.querySelector('[role="status"]').textContent = matches.length ? "共 " + matches.length + " 份，最新生成的在前" : "没有匹配的重练包，请清空搜索";
      list.innerHTML = matches.map((pack, index) => {
        const rows = this.rows(pack);
        const counts = this.stats(rows, pack.id);
        const hasDraft = this.draft(pack.id).size > 0;
        const status = [
          "待回填 " + counts.pending,
          counts.marked ? "已标 " + counts.marked + "（未提交）" : "",
          "已回填 " + counts.recorded,
          counts.invalid ? "失效 " + counts.invalid : "",
        ].filter(Boolean).join("，");
        const label = counts.pending || counts.marked ? "回填成绩" : counts.recorded ? "查看成绩" : "回填成绩";
        return '<article class="mn-practice-row' + (hasDraft ? " has-draft" : "") + '">'
          + '<div><strong>' + escapeHtml(pack.studentPath) + '</strong><span>' + escapeHtml(formatTime(pack.generatedAt)) + '，共 ' + counts.total + ' 题，' + escapeHtml(status) + '</span></div>'
          + actionButton({ label, attrs: 'data-pack="' + index + '"' })
          + '</article>';
      }).join("");
      list.querySelectorAll<HTMLButtonElement>("[data-pack]").forEach(button => {
        button.onclick = () => this.openPack(matches[Number(button.dataset.pack)]);
      });
    };
    search.oninput = draw;
    draw();
    search.focus();
  }

  private renderPack(): void {
    const pack = this.currentPack();
    if (!pack) {
      this.renderList();
      return;
    }
    if (this.folder !== this.store.dataFolder) {
      new Notice("题库已切换，请重新打开");
      this.close();
      return;
    }
    const rows = this.rows(pack);
    const counts = this.stats(rows, pack.id);
    const visible = rows.filter(row => {
      const status = this.status(row, pack.id).key;
      return this.filter === "all" || status === this.filter;
    });
    if (this.currentQid && !visible.some(row => row.item.qid === this.currentQid)) {
      this.currentQid = visible[0]?.item.qid || null;
    }
    const current = rows.find(row => row.item.qid === this.currentQid);
    const currentStatus = current ? this.status(current, pack.id) : null;
    const canMark = Boolean(current && !current.attempt && !current.problem);
    const filters = FILTERS.map(item => {
      const count = item.key === "all" ? counts.total
        : item.key === "pending" ? counts.pending
        : item.key === "marked" ? counts.marked
        : item.key === "recorded" ? counts.recorded : counts.invalid;
      return actionButton({
        label: item.label + " " + count,
        size: "sm",
        attrs: 'data-filter="' + item.key + '" aria-pressed="' + (this.filter === item.key) + '"',
        className: "mn-practice-filter",
      });
    }).join("");
    const queue = visible.map(item => {
      const status = this.status(item, pack.id);
      const choice = this.draft(pack.id).get(item.item.qid);
      const symbol = status.key === "recorded" && item.attempt ? (item.attempt.is_correct ? "对" : "错")
        : choice === "right" ? "对"
        : choice === "wrong" ? "错"
        : choice === "skip" ? "未做" : "";
      return '<button type="button" class="mn-practice-tile' + (status.key === "invalid" ? " is-invalid" : "")
        + '" data-qid="' + escapeHtml(item.item.qid) + '" aria-current="' + (item.item.qid === this.currentQid)
        + '" title="' + escapeHtml(item.heading + " " + status.label) + '"><span>' + escapeHtml(item.heading)
        + '</span><small>' + escapeHtml(symbol || "　") + '</small></button>';
    }).join("");
    const focus = current && currentStatus ? this.focusHtml(pack.id, current, currentStatus, canMark) : emptyState(
      this.filter === "all" ? "没有可查看的题目" : "没有符合当前筛选的题目",
      "请换一个筛选条件",
    );
    const canUndo = this.history(pack.id).length > 0;
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">纸面回填</h2>',
      body: '<div class="mn-practice-meta"><strong>' + escapeHtml(pack.studentPath)
        + '</strong><span>答案卷：' + escapeHtml(pack.answerPath) + '</span></div>'
        + '<p class="mn-practice-policy">按生成时的题号核对。未做不计分，可稍后补填。已提交的成绩不能修改。</p>'
        + '<div class="mn-practice-toolbar"><div class="mn-practice-filters">' + filters + '</div>'
        + (canUndo ? actionButton({ label: "撤销上一步", size: "sm", attrs: "data-undo", className: "mn-practice-clear" }) : "")
        + '</div><div class="mn-practice-queue" aria-label="题号队列">'
        + (queue || '<p>没有符合当前筛选的题目</p>') + '</div>' + focus,
      footer: '<div class="mn-practice-summary"><span>对 <strong>' + counts.right + '</strong></span>'
        + '<span>错 <strong>' + counts.wrong + '</strong></span><span>未做 <strong>' + counts.skip + '</strong></span>'
        + '<span>失效 <strong>' + counts.invalid + '</strong></span></div>'
        + actionButton({ label: "返回列表", attrs: "data-back" })
        + (counts.right + counts.wrong ? actionButton({
          label: "提交回填 " + (counts.right + counts.wrong) + " 题",
          variant: "primary",
          attrs: "data-save-marks",
        }) : ""),
    });
    this.bindPackEvents(pack, rows, current);
    this.contentEl.querySelector<HTMLElement>(".mn-practice-focus")?.focus({ preventScroll: true });
  }

  private openPack(pack: PracticePackage): void {
    if (this.folder !== this.store.dataFolder) {
      new Notice("题库已切换，请重新打开");
      this.close();
      return;
    }
    const rows = this.rows(pack);
    this.packId = pack.id;
    this.filter = "all";
    const firstPending = rows.find(row => !row.attempt && !row.problem && !this.draft(pack.id).has(row.item.qid));
    this.currentQid = (firstPending ?? rows[0])?.item.qid || null;
    this.renderPack();
  }

  private bindPackEvents(pack: PracticePackage, rows: PracticeRow[], current: PracticeRow | undefined): void {
    this.contentEl.querySelector<HTMLButtonElement>("[data-back]").onclick = () => this.renderList();
    this.contentEl.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach(button => {
      button.onclick = () => {
        this.filter = button.dataset.filter as MarkFilter;
        this.renderPack();
      };
    });
    this.contentEl.querySelectorAll<HTMLButtonElement>("[data-qid]").forEach(button => {
      button.onclick = () => {
        this.currentQid = button.dataset.qid || null;
        this.renderPack();
      };
    });
    this.contentEl.querySelectorAll<HTMLButtonElement>("[data-move]").forEach(button => {
      button.onclick = () => this.move(Number(button.dataset.move));
    });
    this.contentEl.querySelectorAll<HTMLButtonElement>("[data-mark]").forEach(button => {
      button.onclick = () => this.mark(button.dataset.mark as MarkChoice);
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-clear-mark]")?.addEventListener("click", () => {
      if (!current || !this.draft(pack.id).has(current.item.qid)) return;
      const previous = this.draft(pack.id).get(current.item.qid);
      this.draft(pack.id).delete(current.item.qid);
      this.history(pack.id).push({ qid: current.item.qid, previous });
      this.renderPack();
    });
    this.contentEl.querySelector<HTMLButtonElement>("[data-undo]")?.addEventListener("click", () => {
      const entry = this.history(pack.id).pop();
      if (!entry) return;
      if (entry.previous) this.draft(pack.id).set(entry.qid, entry.previous);
      else this.draft(pack.id).delete(entry.qid);
      this.currentQid = entry.qid;
      this.renderPack();
    });
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save-marks]");
    if (submit) submit.onclick = () => this.submit(pack, rows);
  }

  private focusHtml(packId: string, row: PracticeRow, status: { key: Exclude<MarkFilter, "all">; label: string }, canMark: boolean): string {
    const stem = row.entry && !row.problem ? row.entry.question.stem : "该题暂不可回填";
    const source = row.entry && !row.problem ? "原卷 " + row.entry.paper.title + " Q" + row.item.order : "";
    return '<article class="mn-practice-focus" tabindex="-1"><div class="mn-practice-focus-head"><h3>'
      + escapeHtml(row.heading) + '</h3><span>' + escapeHtml(status.label) + '</span><div>'
      + actionButton({ label: "上一题", size: "sm", attrs: 'data-move="-1"', className: "mn-practice-move" })
      + actionButton({ label: "下一题", size: "sm", attrs: 'data-move="1"', className: "mn-practice-move" })
      + '</div></div><p class="mn-practice-stem">' + escapeHtml(stem)
      + '</p><div class="mn-practice-source"><span>' + escapeHtml(source) + '</span>'
      + (this.draft(packId).has(row.item.qid) ? actionButton({ label: "清除标记", size: "sm", attrs: "data-clear-mark", className: "mn-practice-clear" }) : "")
      + '</div></article>'
      + (canMark ? '<div class="mn-practice-actions">'
        + actionButton({ label: "错 1", variant: "danger", attrs: 'data-mark="wrong"', className: "mn-practice-mark" })
        + actionButton({ label: "对 2", attrs: 'data-mark="right"', className: "mn-practice-mark" })
        + actionButton({ label: "未做 3", attrs: 'data-mark="skip"', className: "mn-practice-mark" })
        + '</div><p class="mn-practice-guide">按数字键录入，自动跳到下一道待回填题；左右方向键切题。未做可补填。</p>' : "");
  }

  private mark(choice: MarkChoice): void {
    const pack = this.currentPack();
    if (!pack || !this.currentQid) return;
    const rows = this.rows(pack);
    const row = rows.find(item => item.item.qid === this.currentQid);
    if (!row || row.attempt || row.problem) return;
    const previous = this.draft(pack.id).get(row.item.qid);
    this.draft(pack.id).set(row.item.qid, choice);
    this.history(pack.id).push({ qid: row.item.qid, previous });
    const next = rows.find(item => !item.attempt && !item.problem && !this.draft(pack.id).has(item.item.qid));
    if (next) this.currentQid = next.item.qid;
    this.renderPack();
  }

  private move(step: number): void {
    const pack = this.currentPack();
    if (!pack) return;
    const rows = this.rows(pack).filter(row => this.filter === "all" || this.status(row, pack.id).key === this.filter);
    const index = rows.findIndex(row => row.item.qid === this.currentQid);
    const next = rows[(index + step + rows.length) % rows.length];
    if (next) {
      this.currentQid = next.item.qid;
      this.renderPack();
    }
  }

  private handleKeydown(event: KeyboardEvent): void {
    if (!this.packId || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as Element | null;
    if (target?.closest("input:not([type=radio]),textarea,select,[contenteditable]")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      this.move(event.key === "ArrowLeft" ? -1 : 1);
      return;
    }
    const choices: Record<string, MarkChoice> = { "1": "wrong", "2": "right", "3": "skip" };
    const choice = choices[event.key];
    if (!choice || event.repeat) return;
    event.preventDefault();
    this.mark(choice);
  }

  private submit(pack: PracticePackage, rows: PracticeRow[]): void {
    const draft = this.draft(pack.id);
    const batch: PaperMark[] = rows
      .filter(({ item, attempt, problem }) => !attempt && !problem && (draft.get(item.qid) === "right" || draft.get(item.qid) === "wrong"))
      .map(({ item }) => ({ qid: item.qid, correct: draft.get(item.qid) === "right" }));
    if (!batch.length) return;
    const right = batch.filter(mark => mark.correct).length;
    const counts = this.stats(rows, pack.id);
    new ConfirmActionModal(this.app, "确认回填 " + batch.length + " 题？",
      pack.studentPath + "：对 " + right + " 题，错 " + (batch.length - right) + " 题，未做 " + (counts.skip + counts.pending) + " 题。将按当前时间记录作答并更新复习计划，提交后不可撤销。",
      "确认回填", async () => {
        await this.store.submitPracticeMarks(pack, batch, this.folder);
        for (const mark of batch) draft.delete(mark.qid);
        this.histories.delete(pack.id);
        this.packId = null;
        this.currentQid = null;
        this.filter = "all";
        this.renderList();
        new Notice("已回填 " + batch.length + " 题，未做的题可稍后补填。");
        this.refresh();
      }).open();
  }
}
