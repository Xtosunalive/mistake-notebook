import { App, Modal, Notice, TFile, TFolder, normalizePath } from "obsidian";
import type { JDashboardSettings } from "../../../types";
import type { ProjectTaskStats } from "../../../utils/project";
import { formatEstimateMinutes, todayString } from "../engine";
import {
  computeReviewMetrics,
  dateKeyOf,
  formatSigned,
  renderReviewMarkdown,
  reviewRangeLabel,
  type ReviewMetrics,
  type ReviewRange,
} from "../review";
import type { TalosTasksDocument } from "../types";

export function resolveReviewFolder(settings: JDashboardSettings): string {
  const custom = String(settings.reviewFolder ?? "").trim();
  if (custom) return normalizePath(custom);
  const daily = String(settings.dailyNoteFolder ?? "").trim();
  return normalizePath(daily ? `${daily}/复盘` : "复盘");
}

async function ensureFolder(app: App, folder: string): Promise<void> {
  const existing = app.vault.getAbstractFileByPath(folder);
  if (existing instanceof TFolder) return;
  if (existing) throw new Error(`目标路径不是文件夹：${folder}`);
  const adapter = app.vault.adapter as unknown as {
    exists?: (path: string) => Promise<boolean>;
    mkdir?: (path: string) => Promise<void>;
  };
  const segments = folder.split("/").filter(Boolean);
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    if (app.vault.getAbstractFileByPath(current)) continue;
    try {
      await app.vault.createFolder(current);
    } catch (err) {
      // 兜底：直接用适配器建目录，避免索引尚未注册导致的创建失败
      try {
        if (adapter.mkdir) await adapter.mkdir(current);
      } catch {
        /* ignore */
      }
      const existsOnDisk = adapter.exists ? await adapter.exists(current).catch(() => false) : false;
      if (!app.vault.getAbstractFileByPath(current) && !existsOnDisk) throw err;
    }
  }
}

async function uniqueReviewPath(app: App, folder: string, base: string): Promise<string> {
  for (let index = 1; index < 100; index += 1) {
    const name = index === 1 ? `${base}.md` : `${base}-${index}.md`;
    const path = folder ? `${folder}/${name}` : name;
    if (!app.vault.getAbstractFileByPath(path)) return path;
  }
  return `${folder ? `${folder}/` : ""}${base}-${Date.now()}.md`;
}

/** 生成复盘笔记弹窗：选择本周/本月、存放文件夹，预览指标后写入 Markdown */
export class ReviewModal extends Modal {
  private taskDoc: TalosTasksDocument;
  private projectStats: Map<string, ProjectTaskStats>;
  private settings: JDashboardSettings;
  private range: ReviewRange;
  private onGenerated?: (file: TFile) => void;

  constructor(
    app: App,
    doc: TalosTasksDocument,
    projectStats: Map<string, ProjectTaskStats>,
    settings: JDashboardSettings,
    opts?: { range?: ReviewRange; onGenerated?: (file: TFile) => void },
  ) {
    super(app);
    this.taskDoc = doc;
    this.projectStats = projectStats;
    this.settings = settings;
    this.range = opts?.range ?? "week";
    this.onGenerated = opts?.onGenerated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("生成复盘笔记");
    contentEl.addClass("jd-review-modal");

    const intro = contentEl.createDiv({
      cls: "jd-review-intro",
      text: "把这段时间的任务完成情况、项目推进和当前体检整理成一篇 Markdown，末尾附复盘随记三问。",
    });
    intro.setAttribute("aria-hidden", "false");

    const rangeRow = contentEl.createDiv({ cls: "jd-review-range", attr: { role: "group", "aria-label": "复盘范围" } });
    const buttons: Array<{ range: ReviewRange; el: HTMLButtonElement }> = [];
    for (const range of ["week", "month"] as ReviewRange[]) {
      const btn = rangeRow.createEl("button", {
        cls: "jd-review-range-btn",
        text: reviewRangeLabel(range),
        attr: { type: "button", "aria-pressed": String(this.range === range) },
      });
      btn.addEventListener("click", () => {
        this.range = range;
        for (const item of buttons) item.el.setAttribute("aria-pressed", String(item.range === range));
        this.renderPreview(previewEl);
      });
      buttons.push({ range, el: btn });
    }

    const folderField = contentEl.createDiv({ cls: "jd-create-field" });
    folderField.createEl("label", { text: "存放文件夹", attr: { for: "jd-review-folder" } });
    const folderInput = folderField.createEl("input", {
      cls: "jd-create-input",
      attr: { id: "jd-review-folder", type: "text", placeholder: resolveReviewFolder(this.settings) },
    });
    folderInput.value = resolveReviewFolder(this.settings);

    const previewEl = contentEl.createDiv({ cls: "jd-review-preview", attr: { "aria-live": "polite" } });
    this.renderPreview(previewEl);
    const errorEl = contentEl.createDiv({ cls: "jd-create-error", attr: { "aria-live": "assertive" } });

    const buttonsRow = contentEl.createDiv({ cls: "modal-button-container" });
    const cancelBtn = buttonsRow.createEl("button", { cls: "jd-btn", text: "取消", attr: { type: "button" } });
    cancelBtn.addEventListener("click", () => this.close());
    const generateBtn = buttonsRow.createEl("button", {
      cls: "mod-cta",
      text: "生成复盘笔记",
      attr: { type: "button" },
    });
    generateBtn.addEventListener("click", () => {
      if (generateBtn.disabled) return;
      const folder = normalizePath(folderInput.value.trim());
      if (!folder) {
        new Notice("请填写存放文件夹");
        return;
      }
      generateBtn.disabled = true;
      errorEl.setText("");
      void this.generateAndOpen(folder)
        .then((result) => {
          new Notice(
            result.opened ? `已生成并打开复盘笔记：${result.path}` : `已生成复盘笔记：${result.path}（打开失败，请手动打开）`,
            6000,
          );
          if (result.file) this.onGenerated?.(result.file);
          this.close();
        })
        .catch((err) => {
          generateBtn.disabled = false;
          const message = err instanceof Error ? err.message : String(err);
          const detail = err instanceof Error ? err.stack || err.message : String(err);
          void (this.app.vault.adapter as unknown as { write?: (path: string, data: string) => Promise<void> })
            .write?.(".j-dashboard/review-error.log", `${new Date().toISOString()}\n${detail}`)
            .catch(() => undefined);
          errorEl.setText(`生成失败：${message}`);
          new Notice(`生成失败：${message}`, 8000);
        });
    });

    window.setTimeout(() => folderInput.focus(), 0);
  }

  private renderPreview(el: HTMLElement): void {
    el.empty();
    const today = todayString();
    const metrics = computeReviewMetrics(this.taskDoc, this.projectStats, this.range, today);
    const title = el.createDiv({ cls: "jd-review-preview-title", text: `${metrics.from} ~ ${metrics.to}` });
    title.setAttribute("aria-hidden", "true");
    const rows: Array<[string, string]> = [
      ["完成任务", `${metrics.completedCount} 条`],
      ["活跃天数", `${metrics.activeDays} 天`],
      [
        "按期率",
        metrics.onTimeRate === null ? "—" : `${metrics.onTimeRate}%（逾期完成 ${metrics.overdueCompletedCount}）`,
      ],
      ["新增 vs 完成", `${metrics.createdCount} / ${metrics.completedCount}（净流 ${formatSigned(metrics.netFlow)}）`],
      [
        "预计用时",
        `已完成 ${formatEstimateMinutes(metrics.completedEstimateMinutes) || "0 分钟"} · 未完成 ${formatEstimateMinutes(metrics.pendingEstimateMinutes) || "0 分钟"}`,
      ],
      ["当前体检", `待处理 ${metrics.pendingTaskCount} · 逾期 ${metrics.overdueTaskCount} · 可结束项目 ${metrics.completableProjects.length}`],
    ];
    const list = el.createDiv({ cls: "jd-review-preview-rows" });
    for (const [label, value] of rows) {
      const row = list.createDiv({ cls: "jd-review-preview-row" });
      row.createSpan({ cls: "jd-review-preview-label", text: label });
      row.createSpan({ cls: "jd-review-preview-value", text: value });
    }
  }

  private async generateAndOpen(folder: string): Promise<{ path: string; file: TFile | null; opened: boolean }> {
    const { path, file } = await this.generate(folder);
    let opened = false;
    try {
      if (file) {
        const leaf = this.app.workspace.getLeaf("tab");
        await leaf.openFile(file);
      } else {
        await this.app.workspace.openLinkText(path, "", true);
      }
      opened = true;
    } catch {
      try {
        await this.app.workspace.openLinkText(path, "", false);
        opened = true;
      } catch {
        opened = false;
      }
    }
    return { path, file, opened };
  }

  private async generate(folder: string): Promise<{ path: string; file: TFile | null }> {
    const today = todayString();
    const metrics: ReviewMetrics = computeReviewMetrics(this.taskDoc, this.projectStats ?? new Map(), this.range, today);
    const now = new Date();
    const generatedAt = `${dateKeyOf(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const markdown = renderReviewMarkdown(metrics, generatedAt);
    await ensureFolder(this.app, folder);
    const path = await uniqueReviewPath(this.app, folder, `复盘-${metrics.from}_${metrics.to}`);
    let file: TFile | null = null;
    try {
      file = await this.app.vault.create(path, markdown);
    } catch (err) {
      // 兜底：直接写文件系统；即使索引暂未刷新，文件也已经落盘
      const adapter = this.app.vault.adapter as unknown as { write?: (p: string, data: string) => Promise<void> };
      if (!adapter.write) throw err;
      await adapter.write(path, markdown);
      window.setTimeout(() => {
        /* 等 Obsidian 文件监听刷新索引，不影响已生成结果 */
      }, 0);
      const created = this.app.vault.getAbstractFileByPath(path);
      if (created instanceof TFile) file = created;
    }
    return { path, file };
  }
}
