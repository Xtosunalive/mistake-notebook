import { App, Modal, Notice, TFile } from "obsidian";
import type { JDashboardSettings } from "../types";
import { SearchableSelect, type SearchableOption } from "./searchable-select";
import {
  createNoteFromScenarioTemplate,
  defaultTitleForTemplate,
  finishTemplaterFile,
  groupScenarioTemplates,
  isDailyLikeTemplateType,
  listScenarioTemplates,
  sanitizeNoteName,
  templateNotePath,
  type ScenarioTemplate,
} from "../utils/template-catalog";

/**
 * 「从模板新建」弹窗：读取模板目录，按 type 分组，按 target_folder 落盘。
 * 模板里的 Templater 语法由 Templater 插件解析。
 */
export class TemplatePickerModal extends Modal {
  private settings: JDashboardSettings;
  private onCreated: () => void;
  private templates: ScenarioTemplate[] = [];
  private selected: ScenarioTemplate | null = null;
  private submitting = false;
  private selectControl: SearchableSelect | null = null;

  constructor(app: App, settings: JDashboardSettings, onCreated: () => void) {
    super(app);
    this.settings = settings;
    this.onCreated = onCreated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("从模板新建");
    contentEl.createDiv({ cls: "jd-template-loading", text: "正在读取模板…" });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.templates = await listScenarioTemplates(this.app, this.settings);
    } catch (err) {
      this.templates = [];
    }
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    if (this.templates.length === 0) {
      contentEl.createDiv({
        cls: "jd-template-empty",
        text: `模板文件夹「${this.settings.templateFolder || "未设置"}」中暂无可用的 Markdown 模板`,
      });
      return;
    }

    const templateField = contentEl.createDiv({ cls: "jd-create-field" });
    templateField.createEl("label", { text: "模板" });
    const templateOptions: SearchableOption[] = [];
    for (const group of groupScenarioTemplates(this.templates)) {
      for (const template of group.items) {
        templateOptions.push({
          value: template.path,
          label: template.name,
          hint: template.path,
          group: group.label,
        });
      }
    }
    const templateSelect = new SearchableSelect(templateField, {
      ariaLabel: "模板",
      placeholder: "输入模板名称、分组或路径搜索…",
      emptyText: "没有匹配的模板",
      options: templateOptions,
      initialValue: templateOptions[0]?.value ?? "",
      onChange: () => applySelectedTemplate(),
    });

    const titleField = contentEl.createDiv({ cls: "jd-create-field" });
    titleField.createEl("label", { text: "笔记名称" });
    const titleInput = titleField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "笔记名称" },
    });

    const sourceEl = contentEl.createDiv({ cls: "jd-template-target" });
    const targetEl = contentEl.createDiv({ cls: "jd-template-target" });
    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    const createBtn = buttons.createEl("button", { cls: "mod-cta", text: "创建笔记" });

    const updateTargetPreview = (): void => {
      if (!this.selected) return;
      const path = templateNotePath(this.selected, titleInput.value || defaultTitleForTemplate(this.selected));
      targetEl.setText(`将创建：${path}`);
    };

    const applySelectedTemplate = (): void => {
      const found = this.templates.find((item) => item.path === templateSelect.value) ?? this.templates[0] ?? null;
      this.selected = found;
      if (!found) return;
      titleInput.value = defaultTitleForTemplate(found);
      sourceEl.setText(`模板来源：${found.path}`);
      updateTargetPreview();
      errorEl.setText("");
    };

    const updateErrorClear = () => {
      errorEl.setText("");
      updateTargetPreview();
    };
    titleInput.addEventListener("input", updateErrorClear);

    applySelectedTemplate();

    const submit = async () => {
      if (this.submitting || !this.selected) return;
      const title = sanitizeNoteName(titleInput.value);
      if (!title) {
        errorEl.setText("请输入有效的笔记名称");
        titleInput.focus();
        return;
      }
      this.submitting = true;
      createBtn.disabled = true;
      try {
        const targetPath = templateNotePath(this.selected, title);
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing instanceof TFile && isDailyLikeTemplateType(this.selected.type)) {
          new Notice(`已打开已有笔记：${existing.path}`, 4000);
          this.close();
          this.onCreated();
          const leaf = this.app.workspace.getLeaf("tab");
          await leaf.openFile(existing);
          await finishTemplaterFile(this.app, existing);
          return;
        }
        const created = await createNoteFromScenarioTemplate(this.app, this.selected, title);
        if (!created) throw new Error("创建笔记失败");
        new Notice(`已创建到 ${created.path}`, 5000);
        this.close();
        this.onCreated();
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(created);
        await finishTemplaterFile(this.app, created);
      } catch (err) {
        createBtn.disabled = false;
        this.submitting = false;
        errorEl.setText(err instanceof Error ? err.message : "创建笔记失败");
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
    this.selectControl = templateSelect;
    window.setTimeout(() => {
      titleInput.focus();
      titleInput.select();
    }, 0);
  }

  onClose(): void {
    this.selectControl?.destroy();
    this.selectControl = null;
    this.contentEl.empty();
  }
}