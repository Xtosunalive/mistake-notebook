import { Notice, type App } from "obsidian";
import { t } from "../i18n";
import { ConfirmActionModal } from "./modals";
import { actionButton, dataTable } from "./components";
import type { MistakeNotebookStore } from "../adapters/store";
import {
  isActionableBackupPlan,
  labelForBackupKey,
  type BackupEntityKey,
  type BackupEnvelope,
  type BackupImportPlan,
  type BackupImportResult,
} from "../domain/backup";
import { escapeHtml, formatTime } from "../utils";

interface BackupPanelOptions {
  version?: string;
  reload: () => Promise<void>;
}

export class BackupPanel {
  private busy: "export" | "preview" | "import" | null = null;
  private raw = "";
  private fileName = "";
  private plan: BackupImportPlan | null = null;
  private exportResult: BackupEnvelope | null = null;
  private importResult: BackupImportResult | null = null;
  private error = "";
  private host: ParentNode | null = null;

  constructor(
    private readonly app: App,
    private readonly store: MistakeNotebookStore,
    private readonly options: BackupPanelOptions,
  ) {}

  clearImport(): void {
    this.busy = null;
    this.raw = "";
    this.fileName = "";
    this.plan = null;
    this.error = "";
  }

  renderTo(container: ParentNode): void {
    this.host = container;
    const host = container.querySelector<HTMLElement>("[data-backup-panel]");
    if (!host) return;
    host.innerHTML = this.html();
    this.bind(host);
  }

  private html(): string {
    const state = this.store.snapshot;
    const disabled = this.busy ? " disabled" : "";
    const status = this.statusText();
    const planTable = this.plan ? this.planHtml(this.plan) : "";
    const confirmButton = this.plan && isActionableBackupPlan(this.plan)
      ? actionButton({
          label: this.busy === "import" ? "正在导回…" : "确认导回",
          variant: "primary",
          size: "sm",
          attrs: `id="mn-backup-confirm"${this.busy ? " disabled" : ""}`,
        })
      : "";
    return `<div class="mn-backup">
      <p class="mn-vault-summary" role="status" data-backup-status>${status}</p>
      <div class="mn-backup-actions">
        ${actionButton({
          label: this.busy === "export" ? "正在导出…" : "导出完整备份",
          icon: "download",
          size: "sm",
          attrs: `id="mn-backup-export"${disabled}`,
        })}
        <label class="mn-button mn-subtle mn-button-sm mn-backup-file-button">
          <span>${escapeHtml(t("选择备份文件"))}</span>
          <input class="mn-backup-file-input" id="mn-backup-file" type="file" accept=".json,application/json,.md,.txt"${this.busy ? " disabled" : ""}>
        </label>
        ${this.raw && this.plan ? actionButton({
          label: this.busy === "preview" ? "正在预检…" : "重新预检",
          variant: "subtle",
          size: "sm",
          attrs: `id="mn-backup-recheck"${this.busy ? " disabled" : ""}`,
        }) : ""}
        ${confirmButton}
      </div>
      ${this.plan ? `<div class="mn-backup-meta"><strong>${escapeHtml(t("备份文件："))}</strong>${escapeHtml(this.fileName || t("已选内容"))}<br><strong>${escapeHtml(t("格式："))}</strong>${this.plan.valid ? `v${this.plan.formatVersion}${this.plan.sourceVersion ? escapeHtml(t("，源版本 {version}", { version: this.plan.sourceVersion })) : ""}` : escapeHtml(t("无效"))}　<strong>${escapeHtml(t("导出时间："))}</strong>${this.plan.valid ? escapeHtml(formatTime(this.plan.exportedAt)) : escapeHtml(t("无效"))}</div>` : ""}
      ${planTable}
    </div>`;
  }

  private statusText(): string {
    if (this.error) return `<span class="mn-backup-error"><strong>${escapeHtml(t("备份预检失败："))}</strong>${escapeHtml(this.error)} ${escapeHtml(this.raw ? t("可重新预检或另选文件。") : t("请另选 JSON 备份文件。"))}</span>`;
    if (this.busy === "export") return escapeHtml(t("正在打包当前库和 Markdown 资产…"));
    if (this.busy === "preview") return escapeHtml(t("正在核对备份与当前库…"));
    if (this.busy === "import") return escapeHtml(t("正在按预检结果导回…"));
    if (this.importResult) {
      return `<strong>${escapeHtml(t("导回完成："))}</strong>${escapeHtml(t("{added} 条数据，{assets} 个资产；{conflicts} 处冲突未覆盖，{invalid} 条无效未导入。", {
        added: this.importResult.added,
        assets: this.importResult.assetsCreated,
        conflicts: this.importResult.conflicts,
        invalid: this.importResult.invalid,
      }))}`;
    }
    if (this.exportResult) {
      const missing = this.exportResult.assets.filter((asset) => asset.content === null).length;
      const assetsText = missing > 0
        ? t("{present} 个 Markdown 资产，另有 {missing} 个文件缺失或无法核对", { present: this.exportResult.counts.assets - missing, missing })
        : t("{count} 个 Markdown 资产", { count: this.exportResult.counts.assets });
      const version = this.exportResult.source_version ? t("，源版本 {version}", { version: this.exportResult.source_version }) : "";
      return `<strong>${escapeHtml(t("备份已下载："))}</strong>${escapeHtml(t("{papers} 份卷子，{questions} 道题目，{attempts} 条作答，{assets}；导出时间 {time}{version}。", {
        papers: this.exportResult.counts.papers,
        questions: this.exportResult.counts.questions,
        attempts: this.exportResult.counts.attempts,
        assets: assetsText,
        time: formatTime(this.exportResult.exported_at),
        version,
      }))}`;
    }
    if (this.plan) {
      return escapeHtml(isActionableBackupPlan(this.plan)
        ? t("预检完成。确认前请核对下方新增与冲突。")
        : t("预检完成，但当前库已包含这份备份，或没有可安全新增的内容。"));
    }
    return escapeHtml(t("完整备份包含登记数据、作答流水与 Markdown 原卷；导回只新增，不覆盖冲突。"));
  }

  private planHtml(plan: BackupImportPlan): string {
    const rows = Object.entries(plan.counts).map(([key, value]) => ({
      label: escapeHtml(labelForBackupKey(key as BackupEntityKey | "assets")),
      added: String(value.added),
      unchanged: String(value.unchanged),
      conflicts: String(value.conflicts),
      invalid: String(value.invalid),
    }));
    const messages = plan.messages.map(message => `<p class="mn-backup-message">${escapeHtml(message)}</p>`).join("");
    return `${messages}<div class="mn-backup-plan">${dataTable({
      columns: [
        { key: "label", label: "对象", nowrap: true },
        { key: "added", label: "新增", align: "right", nowrap: true },
        { key: "unchanged", label: "相同", align: "right", nowrap: true },
        { key: "conflicts", label: "冲突", align: "right", nowrap: true },
        { key: "invalid", label: "无效", align: "right", nowrap: true },
      ],
      rows,
      empty: "备份为空",
    })}</div>`;
  }

  private bind(host: HTMLElement): void {
    host.querySelector("#mn-backup-export")?.addEventListener("click", () => void this.exportBackup());
    host.querySelector<HTMLInputElement>("#mn-backup-file")?.addEventListener("change", (event) => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (file) void this.previewFile(file);
    });
    host.querySelector("#mn-backup-recheck")?.addEventListener("click", () => void this.previewRaw());
    host.querySelector("#mn-backup-confirm")?.addEventListener("click", () => this.confirmImport());
  }

  private sync(): void {
    if (this.host) this.renderTo(this.host);
  }

  private async exportBackup(): Promise<void> {
    if (this.busy) return;
    this.busy = "export";
    this.importResult = null;
    this.error = "";
    this.sync();
    try {
      const backup = await this.store.createBackup(this.options.version);
      const filename = `mistake-notebook-backup-${backup.exported_at.replace(/[:.]/g, "-")}.json`;
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      URL.revokeObjectURL(url);
      this.exportResult = backup;
      const missing = backup.assets.filter((asset) => asset.content === null).length;
      new Notice(missing > 0
        ? t("已导出备份（{missing} 个文件缺失或无法核对）：{filename}", { missing, filename })
        : t("已导出完整备份：{filename}", { filename }));
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
      new Notice(t("备份导出失败：{error}", { error: this.error }), 8000);
    } finally {
      this.busy = null;
      this.sync();
    }
  }

  private async previewFile(file: File): Promise<void> {
    if (this.busy) return;
    this.busy = "preview";
    this.fileName = file.name;
    this.error = "";
    this.sync();
    try {
      this.raw = await file.text();
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error);
    }
    this.busy = null;
    await this.previewRaw();
  }

  private async previewRaw(): Promise<void> {
    if (this.busy || !this.raw) return;
    this.busy = "preview";
    this.importResult = null;
    this.exportResult = null;
    this.sync();
    try {
      this.plan = await this.store.previewBackupImport(this.raw);
      this.error = this.plan.valid ? "" : this.plan.error || t("备份无法导入");
    } catch (error) {
      this.plan = null;
      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      this.busy = null;
      this.sync();
    }
  }

  private confirmImport(): void {
    if (this.busy || !this.plan || !isActionableBackupPlan(this.plan)) return;
    const confirmedPlan = this.plan;
    const raw = this.raw;
    const totals = this.safeTotals(this.plan);
    new ConfirmActionModal(
      this.app,
      "导回这份备份？",
      t("将按预检新增 {data} 条数据和 {assets} 个 Markdown 资产；{conflicts} 处复习设置冲突不覆盖，其余冲突保持当前内容不变。导入前请确认已另存这份备份文件。", {
        data: totals.data,
        assets: totals.assets,
        conflicts: this.plan.counts.config.conflicts,
      }),
      "导回备份",
      async () => {
        await this.importRaw(raw, confirmedPlan);
      },
      true,
    ).open();
  }

  private safeTotals(plan: BackupImportPlan): { data: number; assets: number } {
    const keys: BackupEntityKey[] = ["papers", "questions", "paper_links", "cards", "attempts", "rounds", "topics", "notes", "causes", "practice_packages", "pending_reviews", "deletion_records", "undone_imports"];
    return {
      data: keys.reduce((total, key) => total + plan.counts[key].added, 0),
      assets: plan.counts.assets.added,
    };
  }

  private async importRaw(raw: string, confirmed: BackupImportPlan): Promise<void> {
    if (this.busy || !raw || confirmed !== this.plan || raw !== this.raw) return;
    this.busy = "import";
    this.sync();
    try {
      this.importResult = await this.store.importBackup(raw, confirmed);
      this.clearImport();
      new Notice(t("已导回备份：{added} 条数据，{assets} 个资产", {
        added: this.importResult.added,
        assets: this.importResult.assetsCreated,
      }), 8000);
      await this.options.reload();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.error = message;
      new Notice(t("备份导回失败：{error}", { error: message }), 9000);
      // 预检证据过期或导入失败：清除旧可执行计划，保留原输入并重新预检展示最新差异，不自动导入。
      this.plan = null;
      this.busy = null;
      await this.previewRaw();
      if (!this.error) this.error = message;
    } finally {
      this.busy = null;
      this.sync();
    }
  }
}
