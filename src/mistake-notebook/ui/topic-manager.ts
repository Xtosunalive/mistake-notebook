import { App, Menu, Notice, Scope, TFile, setIcon } from "obsidian";
import { belongsTo, catalog, topicIndex, topicNoteTemplate, topicPath, topics, UNCLASSIFIED, type KnowledgeChange } from "../domain/knowledge";
import type { TopicNoteSnapshot } from "../adapters/store";
import { buildReviewQueue, type ReviewSessionItem } from "../domain/review-queue";
import type { NotebookState, Question } from "../types";
import { escapeHtml, questionDisplayTitle } from "../utils";
import { actionButton, linkButton, searchBox } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";
import { planKnowledgeChangeNotes } from "../domain/knowledge-learning";
import { TopicEditor, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { KnowledgeLearningView } from "./knowledge-learning";
import { pagerHtml, paginate, pagerStep, type PageState } from "./paging";

type CreateTopicNote = (path: string, content: string) => Promise<TFile>;
type ReadTopicNote = (path: string) => Promise<TopicNoteSnapshot>;
type AdoptTopicNote = (path: string, filePath: string) => Promise<TFile>;
type KnowledgeNotePaths = () => Promise<string[]>;
type KnowledgeNoteScan = () => Promise<Array<{ file_path: string; note_id: string | null; topic_id: string | null; topic_path: string | null }>>;

class PathEditor extends AppModal {
  constructor(app: App, private original: string, private submit: (path: string) => Promise<void>) {
    super(app, { size: "sm", className: "mn-topic-path" });
  }

  onOpen(): void {
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${this.original ? "改名字或位置" : "新建知识点"}</h2>`,
      body: `<label>知识点名称<input class="mn-topic-input" type="text" placeholder="英语/语法/时态" value="${escapeHtml(this.original)}"></label>
        <p class="mn-topic-hint">用 / 分隔层级。${this.original ? "子知识点和关联题目会一起移动。" : ""}</p>`,
      footer: actionButton({ label: "取消", attrs: "data-cancel" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save" }),
    });
    const input = this.contentEl.querySelector("input");
    const submit = this.contentEl.querySelector<HTMLButtonElement>("[data-save]");
    this.contentEl.querySelector<HTMLButtonElement>("[data-cancel]").onclick = () => this.close();
    input.onkeydown = event => { if (event.key === "Enter" && !event.isComposing) submit.click(); };
    submit.onclick = async () => {
      submit.disabled = true;
      try {
        await this.submit(topicPath(input.value));
        this.close();
      } catch (error) {
        new Notice(error.message);
      } finally {
        submit.disabled = false;
      }
    };
    input.focus();
  }
}

export class TopicManager extends AppModal {
  private path = "";
  private selected = new Set<string>();
  private collapsed = new Set<string>();
  private groups: ReturnType<typeof topicIndex>;
  private saving = false;
  private learning: KnowledgeLearningView | null = null;
  private openedToken = Number.MIN_SAFE_INTEGER;
  private pageState: PageState = { page: 0, size: 0 };
  private resizeHandler: (() => void) | null = null;
  private resizeTimer: number | null = null;

  constructor(app: App, private state: NotebookState, private save: SaveKnowledge,
    private latest: () => NotebookState,
    private stateToken: () => number, private practice: (items: ReviewSessionItem[]) => void,
    private learn: (tag: string, host: HTMLElement, returnToManager: () => void) => KnowledgeLearningView = () => { throw new Error("学习卡未接入"); },
    private createNote: CreateTopicNote = () => Promise.reject(new Error("知识点笔记创建未接入")),
    private readNote: ReadTopicNote = () => Promise.reject(new Error("知识点笔记读取未接入")),
    private adoptNote: AdoptTopicNote = () => Promise.reject(new Error("知识点笔记认领未接入")),
    private notePaths: KnowledgeNotePaths = () => Promise.reject(new Error("笔记路径预检未接入")),
    private noteScan: KnowledgeNoteScan = () => Promise.reject(new Error("笔记身份预检未接入"))) {
    super(app, { size: "lg", className: "mn-topic-manager" });
    this.scope = new Scope(this.scope);
    this.scope.register([], "Escape", event => {
      if (!this.learning) return;
      this.learning.trapKeys(event);
      return false;
    });
    this.openedToken = this.stateToken();
  }

  onOpen(): void {
    this.setFrame({
      header: `<div class="mn-app-modal-title-row"><h2 class="mn-app-modal-title">知识点管理</h2>
        ${actionButton({ label: "＋ 新建知识点", attrs: "data-create-topic" })}</div>`,
      body: `<aside class="mn-topic-nav">
        ${searchBox({ attrs: "data-find-topic", placeholder: "搜索知识点", ariaLabel: "搜索知识点" })}
        <div class="mn-topic-tree"></div></aside><section class="mn-topic-questions"></section>`,
      footer: `<span class="mn-topic-selected" aria-live="polite"></span>
        ${actionButton({ label: "移出分类", attrs: "data-unlink" })}
        ${actionButton({ label: "关联知识点", variant: "primary", attrs: "data-link" })}`,
    });
    setIcon(this.contentEl.querySelector(".mn-search-box-icon"), "search");
    this.contentEl.querySelector<HTMLInputElement>("[data-find-topic]").oninput = () => this.renderTree();
    this.contentEl.querySelector<HTMLButtonElement>("[data-create-topic]").onclick = () => {
      new PathEditor(this.app, "", path => this.apply({ kind: "create", path }, path)).open();
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-link]").onclick = () => {
      const qids = [...this.selected];
      new TopicPicker(this.app, catalog(this.state), path => this.commit({ kind: "add", path, qids }, path), false).open();
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-unlink]").onclick = () => {
      const path = this.path;
      const qids = [...this.selected];
      new ConfirmActionModal(this.app, "移出分类？", `将从 ${qids.length} 道题中移除「${path}」及其子知识点，保留题目和作答记录。`,
        "移出分类", () => this.commit({ kind: "remove", path, qids }, path), true).open();
    };
    this.groups = topicIndex(this.state);
    this.select("");
    this.resizeHandler = () => {
      if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        if (!this.contentEl.isConnected) return;
        if (!this.learning) this.select(this.path, true, true);
      }, 120);
    };
    window.addEventListener("resize", this.resizeHandler);
  }

  onClose(): void {
    if (this.resizeHandler) window.removeEventListener("resize", this.resizeHandler);
    this.resizeHandler = null;
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    super.onClose();
  }

  private async apply(change: KnowledgeChange, path: string): Promise<void> {
    if (this.saving) throw new Error("正在保存，请稍候");
    this.saving = true;
    try {
      await this.checkKnowledgeNoteProtection(change);
      await this.save(change);
      this.state = this.latest();
      this.openedToken = this.stateToken();
      if (!this.contentEl.isConnected) return;
      this.groups = topicIndex(this.state);
      this.contentEl.querySelector<HTMLInputElement>("[data-find-topic]").value = "";
      for (const parent of this.collapsed) if (belongsTo(path, parent)) this.collapsed.delete(parent);
      this.select(this.groups.has(path) ? path : "");
    } finally {
      this.saving = false;
    }
  }

  private async checkKnowledgeNoteProtection(change: KnowledgeChange): Promise<void> {
    if (change.kind !== "move" && change.kind !== "merge") return;
    const conflicts = planKnowledgeChangeNotes(
      this.latest(),
      change,
      new Set(await this.notePaths()),
      { scanned: await this.noteScan() },
    );
    if (!conflicts.length) return;
    const detail = conflicts.map(conflict => `${conflict.path}：${conflict.detail}`).join("；");
    throw new Error(`知识点笔记保护已阻止本次变更：${detail}`);
  }

  private commit(change: KnowledgeChange, path: string): void {
    void this.apply(change, path).catch(error => new Notice(error.message));
  }

  private async openTopicNote(path: string): Promise<void> {
    try {
      const snapshot = await this.readNote(path);
      if (snapshot.state === "ready" || snapshot.state === "external") {
        const file = this.app.vault.getAbstractFileByPath(snapshot.path || snapshot.preferred_path);
        if (!(file instanceof TFile)) throw new Error(`未找到已关联笔记：${snapshot.path || snapshot.preferred_path}`);
        this.close();
        await this.app.workspace.getLeaf(false).openFile(file);
        return;
      }
      if (snapshot.state === "unclaimed") {
        const note = snapshot.unclaimed[0];
        if (!note) throw new Error("发现待认领笔记，但未返回文件");
        new ConfirmActionModal(this.app, "认领这篇笔记？",
          `将为 ${note.file_path} 写入或补齐稳定 ID 元数据，正文不会改动。`,
          "认领并打开", () => void this.adoptTopicNote(path, note.file_path)).open();
        return;
      }
      if (snapshot.state === "conflict") {
        new Notice(snapshot.conflicts.join("\n") || snapshot.message || "知识点笔记存在冲突");
        return;
      }
      if (snapshot.state === "missing_registered") {
        new Notice(`${snapshot.message || "登记的笔记文件已不在库中"}：${snapshot.path || snapshot.preferred_path}`);
        return;
      }
      if (snapshot.state === "error") throw new Error(snapshot.message || "读取知识点笔记失败");
      new ConfirmActionModal(this.app, "新建知识点笔记？",
        `库里还没有「${path}」的笔记，将在 ${snapshot.preferred_path} 新建并写入稳定 ID 元数据。`,
        "新建并打开", () => void this.createTopicNote(path)).open();
    } catch (error) {
      new Notice(`打开知识点笔记失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async createTopicNote(path: string): Promise<void> {
    try {
      const file = await this.createNote(path, topicNoteTemplate(path));
      this.close();
      await this.app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      new Notice(`新建知识点笔记失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async adoptTopicNote(path: string, notePath: string): Promise<void> {
    try {
      const file = await this.adoptNote(path, notePath);
      this.close();
      await this.app.workspace.getLeaf(false).openFile(file);
    } catch (error) {
      new Notice(`认领知识点笔记失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private renderTree(): void {
    const tree = this.contentEl.querySelector<HTMLElement>(".mn-topic-tree");
    const query = this.contentEl.querySelector<HTMLInputElement>("[data-find-topic]").value.trim().toLowerCase();
    const branches = new Map<string, string[]>();
    for (const path of [...this.groups.keys()].sort((a, b) => a.localeCompare(b, "zh-CN"))) {
      if (!path || path === UNCLASSIFIED) continue;
      const parent = path.startsWith("/") ? "" : path.substring(0, path.lastIndexOf("/"));
      if (!branches.has(parent)) branches.set(parent, []);
      branches.get(parent).push(path);
    }
    tree.empty();
    const row = (parent: HTMLElement, path: string) => {
      const button = parent.createEl("button", { cls: "mn-topic-node" });
      button.dataset.topic = path;
      button.title = path || "全部题目";
      button.setAttribute("aria-pressed", String(path === this.path));
      button.createSpan({ text: query ? button.title : button.title.split("/").pop() });
      button.createEl("small", { text: String(this.groups.get(path).questions.length) });
      button.onclick = event => { event.preventDefault(); this.select(path); };
      if (path && path !== UNCLASSIFIED) button.oncontextmenu = event => this.menu(path, event);
    };
    const branch = (parent: HTMLElement, path: string) => {
      const children = branches.get(path);
      if (!children) return row(parent, path);
      const details = parent.createEl("details");
      details.open = !this.collapsed.has(path);
      details.ontoggle = () => {
        if (!details.isConnected) return;
        if (details.open) this.collapsed.delete(path);
        else this.collapsed.add(path);
      };
      row(details.createEl("summary"), path);
      const sub = details.createDiv();
      for (const child of children) branch(sub, child);
    };
    row(tree, "");
    row(tree, UNCLASSIFIED);
    if (query) {
      const results = [...branches.values()].flat().filter(path => path.toLowerCase().includes(query));
      for (const path of results) row(tree, path);
      if (!results.length) tree.createDiv({ cls: "mn-topic-hint", text: "没有匹配的知识点" });
    } else {
      for (const path of branches.get("") ?? []) branch(tree, path);
    }
  }

  private rename(from: string): void {
    new PathEditor(this.app, from, to => this.apply({ kind: "move", from, to }, to)).open();
  }

  private merge(from: string): void {
    const targets = [...this.groups.keys()].filter(path => path && path !== UNCLASSIFIED && !belongsTo(path, from));
    if (!targets.length) {
      new Notice("没有可合并的其他知识点");
      return;
    }
    new TopicPicker(this.app, targets, to => {
      void this.checkKnowledgeNoteProtection({ kind: "merge", from, to })
        .then(() => this.openMergeConfirm(from, to))
        .catch(error => new Notice(error.message));
    }, false).open();
  }

  private openMergeConfirm(from: string, to: string): void {
    new ConfirmActionModal(this.app, "合并知识点？", `「${from}」的 ${this.groups.get(from).questions.length} 道题将归入「${to}」，子知识点也会移入。`,
      "合并", () => this.commit({ kind: "merge", from, to }, to)).open();
  }

  private menu(from: string, event: MouseEvent): void {
    event.preventDefault();
    const targets = [...this.groups.keys()].filter(path => path && path !== UNCLASSIFIED && !belongsTo(path, from));
    const menu = new Menu().setUseNativeMenu(false);
    menu.addItem(item => item.setTitle("改名字或位置").setIcon("pencil").onClick(() => this.rename(from)));
    menu.addItem(item => item.setTitle("合并到…").setIcon("merge").setDisabled(!targets.length).onClick(() => this.merge(from)));
    menu.showAtMouseEvent(event);
  }

  private select(path: string, preserve = false, keepScroll = false): void {
    this.learning = null;
    const same = path === this.path;
    if (!preserve) this.selected.clear();
    if (!preserve || !same) this.pageState.page = 0;
    this.path = path;
    this.renderTree();
    if (!keepScroll) this.contentEl.querySelector<HTMLElement>('.mn-topic-node[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    const group = this.groups.get(path);
    const ids = new Set(group.questions.map(q => q.qid));
    const items = buildReviewQueue(this.state).filter(item => ids.has(item.qid));
    const rate = group.total ? `，历史错误率 ${Math.round(100 * group.wrong / group.total)}%` : "";
    const pane = this.contentEl.querySelector<HTMLElement>(".mn-topic-questions");
    // K01 管理入口：选中具体知识点时复用共享学习卡；目录分支只看笔记与题目，不硬凑对照。
    const learnEntry = path && path !== UNCLASSIFIED ? linkButton({ label: "学习这个知识点", attrs: "data-topic-learn" }) : "";
    pane.innerHTML = `<div class="mn-topic-heading">
      <strong>${escapeHtml(path || "全部题目")}</strong>
      ${learnEntry}
      ${path && path !== UNCLASSIFIED ? linkButton({ label: "改名字或位置", attrs: "data-topic-rename" }) + linkButton({ label: "合并到…", attrs: "data-topic-merge" }) + linkButton({ label: "知识点笔记", attrs: "data-topic-note" }) : ""}
      ${actionButton({ label: items.length ? `练习 ${items.length} 题` : "暂无待复习题", attrs: "data-practice-topic" + (items.length ? "" : " disabled") })}
    </div>
    <label class="mn-topic-all"><input type="checkbox" data-select-all ${ids.size ? "" : "disabled"}>${ids.size ? `全选 ${ids.size} 题` : "全选"}${rate}</label>
    <div class="mn-topic-list"></div><div class="mn-topic-pager"></div>`;
    const learn = pane.querySelector<HTMLButtonElement>("[data-topic-learn]");
    if (learn) learn.onclick = () => {
      if (this.stateToken() !== this.openedToken || this.saving) {
        new Notice("题库正在更新，请重新打开知识点管理");
        return;
      }
      const host = pane.createDiv({ cls: "mn-learn-host" });
      const returnToManager = () => {
        this.select(path, true, true);
        this.contentEl.querySelector<HTMLElement>(".mn-topic-questions [data-topic-learn]")?.focus({ preventScroll: true });
      };
      this.learning = this.learn(path, host, returnToManager);
      host.querySelector<HTMLElement>("#mn-learn-title")?.focus({ preventScroll: true });
    };
    const rename = pane.querySelector<HTMLButtonElement>("[data-topic-rename]");
    if (rename) rename.onclick = () => this.rename(path);
    const merge = pane.querySelector<HTMLButtonElement>("[data-topic-merge]");
    if (merge) merge.onclick = () => this.merge(path);
    const note = pane.querySelector<HTMLButtonElement>("[data-topic-note]");
    if (note) note.onclick = () => void this.openTopicNote(path);
    pane.querySelector<HTMLButtonElement>("[data-practice-topic]").onclick = () => {
      if (this.stateToken() !== this.openedToken || this.saving) {
        new Notice("题库正在更新，请重新打开知识点管理");
        return;
      }
      this.close();
      this.practice(items);
    };
    const list = pane.querySelector<HTMLElement>(".mn-topic-list");
    const pager = pane.querySelector<HTMLElement>(".mn-topic-pager");
    const renderRows = () => {
      const slice = paginate(group.questions, this.pageState, list, { row: 51, rowNarrow: 74, reserve: 64 });
      list.empty();
      for (const question of slice.items) this.addRow(list, question);
      pager.innerHTML = pagerHtml("data-topic-page", slice);
      if (!ids.size) {
        const empty = path === UNCLASSIFIED ? "所有题目都已分类" : "在「全部题目」中勾选题目，再点「关联知识点」。";
        list.createDiv({ cls: "mn-topic-hint", text: path && this.state.questions.length ? empty : "请先导入卷子或新增题目" });
      }
    };
    pager.onclick = event => {
      const step = pagerStep(event, "data-topic-page");
      if (!step) return;
      this.pageState.page += step;
      renderRows();
      this.updateSelection();
    };
    renderRows();
    const all = pane.querySelector<HTMLInputElement>("[data-select-all]");
    all.onchange = () => {
      this.selected = all.checked ? new Set(ids) : new Set();
      list.querySelectorAll<HTMLInputElement>("input").forEach(box => box.checked = all.checked);
      this.updateSelection();
    };
    this.updateSelection();
  }

  private addRow(list: HTMLElement, question: Question): void {
    const row = list.createDiv({ cls: "mn-topic-item" });
    const box = row.createEl("input", { type: "checkbox" });
    box.checked = this.selected.has(question.qid);
    box.setAttribute("aria-label", "选中第 " + question.question_no + " 题");
    box.onchange = () => {
      if (box.checked) this.selected.add(question.qid);
      else this.selected.delete(question.qid);
      this.updateSelection();
    };
    const button = row.createEl("button", { cls: "mn-topic-question" });
    button.createSpan({ text: question.question_no + ". " + questionDisplayTitle(question.stem) });
    button.createEl("small", { text: topics(question.tags).join("、") || UNCLASSIFIED });
    button.onclick = () => new TopicEditor(this.app, this.state, question, change => this.apply(change, this.path)).open();
  }

  private updateSelection(): void {
    const size = this.selected.size;
    const all = this.contentEl.querySelector<HTMLInputElement>("[data-select-all]");
    all.checked = size > 0 && size === this.groups.get(this.path).questions.length;
    all.indeterminate = size > 0 && !all.checked;
    this.contentEl.querySelector(".mn-topic-selected").textContent = size ? `已选 ${size} 题` : "";
    this.contentEl.querySelector<HTMLButtonElement>("[data-link]").disabled = !size;
    this.contentEl.querySelector<HTMLButtonElement>("[data-unlink]").disabled = !size || !this.path || this.path === UNCLASSIFIED;
  }
}
