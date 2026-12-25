import { App, Modal, Notice } from "obsidian";
import { isProjectFrontmatter } from "../../../utils/project";
import { formatEstimateMinutes, taskKey, validateDoneWhen } from "../engine";
import { TalosTaskService } from "../service";
import { TalosTask, TalosTaskInputSection } from "../types";
import { SearchableSelect, type SearchableOption } from "../../../ui/searchable-select";

export interface TalosTaskModalOptions {
  mode: "create" | "edit";
  /** 新建时默认分区；编辑时用于展示必填规则 */
  section?: TalosTaskInputSection;
  task?: TalosTask;
  /** 保存成功后的回调 */
  onSaved?: () => void;
  /** 编辑待办时从「升级为焦点任务」进入：保存后自动完成升级 */
  promoteOnSave?: boolean;
  /** 从编辑器选区 / 当前笔记新建时的预填信息 */
  prefill?: {
    title?: string;
    note?: string;
    /** 来源笔记路径（记录到任务 origin_path） */
    originPath?: string;
    /** 关联项目 / 笔记默认值（新建焦点任务时用） */
    targetPath?: string;
    /** 从笔记 / 选区新建待办时直接写入笔记标准复选框，而不是只进任务池 */
    writeToNote?: boolean;
  };
}

/** 新建 / 编辑任务池任务 */
export class TalosTaskModal extends Modal {
  private service: TalosTaskService;
  private opts: TalosTaskModalOptions;
  private submitting = false;
  private selectControls: SearchableSelect[] = [];

  constructor(app: App, service: TalosTaskService, opts: TalosTaskModalOptions) {
    super(app);
    this.service = service;
    this.opts = opts;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    const editing = this.opts.mode === "edit" && !!this.opts.task;
    const promoting = editing && this.opts.promoteOnSave === true;
    const initialSection: TalosTaskInputSection = this.opts.section ?? "active_focus";
    this.titleEl.setText(
      editing
        ? promoting
          ? "升级为焦点任务"
          : "编辑任务"
        : initialSection === "active_focus"
          ? "新建焦点任务"
          : "新建待办任务",
    );

    const titleField = contentEl.createDiv({ cls: "jd-create-field" });
    titleField.createEl("label", { text: "任务标题" });
    const titleInput = titleField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "任务标题", placeholder: "例如：整理本周复盘提纲" },
    });
    titleInput.value = this.opts.task
      ? String(this.opts.task.title ?? "")
      : String(this.opts.prefill?.title ?? "");

    let sectionSelect: SearchableSelect | null = null;
    if (!editing) {
      const sectionField = contentEl.createDiv({ cls: "jd-create-field" });
      sectionField.createEl("label", { text: "归属分区" });
      sectionSelect = new SearchableSelect(sectionField, {
        ariaLabel: "归属分区",
        placeholder: "输入分区名称搜索…",
        options: [
          { value: "active_focus", label: "焦点任务（需完成标准）" },
          { value: "todo", label: "待办（完成标准可选）" },
        ],
        initialValue: initialSection,
      });
      this.selectControls.push(sectionSelect);
    }

    const targetField = contentEl.createDiv({ cls: "jd-create-field" });
    const targetLabel = targetField.createEl("label", { text: "关联项目 / 笔记（必填）" });
    const targetOptions: SearchableOption[] = this.listTargetNotes().map((target) => ({
      value: target.path,
      label: target.label.replace(/^(项目|笔记)：/, ""),
      hint: target.path,
      group: target.label.startsWith("项目：") ? "项目" : "笔记",
    }));
    const targetSelect = new SearchableSelect(targetField, {
      ariaLabel: "关联项目或笔记",
      placeholder: "输入笔记名称或路径搜索…",
      emptyText: "没有匹配的项目或笔记",
      options: targetOptions,
      initialValue: String(this.opts.task?.source_path ?? this.opts.prefill?.targetPath ?? "").trim(),
    });
    this.selectControls.push(targetSelect);
    const doneField = contentEl.createDiv({ cls: "jd-create-field" });
    const doneLabel = doneField.createEl("label", { text: "完成标准（done_when）" });
    const doneInput = doneField.createEl("textarea", {
      cls: "jd-create-input jd-talos-done-input",
      attr: {
        rows: "2",
        "aria-label": "完成标准",
        placeholder: "写清楚怎样算做完，例如：写完 3 条要点并发给合作方确认",
      },
    });
    doneInput.value = this.opts.task ? String(this.opts.task.done_when ?? "") : "";
    const doneHint = doneField.createDiv({ cls: "jd-talos-field-hint" });

    const dateRow = contentEl.createDiv({ cls: "jd-create-field-row" });
    const priorityField = dateRow.createDiv({ cls: "jd-create-field" });
    priorityField.createEl("label", { text: "优先级" });
    const prioritySelect = new SearchableSelect(priorityField, {
      ariaLabel: "优先级",
      placeholder: "输入优先级搜索…",
      options: [
        { value: "red", label: "高（红）" },
        { value: "yellow", label: "中（黄）" },
        { value: "green", label: "低（绿）" },
      ],
      initialValue: normalizePriority(this.opts.task?.priority),
    });
    this.selectControls.push(prioritySelect);

    const deadlineField = dateRow.createDiv({ cls: "jd-create-field" });
    deadlineField.createEl("label", { text: "截止 / 顺延日期（可选）" });
    const deadlineInput = deadlineField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "date", "aria-label": "截止日期" },
    });
    deadlineInput.value = this.opts.task ? String(this.opts.task.deadline ?? "") : "";

    const extraRow = contentEl.createDiv({ cls: "jd-create-field-row" });
    const estimateField = extraRow.createDiv({ cls: "jd-create-field" });
    estimateField.createEl("label", { text: "预计用时（分钟，可选）" });
    const estimateInput = estimateField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "number", min: "1", step: "5", inputmode: "numeric", "aria-label": "预计用时（分钟）", placeholder: "例如：30" },
    });
    estimateInput.value =
      this.opts.task && Number(this.opts.task.estimate_minutes) > 0 ? String(this.opts.task.estimate_minutes) : "";
    const tagsField = extraRow.createDiv({ cls: "jd-create-field" });
    tagsField.createEl("label", { text: "标签（可选）" });
    const tagsInput = tagsField.createEl("input", {
      cls: "jd-create-input",
      attr: { type: "text", "aria-label": "标签", placeholder: "用空格分隔，不需要写 #" },
    });
    tagsInput.value = Array.isArray(this.opts.task?.tags) ? this.opts.task.tags.join(" ") : "";

    const noteField = contentEl.createDiv({ cls: "jd-create-field" });
    noteField.createEl("label", { text: "备注（可选）" });
    const noteInput = noteField.createEl("textarea", {
      cls: "jd-create-input",
      attr: { rows: "2", "aria-label": "备注", placeholder: "补充背景、卡点或下一步提示" },
    });
    noteInput.value = this.opts.task
      ? String(this.opts.task.note ?? "")
      : String(this.opts.prefill?.note ?? "");

    const errorEl = contentEl.createDiv({ cls: "jd-create-error" });

    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttons.createEl("button", { text: "取消" });
    const saveBtn = buttons.createEl("button", {
      cls: "mod-cta",
      text: editing ? (promoting ? "保存并升级" : "保存") : "创建任务",
    });

    const currentSection = (): TalosTaskInputSection => {
      if (editing) return promoting ? "active_focus" : this.opts.section ?? "active_focus";
      return sectionSelect?.value === "todo" ? "todo" : "active_focus";
    };

    const isEditingVaultFocus = editing && !promoting && !!this.opts.task?.source_path;
    const writeTodoToNote = (): boolean => !editing && !promoting && this.opts.prefill?.writeToNote === true;
    const needsTarget = (focus: boolean): boolean =>
      promoting || (!editing && focus) || isEditingVaultFocus || (writeTodoToNote() && !focus);
    const isVaultBacked = editing && !!this.opts.task?.source_path;
    const syncSectionHint = () => {
      const focus = currentSection() === "active_focus";
      const needTarget = needsTarget(focus);
      targetField.toggle(needTarget);
      const supportsExtra =
        !promoting && !isVaultBacked && (editing || (currentSection() === "todo" && !this.opts.prefill?.writeToNote));
      extraRow.toggle(supportsExtra);
      targetLabel.setText(writeTodoToNote() && !focus ? "写入笔记（必填）" : "关联项目 / 笔记（必填）");
      const doneRequired = focus && !isEditingVaultFocus;
      doneLabel.setText(doneRequired ? "完成标准（done_when，必填）" : "完成标准（done_when，可选）");
      doneHint.setText(
        doneRequired
          ? "焦点任务必须有客观可验证的完成标准，不能填「待定」「完成」等模糊词。"
          : focus
            ? "这是笔记里已有的焦点任务，完成标准可稍后补充。"
            : "放入待办区时可以先留空，升级为焦点任务前会要求补齐。",
      );
    };
    syncSectionHint();
    sectionSelect?.onChange(() => {
      errorEl.setText("");
      syncSectionHint();
    });

    for (const el of [titleInput, doneInput, deadlineInput, estimateInput, tagsInput, noteInput]) {
      el.addEventListener("input", () => errorEl.setText(""));
      el.addEventListener("change", () => errorEl.setText(""));
    }
    prioritySelect.onChange(() => errorEl.setText(""));
    targetSelect.onChange(() => errorEl.setText(""));

    const submit = async () => {
      if (this.submitting) return;
      const title = titleInput.value.replace(/\s+/g, " ").trim();
      if (!title) {
        errorEl.setText("请输入任务标题");
        titleInput.focus();
        return;
      }
      const section = currentSection();
      const needTarget = needsTarget(section === "active_focus");
      const targetPath = targetSelect.value.trim();
      if (needTarget && !targetPath) {
        errorEl.setText(this.opts.prefill?.writeToNote && section === "todo" ? "请选择要写入的笔记" : "请选择关联的项目或笔记");
        targetSelect.focus();
        return;
      }
      const doneRequired = section === "active_focus" && !isEditingVaultFocus;
      let doneWhen = doneInput.value.trim();
      try {
        doneWhen = validateDoneWhen(doneWhen, doneRequired);
      } catch (err) {
        errorEl.setText(errorMessage(err));
        doneInput.focus();
        return;
      }
      const deadline = deadlineInput.value.trim();
      const note = noteInput.value.trim();
      const priority = normalizePriority(prioritySelect.value);
      const includeExtra = !promoting && !isVaultBacked && (editing || section === "todo");
      const estimateRaw = estimateInput.value.trim();
      const estimateNumber = Number(estimateRaw);
      const estimateMinutes = includeExtra && estimateRaw && Number.isFinite(estimateNumber) && estimateNumber > 0
        ? Math.round(estimateNumber)
        : null;
      const tags = includeExtra
        ? tagsInput.value
            .split(/[\s,，]+/)
            .map((tag) => tag.trim().replace(/^#+/, ""))
            .filter((tag, index, list) => tag && list.indexOf(tag) === index)
        : [];

      this.submitting = true;
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        if (editing && this.opts.task) {
          const key = String(this.opts.task.id || this.opts.task.title || "").trim();
          const updated = await this.service.updateTask(
            key,
            {
              title,
              priority,
              done_when: doneWhen,
              deadline,
              note,
              ...(includeExtra
                ? { estimate_minutes: estimateMinutes, tags }
                : {}),
            },
            isEditingVaultFocus ? targetPath : undefined,
          );
          if (promoting) {
            await this.service.promoteTask(taskKey(updated), targetPath);
            new Notice(`已升级为焦点任务并写入：${targetPath}`);
          } else {
            new Notice(`已更新：${title}`);
          }
        } else if (section === "active_focus") {
          await this.service.addFocusTaskToFile({
            title,
            section: "active_focus",
            priority,
            done_when: doneWhen,
            deadline,
            note,
            source: "vault",
            targetPath,
          });
          new Notice(`已创建焦点任务并写入：${targetPath}`);
        } else if (this.opts.prefill?.writeToNote) {
          await this.service.addTodoTaskToFile({
            title,
            section: "todo",
            priority,
            done_when: doneWhen,
            deadline,
            note,
            source: "vault",
            targetPath,
          });
          new Notice(`已创建待办并写入：${targetPath}`);
        } else {
          await this.service.addTask({
            title,
            section,
            priority,
            done_when: doneWhen,
            deadline,
            note,
            source: "j-dashboard",
            ...(estimateMinutes !== null ? { estimate_minutes: estimateMinutes } : {}),
            ...(tags.length > 0 ? { tags } : {}),
            ...(this.opts.prefill?.originPath ? { origin_path: this.opts.prefill.originPath } : {}),
          });
          new Notice(`已创建待办：${title}`);
        }
        this.close();
        this.opts.onSaved?.();
      } catch (err) {
        this.submitting = false;
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        errorEl.setText(`保存失败：${errorMessage(err)}`);
      }
    };

    cancelBtn.addEventListener("click", () => this.close());
    saveBtn.addEventListener("click", () => void submit());
    titleInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submit();
      }
    });
    window.setTimeout(() => titleInput.focus(), 0);
  }

  /** 可选择的任务归属笔记：项目笔记优先，其次其他 Markdown 笔记 */
  private listTargetNotes(): Array<{ path: string; label: string }> {
    const files = this.app.vault.getMarkdownFiles().filter((file) => {
      if (file.path.startsWith("attachments/")) return false;
      return !/(^|\/)(07-模板|05-归档)(\/|$)/.test(file.path);
    });
    const projects: Array<{ path: string; label: string }> = [];
    const notes: Array<{ path: string; label: string }> = [];
    for (const file of files.sort((a, b) => a.path.localeCompare(b.path))) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter as Record<string, unknown> | undefined;
      const label = file.path.replace(/\.md$/i, "");
      if (isProjectFrontmatter(fm)) projects.push({ path: file.path, label: `项目：${label}` });
      else notes.push({ path: file.path, label: `笔记：${label}` });
    }
    return [...projects, ...notes];
  }

  onClose(): void {
    for (const control of this.selectControls) control.destroy();
    this.selectControls = [];
    this.contentEl.empty();
  }
}

/** 已完成任务只读详情：查看快捷记录/任务池产生的元数据 */
export class TalosTaskDetailModal extends Modal {
  private task: TalosTask;

  constructor(app: App, task: TalosTask) {
    super(app);
    this.task = task;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("任务详情");
    const task = this.task;
    const status = String(task.status ?? "").trim().toLowerCase();
    const statusLabel =
      status === "completed" || status === "done"
        ? "已完成"
        : status === "pending"
          ? "待办"
          : status === "deferred"
            ? "已顺延"
            : status === "active"
              ? "焦点进行中"
              : status || "已完成";

    const rows: Array<[string, string]> = [
      ["任务标题", String(task.title ?? "").trim()],
      ["状态", statusLabel],
      ["完成标准", String(task.done_when ?? "").trim() || "未填写"],
      ["优先级", detailPriorityLabel(task.priority)],
      ["截止 / 顺延日期", String(task.deadline ?? "").trim() || "未设置"],
      ["预计用时", formatEstimateMinutes(task.estimate_minutes) || "未设置"],
      ["标签", Array.isArray(task.tags) && task.tags.length > 0 ? task.tags.map((tag) => `#${tag}`).join(" ") : "无"],
      ["来源笔记", String(task.origin_path ?? "").trim() || "无"],
      ["创建时间", String(task.created_at ?? "").trim() || "未知"],
      ["完成时间", String(task.completed_at ?? "").trim() || "未知"],
      ["来源", detailSourceLabel(task.source)],
      ["关联笔记", String(task.source_path ?? "").trim() || "无"],
      ["备注", String(task.note ?? "").trim() || "无"],
      ["任务 ID", String(task.id ?? "").trim() || "—"],
    ];
    const list = contentEl.createDiv({ cls: "jd-talos-detail-list" });
    for (const [label, value] of rows) {
      if ((label === "备注" || label === "关联笔记" || label === "来源笔记") && value === "无") continue;
      if (label === "标签" && value === "无") continue;
      if (label === "任务 ID" && value === "—") continue;
      const row = list.createDiv({ cls: "jd-talos-detail-row" });
      row.createDiv({ cls: "jd-talos-detail-label", text: label });
      row.createDiv({ cls: "jd-talos-detail-value", text: value });
    }
    const buttons = contentEl.createDiv({ cls: "modal-button-container" });
    const closeBtn = buttons.createEl("button", { cls: "mod-cta", text: "关闭" });
    closeBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function detailPriorityLabel(raw: unknown): string {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "red" || value === "high" || value === "urgent" || value === "p0") return "高优先级";
  if (value === "yellow" || value === "amber" || value === "medium" || value === "mid" || value === "p1") return "中优先级";
  if (value === "green" || value === "low" || value === "p2") return "低优先级";
  return value || "未设置";
}

function detailSourceLabel(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "未知";
  if (value === "vault") return "笔记任务";
  if (value === "quick-capture") return "快速记录";
  if (value === "j-dashboard") return "仪表盘";
  if (value === "cli") return "命令行";
  return value;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function normalizePriority(value: unknown): "red" | "yellow" | "green" {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "yellow" || v === "amber" || v === "medium" || v === "mid") return "yellow";
  if (v === "green" || v === "low") return "green";
  return "red";
}
