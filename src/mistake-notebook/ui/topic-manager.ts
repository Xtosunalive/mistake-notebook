import { App, Menu, Notice, Scope, setIcon } from "obsidian";
import { belongsTo, catalog, topicIndex, topicPath, UNCLASSIFIED, type KnowledgeChange } from "../domain/knowledge";
import { t } from "../i18n";
import type { NotebookState } from "../types";
import { escapeHtml } from "../utils";
import { actionButton, iconButton, linkButton, searchBox } from "./components";
import { AppModal, ConfirmActionModal } from "./modals";
import { planKnowledgeChangeNotes } from "../domain/knowledge-learning";
import { TopicEditor, TopicPicker, type SaveKnowledge } from "./topic-editor";
import { KnowledgeLearningView } from "./knowledge-learning";
import { TopicQuestions } from "./topic-questions";
import { TopicSuggestions } from "./topic-suggestions";

type KnowledgeNotePaths = () => Promise<string[]>;
type KnowledgeNoteScan = () => Promise<Array<{ file_path: string; note_id: string | null; topic_id: string | null; topic_path: string | null }>>;

class PathEditor extends AppModal {
  constructor(app: App, private original: string, private submit: (path: string) => Promise<void>) {
    super(app, { size: "sm", className: "mn-topic-path" });
  }

  onOpen(): void {
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(this.original ? t("重命名或移动") : t("新建知识点"))}</h2>`,
      body: `<label>${escapeHtml(t("知识点名称"))}<input class="mn-topic-input" type="text" placeholder="${escapeHtml(t("英语/语法/时态"))}" value="${escapeHtml(this.original)}"></label>
        <p class="mn-topic-hint">${escapeHtml(t("用 / 分隔层级。"))}${this.original ? escapeHtml(t("子知识点和关联题目会一起移动。")) : ""}</p>`,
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
  private questions: TopicQuestions;
  private collapsed = new Set<string>();
  private groups: ReturnType<typeof topicIndex>;
  private saving = false;
  private learning: KnowledgeLearningView | null = null;
  private openedToken = Number.MIN_SAFE_INTEGER;
  private resizeHandler: (() => void) | null = null;
  private resizeTimer: number | null = null;

  constructor(app: App, private state: NotebookState, private save: SaveKnowledge,
    private latest: () => NotebookState,
    private stateToken: () => number,
    private learn: (tag: string, host: HTMLElement, returnToManager: () => void) => KnowledgeLearningView = () => { throw new Error(t("学习卡未接入")); },
    private notePaths: KnowledgeNotePaths = () => Promise.reject(new Error(t("笔记路径预检未接入"))),
    private noteScan: KnowledgeNoteScan = () => Promise.reject(new Error(t("笔记身份预检未接入")))) {
    super(app, { size: "lg", className: "mn-topic-manager" });
    this.scope = new Scope(this.scope);
    this.scope.register([], "Escape", event => {
      if (this.contentEl.hasClass("is-directory-open")) this.showDirectory(false);
      else if (this.learning) this.learning.trapKeys(event);
      else if (!this.questions?.cancelMulti()) return;
      return false;
    });
    this.openedToken = this.stateToken();
  }

  onOpen(): void {
    this.setFrame({
      header: `<div class="mn-app-modal-title-row">
        <span data-icon="layers" aria-hidden="true"></span>
        ${iconButton({ icon: "menu", label: "知识点目录", attrs: 'data-topic-directory aria-expanded="false"' })}
        <h2 class="mn-app-modal-title">${escapeHtml(t("知识点管理"))}</h2>
        ${actionButton({ label: "AI 分类", icon: "sparkles", attrs: "data-topic-ai" })}
        ${actionButton({ label: "新建知识点", icon: "plus", variant: "primary", attrs: `data-create-topic aria-label="${escapeHtml(t("新建知识点"))}"` })}</div>`,
      body: `<aside class="mn-topic-nav" aria-label="${escapeHtml(t("知识点目录"))}">
        ${searchBox({ attrs: "data-find-topic", placeholder: t("搜索知识点"), ariaLabel: t("搜索知识点") })}
        <div class="mn-topic-tree"></div></aside><section class="mn-topic-questions"></section>`,
    });
    this.icons(this.contentEl);
    this.contentEl.querySelector<HTMLButtonElement>("[data-topic-directory]").onclick = () => {
      this.showDirectory(!this.contentEl.hasClass("is-directory-open"));
    };
    this.contentEl.querySelector<HTMLInputElement>("[data-find-topic]").oninput = () => this.renderTree();
    this.contentEl.querySelector<HTMLButtonElement>("[data-create-topic]").onclick = () => {
      new PathEditor(this.app, "", path => this.apply({ kind: "create", path }, path)).open();
    };
    const ai = this.contentEl.querySelector<HTMLButtonElement>("[data-topic-ai]");
    ai.disabled = !this.state.questions.length;
    ai.onclick = () => {
      if (!this.ready()) return;
      const path = this.path;
      const missing = this.groups.get(UNCLASSIFIED).questions;
      if (!missing.length) {
        new Notice(t("所有题目都已分类"));
        return;
      }
      new TopicSuggestions(this.app, missing, catalog(this.state), change => this.apply(change, path), question => `#${question.question_no}`).open();
    };
    this.groups = topicIndex(this.state);
    this.select("");
    this.resizeHandler = () => {
      if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        if (!this.contentEl.isConnected) return;
        if (!this.contentEl.querySelector<HTMLElement>("[data-topic-directory]").getClientRects().length) this.showDirectory(false);
        if (!this.learning) this.select(this.path, true, true);
      }, 120);
    };
    window.addEventListener("resize", this.resizeHandler);
  }

  private icons(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>("[data-icon]").forEach(element => setIcon(element, element.dataset.icon));
  }

  private ready(): boolean {
    if (this.stateToken() === this.openedToken && !this.saving) return true;
    new Notice(t("题库正在更新，请重新打开知识点管理"));
    return false;
  }

  private showDirectory(open: boolean): void {
    const toggle = this.contentEl.querySelector<HTMLButtonElement>("[data-topic-directory]");
    if (this.contentEl.hasClass("is-directory-open") === open) return;
    this.contentEl.toggleClass("is-directory-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    setIcon(toggle, open ? "arrow-left" : "menu");
    if (open) this.contentEl.querySelector<HTMLElement>('.mn-topic-node[aria-pressed="true"]')?.focus();
    else toggle.focus({ preventScroll: true });
  }

  onClose(): void {
    if (this.resizeHandler) window.removeEventListener("resize", this.resizeHandler);
    this.resizeHandler = null;
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    super.onClose();
  }

  private async apply(change: KnowledgeChange, path: string): Promise<void> {
    if (this.saving) throw new Error(t("正在保存，请稍候"));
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
    throw new Error(t("知识点笔记保护已阻止本次变更：{detail}", { detail }));
  }

  private async commit(change: KnowledgeChange, path: string): Promise<void> {
    await this.apply(change, path);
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
      if (path && path !== UNCLASSIFIED) button.setAttribute("data-topic-node-menu", "");
      if (path && path !== UNCLASSIFIED) button.setAttribute("aria-haspopup", "menu");
      button.title = !path ? t("全部题目") : path === UNCLASSIFIED ? t("未分类") : path;
      button.setAttribute("aria-pressed", String(path === this.path));
      const icon = !path ? "layout-grid" : path === UNCLASSIFIED ? "inbox" : branches.has(path) ? "folder" : "tag";
      setIcon(button.createSpan(), icon);
      button.createSpan({ cls: "mn-topic-name", text: query ? button.title : button.title.split("/").pop() });
      button.createEl("small", { text: String(this.groups.get(path).questions.length) });
      button.onclick = event => {
        event.preventDefault();
        this.select(path);
        if (event.detail === 0) tree.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
      };
      if (path && path !== UNCLASSIFIED) button.oncontextmenu = event => this.menu(path, event);
      if (path && path !== UNCLASSIFIED) button.onkeydown = event => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        this.menu(path, event);
      };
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
    tree.createDiv({ cls: "mn-topic-divider" });
    if (query) {
      const results = [...branches.values()].flat().filter(path => path.toLowerCase().includes(query));
      for (const path of results) row(tree, path);
      if (!results.length) tree.createDiv({ cls: "mn-topic-hint", text: t("没有匹配的知识点") });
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
      new Notice(t("没有可合并的其他知识点"));
      return;
    }
    new TopicPicker(this.app, targets, to => {
      void this.checkKnowledgeNoteProtection({ kind: "merge", from, to })
        .then(() => this.openMergeConfirm(from, to))
        .catch(error => new Notice(error.message));
    }, false).open();
  }

  private openMergeConfirm(from: string, to: string): void {
    new ConfirmActionModal(this.app, "合并知识点？", t("「{from}」的 {count} 道题将归入「{to}」，子知识点也会移入。", {
      from,
      count: this.groups.get(from).questions.length,
      to,
    }),
      "合并", () => this.commit({ kind: "merge", from, to }, to)).open();
  }

  private menu(from: string, event: MouseEvent | KeyboardEvent): void {
    event.preventDefault();
    const targets = [...this.groups.keys()].filter(path => path && path !== UNCLASSIFIED && !belongsTo(path, from));
    const menu = new Menu().setUseNativeMenu(false);
    menu.addItem(item => item.setTitle(t("重命名或移动")).setIcon("pencil").onClick(() => this.rename(from)));
    menu.addItem(item => item.setTitle(t("合并到…")).setIcon("merge").setDisabled(!targets.length).onClick(() => this.merge(from)));
    const trigger = event.currentTarget as HTMLElement;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    menu.showAtPosition({ x: rect.right, y: rect.bottom, left: true }, trigger.ownerDocument);
  }

  private select(path: string, preserve = false, keepScroll = false): void {
    this.learning = null;
    const directoryOpen = this.contentEl.hasClass("is-directory-open");
    if (!preserve) this.showDirectory(false);
    const pane = this.contentEl.querySelector<HTMLElement>(".mn-topic-questions");
    const scrollTop = preserve ? pane.querySelector(".mn-topic-list")?.scrollTop ?? 0 : 0;
    this.path = path;
    this.renderTree();
    if (!keepScroll || directoryOpen) this.contentEl.querySelector<HTMLElement>('.mn-topic-node[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
    const group = this.groups.get(path);
    if (!preserve) this.questions = new TopicQuestions(this.state, group.questions, path, {
      edit: question => new TopicEditor(this.app, this.state, question, change => this.apply(change, path)).open(),
      link: qids => new TopicPicker(this.app, catalog(this.state), target => void this.commit({ kind: "add", path: target, qids }, target).catch(error => new Notice(error.message)), false).open(),
      unlink: qids => new ConfirmActionModal(this.app, "移出分类？", t("将从 {count} 道题中移除「{path}」及其子知识点，保留题目和作答记录。", { count: qids.length, path }),
        "移出分类", () => this.commit({ kind: "remove", path, qids }, path), true).open(),
    });
    const leaf = path && path !== UNCLASSIFIED && ![...this.groups.keys()].some(other => other.startsWith(path + "/"));
    const learnEntry = leaf ? linkButton({ label: "笔记", icon: "book-open", attrs: `data-topic-learn aria-label="${escapeHtml(t("知识点笔记"))}"` }) : "";
    const headingTitle = !path ? t("全部题目") : path === UNCLASSIFIED ? t("未分类") : path.split("/").pop() || t("全部题目");
    pane.innerHTML = `<div class="mn-topic-heading">
      <strong title="${escapeHtml(path === UNCLASSIFIED ? t("未分类") : path)}">${escapeHtml(headingTitle)}</strong>
      <small>${escapeHtml(t("{count} 题", { count: group.questions.length }))}</small>
      ${learnEntry}
      ${linkButton({ label: "多选", icon: "square-check-big", attrs: "data-topic-multi" })}
      ${path && path !== UNCLASSIFIED ? iconButton({ icon: "ellipsis", label: "更多知识点操作", attrs: 'data-topic-menu aria-haspopup="menu"' }) : ""}
    </div>`;
    this.icons(pane);
    this.questions.mount(pane);
    pane.querySelector(".mn-topic-list").scrollTop = scrollTop;
    const menu = pane.querySelector<HTMLButtonElement>("[data-topic-menu]");
    if (menu) menu.onclick = event => this.menu(path, event);
    const learn = pane.querySelector<HTMLButtonElement>("[data-topic-learn]");
    if (learn) learn.onclick = (event: MouseEvent) => {
      if (!this.ready()) return;
      const scrollTop = pane.querySelector(".mn-topic-list")?.scrollTop ?? 0;
      event.preventDefault();
      learn.blur();
      pane.empty();
      const host = pane.createDiv({ cls: "mn-learn-host" });
      const returnToManager = () => {
        this.select(path, true, true);
        const list = pane.querySelector<HTMLElement>(".mn-topic-list");
        if (list) list.scrollTop = scrollTop;
        this.contentEl.querySelector<HTMLElement>(".mn-topic-questions [data-topic-learn]")?.focus({ preventScroll: true });
      };
      this.learning = this.learn(path, host, returnToManager);
      host.querySelector<HTMLElement>("#mn-learn-title")?.focus({ preventScroll: true });
    };
  }
}
