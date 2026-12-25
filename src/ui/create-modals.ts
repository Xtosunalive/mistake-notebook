import { App, Modal, Notice, TFile, normalizePath } from "obsidian";
import { moment } from "../utils/moment";
import { DEFAULT_SETTINGS } from "../settings";
import type { JDashboardSettings } from "../types";
import { appendToDailyNote, dailyNotePath } from "../utils/daily-note";
import { ensureFolder } from "../utils/vault";
import {
  createNoteFromTemplate,
  DEFAULT_PROJECT_TEMPLATE,
  PROJECT_TEMPLATE_FILE,
  readOrCreateTemplate,
  renderTemplate,
} from "../utils/templates";
import { finishTemplaterFile } from "../utils/templater";
import { splitFolders } from "../utils/misc";
import { listProjectFiles } from "../utils/project";
import { SearchableSelect } from "./searchable-select";

/**
 * 新建任务 / 新建项目弹窗。
 *
 * 这些是重建版新增的引导功能：空仓库打开仪表盘时也能直接创建「合规」的数据，
 * 而不是只能去别处手写 Markdown。用户只填写任务内容等业务信息，
 * 复选框、标签、优先级、日期等 Markdown 语法由插件自动生成。
 */

/** 优先级选项：与 task-parser.ts 的解析规则一一对应 */
export const TASK_PRIORITY_OPTIONS: ReadonlyArray<{ value: number; label: string; mark: string }> = [
  { value: 0, label: "普通", mark: "" },
  { value: 1, label: "最高", mark: "\u23EB" },
  { value: 2, label: "高", mark: "\u{1F53C}" },
  { value: 3, label: "低", mark: "\u{1F53D}" },
];

export interface TaskDraft {
  /** 用户填写的任务内容（不含任何 Markdown 任务语法） */
  title: string;
  /** 开始日期 YYYY-MM-DD（可选） */
  start?: string;
  /** 截止日期 YYYY-MM-DD（可选） */
  due?: string;
  /** 0 普通 / 1 最高 / 2 高 / 3 低 */
  priority?: number;
  /** 纯标签名（不含 #） */
  tags?: string[];
}

const TAG_NAME_RE = /^[\p{L}\p{N}_\u4e00-\u9fa5/.-]+$/u;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 整理任务标题：压缩空白、去掉首尾空格 */
export function normalizeTaskTitle(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** 解析标签输入框：支持中英文逗号、分号或空格分隔，自动去掉 # 前缀并去重 */
export function parseTagInput(raw: string): { tags: string[]; invalid: string[] } {
  const tags: string[] = [];
  const invalid: string[] = [];
  for (const piece of raw.split(/[,，;；\s]+/)) {
    const tag = piece.replace(/^#+/, "").trim();
    if (!tag) continue;
    if (!TAG_NAME_RE.test(tag)) {
      invalid.push(piece);
      continue;
    }
    if (!tags.includes(tag)) tags.push(tag);
  }
  return { tags, invalid };
}

/** 根据用户填写的业务信息生成标准 Markdown 任务行 */
export function buildTaskLine(draft: TaskDraft): string {
  const title = normalizeTaskTitle(draft.title);
  const parts: string[] = [title];
  for (const rawTag of draft.tags ?? []) {
    const tag = rawTag.replace(/^#+/, "").trim();
    if (tag) parts.push(`#${tag}`);
  }
  const priority = TASK_PRIORITY_OPTIONS.find((opt) => opt.value === (draft.priority ?? 0));
  if (priority?.mark) parts.push(priority.mark);
  if (draft.start && DATE_RE.test(draft.start)) parts.push(`\u{1F6EB} ${draft.start}`);
  if (draft.due && DATE_RE.test(draft.due)) parts.push(`\u{1F4C5} ${draft.due}`);
  return `- [ ] ${parts.join(" ")}`;
}

/** 在 Markdown 内容的「## 待办」分区末尾插入一行任务；没有该分区时自动追加 */
export function appendTaskToSection(content: string, taskLine: string): string {
  const lines = content.split("\n");
  const headingRe = /^##\s+待办\s*$/;
  const headingIndex = lines.findIndex((line) => headingRe.test(line.trim()));
  if (headingIndex === -1) {
    const trimmedEnd = content.replace(/\s+$/, "");
    return `${trimmedEnd ? trimmedEnd + "\n\n" : ""}## 待办\n\n${taskLine}\n`;
  }
  let sectionEnd = lines.length;
  for (let i = headingIndex + 1; i < lines.length; i++) {
    if (/^#{1,2}\s+/.test(lines[i])) {
      sectionEnd = i;
      break;
    }
  }
  const section = lines.slice(headingIndex + 1, sectionEnd);
  while (section.length > 0 && section[0].trim() === "") section.shift();
  while (section.length > 0 && section[section.length - 1].trim() === "") section.pop();
  const before = lines.slice(0, headingIndex + 1);
  const after = lines.slice(sectionEnd);
  return [...before, "", ...section, taskLine, "", ...after].join("\n");
}

/** 把一行任务写入指定项目笔记的「## 待办」分区 */
export async function appendTaskToProjectNote(app: App, path: string, taskLine: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) throw new Error(`项目笔记不存在：${path}`);
  const content = await app.vault.read(file);
  await app.vault.modify(file, appendTaskToSection(content, taskLine));
}

/** 列出可归属的项目笔记（全库 frontmatter `type: project` 的项目首页，排除模板目录） */
export function listProjectNotes(app: App, settings: JDashboardSettings): Array<{ path: string; label: string }> {
  return listProjectFiles(app, settings).map((file) => ({
    path: file.path,
    label: file.path.replace(/\.md$/i, ""),
  }));
}

/** 将项目名称清理为安全的文件夹 / 文件名 */
export function sanitizeProjectName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 项目首页笔记的初始内容 */
export function buildProjectNote(name: string, date: string): string {
  return renderTemplate(DEFAULT_PROJECT_TEMPLATE, { title: name, date });
}

/** 新建待办任务弹窗：表单填写任务信息，插件自动生成标准任务行并写入今日日记 */
export class NewTaskModal extends Modal {
  private settings: JDashboardSettings;
  private onCreated: () => void;
  private submitting = false;
  private selectControls: SearchableSelect[] = [];

  constructor(app: App, settings: JDashboardSettings, onCreated: () => void) {
    super(app);
    this.settings = settings;
    this.onCreated = onCreated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("新建待办任务");

    // 任务内容
    const titleField = contentEl.createDiv({ cls: "jd-create-field" });
    titleField.createEl("label", { text: "任务内容" });
    const titleInput = titleField.createEl("input", {
      cls: "jd-create-input",
      attr: {
        type: "text",
        "aria-label": "任务内容",
      },
    });

    // 日期：开始 / 截止
    const dateRow = contentEl.createDiv({ cls: "jd-create-field-row" });
    const startField = dateRow.createDiv({ cls: "jd-create-field" });
    startField.createEl("label", { text: "开始日期" });
    const startInput = startField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "date", "aria-label": "开始日期" },
    });
    const dueField = dateRow.createDiv({ cls: "jd-create-field" });
    dueField.createEl("label", { text: "截止日期" });
    const dueInput = dueField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "date", "aria-label": "截止日期" },
    });

    // 优先级 + 标签
    const metaRow = contentEl.createDiv({ cls: "jd-create-field-row" });
    const priorityField = metaRow.createDiv({ cls: "jd-create-field" });
    priorityField.createEl("label", { text: "优先级" });
    const prioritySelect = new SearchableSelect(priorityField, {
      ariaLabel: "优先级",
      placeholder: "输入优先级搜索…",
      options: TASK_PRIORITY_OPTIONS.map((opt) => ({ value: String(opt.value), label: opt.label })),
      initialValue: "0",
    });
    this.selectControls.push(prioritySelect);
    const tagField = metaRow.createDiv({ cls: "jd-create-field" });
    tagField.createEl("label", { text: "标签" });
    const tagInput = tagField.createEl("input", {
      cls: "jd-create-input",
      attr: {
        type: "text",
        "aria-label": "标签",
      },
    });

    // 归属：今日日记（默认）或项目笔记
    const targetField = contentEl.createDiv({ cls: "jd-create-field" });
    targetField.createEl("label", { text: "归属" });
    const projectNotes = listProjectNotes(this.app, this.settings);
    const targetSelect = new SearchableSelect(targetField, {
      ariaLabel: "任务归属",
      placeholder: "输入项目名称或路径搜索…",
      emptyText: "没有匹配的项目",
      options: [
        { value: "", label: "今日日记（全局待办）" },
        ...projectNotes.map((note) => ({
          value: note.path,
          label: note.label,
          hint: note.path,
          group: "项目",
        })),
      ],
      initialValue: "",
    });
    this.selectControls.push(targetSelect);

    // 实时预览：展示系统即将写入的 Markdown 行
    const preview = contentEl.createDiv({ cls: "jd-create-preview" });
    const previewLabel = preview.createSpan({ cls: "jd-create-preview-label", text: "写入：" });
    const previewCode = preview.createEl("code", { cls: "jd-create-preview-code" });

    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    const createBtn = buttons.createEl("button", { cls: "mod-cta", text: "创建任务" });

    const collectDraft = (): TaskDraft => ({
      title: normalizeTaskTitle(titleInput.value),
      start: startInput.value || undefined,
      due: dueInput.value || undefined,
      priority: Number(prioritySelect.value) || 0,
      tags: parseTagInput(tagInput.value).tags,
    });

    const updatePreview = () => {
      const line = buildTaskLine(collectDraft());
      previewCode.setText(line);
      const target = targetSelect.value;
      previewLabel.setText(`写入「${target ? target.replace(/\.md$/i, "") : dailyNotePath(this.settings)}」：`);
    };
    for (const el of [titleInput, startInput, dueInput, tagInput]) {
      el.addEventListener("input", () => {
        errorEl.setText("");
        updatePreview();
      });
      el.addEventListener("change", () => {
        errorEl.setText("");
        updatePreview();
      });
    }
    prioritySelect.onChange(() => {
      errorEl.setText("");
      updatePreview();
    });
    targetSelect.onChange(() => {
      errorEl.setText("");
      updatePreview();
    });
    updatePreview();

    const submit = async () => {
      if (this.submitting) return;
      const draft = collectDraft();
      if (!draft.title) {
        errorEl.setText("请输入任务内容");
        titleInput.focus();
        return;
      }
      const { invalid } = parseTagInput(tagInput.value);
      if (invalid.length > 0) {
        errorEl.setText(`标签只能包含文字、数字和 / - _ .，请修改：${invalid.join("、")}`);
        tagInput.focus();
        return;
      }
      if (draft.start && draft.due && draft.due < draft.start) {
        errorEl.setText("截止日期不能早于开始日期");
        dueInput.focus();
        return;
      }
      const line = buildTaskLine(draft);
      this.submitting = true;
      createBtn.disabled = true;
      try {
        const target = targetSelect.value;
        if (target) {
          await appendTaskToProjectNote(this.app, target, line);
          new Notice(`已创建待办任务并写入：${target}`, 5000);
        } else {
          await appendToDailyNote(this.app, this.settings, line);
          new Notice(`已创建待办任务并写入：${dailyNotePath(this.settings)}`, 5000);
        }
        this.close();
        this.onCreated();
      } catch (err) {
        createBtn.disabled = false;
        this.submitting = false;
        errorEl.setText(targetSelect.value ? "创建任务失败，请检查项目笔记是否存在或可写" : "创建任务失败，请检查日记文件夹设置");
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    createBtn.addEventListener("click", () => void submit());
    titleInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });
    window.setTimeout(() => titleInput.focus(), 0);
  }

  onClose(): void {
    for (const control of this.selectControls) control.destroy();
    this.selectControls = [];
    this.contentEl.empty();
  }
}

/** 新建项目弹窗：在「项目默认文件夹」下创建「项目名/项目名.md」并打开 */
export class NewProjectModal extends Modal {
  private settings: JDashboardSettings;
  private onCreated: () => void;
  private submitting = false;

  constructor(app: App, settings: JDashboardSettings, onCreated: () => void) {
    super(app);
    this.settings = settings;
    this.onCreated = onCreated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("新建项目");

    const folders = splitFolders(this.settings.projectFolders);
    const defaultBase = splitFolders(DEFAULT_SETTINGS.projectFolders)[0] ?? "04-项目";
    const baseFolder = folders[0] ?? defaultBase;
    const nameField = contentEl.createDiv({ cls: "jd-create-field" });
    nameField.createEl("label", { text: "项目名称" });
    const input = nameField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "项目名称" },
    });
    const previewEl = contentEl.createDiv({ cls: "jd-template-target" });
    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });
    const updatePreview = () => {
      const name = sanitizeProjectName(input.value) || "项目名";
      previewEl.setText(`将创建：${normalizePath(`${baseFolder}/${name}/${name}.md`)}`);
    };
    input.addEventListener("input", () => {
      errorEl.setText("");
      updatePreview();
    });
    updatePreview();

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    const createBtn = buttons.createEl("button", { cls: "mod-cta", text: "创建项目" });

    const submit = async () => {
      if (this.submitting) return;
      errorEl.setText("");
      const name = sanitizeProjectName(input.value);
      if (!name) {
        errorEl.setText("请输入有效的项目名称");
        input.focus();
        return;
      }
      const projectFolder = normalizePath(`${baseFolder}/${name}`);
      const notePath = normalizePath(`${projectFolder}/${name}.md`);
      if (this.app.vault.getAbstractFileByPath(notePath) || this.app.vault.getAbstractFileByPath(projectFolder)) {
        errorEl.setText(`已存在同名项目或文件夹：${name}`);
        return;
      }
      this.submitting = true;
      createBtn.disabled = true;
      try {
        await ensureFolder(this.app, projectFolder);
        const template = await readOrCreateTemplate(
          this.app,
          this.settings,
          PROJECT_TEMPLATE_FILE,
          DEFAULT_PROJECT_TEMPLATE,
        );
        const now = moment();
        const created = await createNoteFromTemplate(
          this.app,
          notePath,
          template,
          {
            title: name,
            date: now.format("YYYY-MM-DD"),
            folder: projectFolder,
          },
          now,
        );
        if (!created) throw new Error("创建项目失败");
        new Notice(`已创建项目：${notePath}`, 5000);
        this.close();
        this.onCreated();
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(created);
        await finishTemplaterFile(this.app, created);
      } catch (err) {
        createBtn.disabled = false;
        this.submitting = false;
        errorEl.setText("创建项目失败，请检查文件夹是否可写或是否存在同名文件");
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    createBtn.addEventListener("click", () => void submit());
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });
    window.setTimeout(() => input.focus(), 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
