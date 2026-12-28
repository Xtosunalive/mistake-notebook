import { Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { MistakeNotebookStore } from "./adapters/store";
import { DEFAULT_DATA_FOLDER, DEFAULT_SETTINGS, LEGACY_DATA_FOLDER, VIEW_TYPE_MISTAKE_NOTEBOOK, normalizeThemePreset, setCurrentThemePreset } from "./settings";
import { MistakeNotebookSettingTab } from "./settings-tab";
import type { MistakeNotebookSettings } from "./types";
import { ConfirmActionModal } from "./ui/modals";
import { MistakeNotebookView } from "./view";

export default class MistakeNotebookPlugin extends Plugin {
  settings: MistakeNotebookSettings = { ...DEFAULT_SETTINGS };
  store!: MistakeNotebookStore;

  onunload(): void {
    document.querySelectorAll<HTMLElement>(".mn-confirm-modal [data-cancel]")
      .forEach(button => button.click());
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new MistakeNotebookStore(this.app, () => this.settings, message => new Notice(message, 9000));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile && !oldPath.toLowerCase().endsWith(".md")) return;
      void this.store.renamePaperPath(oldPath, file.path).catch(error => new Notice(String(error)));
    }));
    this.registerEvent(this.app.vault.on("delete", file => {
      const path = file.path;
      const paper = this.store.snapshot.papers.find(item => item.path === path);
      if (!paper) return;
      const folder = this.store.dataFolder;
      new ConfirmActionModal(this.app, "清理已删除的原卷？",
        "找不到「" + paper.title + "」。清理将移除卷子和仅属于这份卷子的题目；作答历史会保留，可在数据文件页清理。若正在同步或移动，请取消。",
        "清理卷子", () => {
          if (this.store.dataFolder !== folder) return;
          void this.store.removeDeletedPaper(path, paper.id).catch(error => new Notice(String(error)));
        }, true).open();
    }));
    this.registerView(VIEW_TYPE_MISTAKE_NOTEBOOK, (leaf) => new MistakeNotebookView(leaf, this.store));

    this.addRibbonIcon("book-open-check", "打开错题本", () => void this.activateView());
    this.addCommand({
      id: "open-mistake-notebook",
      name: "打开错题本（主标签页）",
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "open-mistake-notebook-sidebar",
      name: "打开错题本（侧边栏）",
      callback: () => void this.activateView(true),
    });
    // 命令面板直接进入今日复习，不必先进首页再点按钮。
    this.addCommand({
      id: "start-review",
      name: "开始今日复习",
      callback: () => void this.openReview(),
    });
    // 界面不再放刷新按钮，重新读取留给命令面板与快捷键。
    this.addCommand({
      id: "refresh-mistake-notebook",
      name: "刷新错题本数据",
      callback: () => {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
          if (leaf.view instanceof MistakeNotebookView) void leaf.view.reload(true);
        }
      },
    });
    this.addSettingTab(new MistakeNotebookSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      if (this.settings.openOnStartup) void this.activateView();
    });
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) || {};
    const usesLegacyDataFolder = saved.dataFolder === LEGACY_DATA_FOLDER;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, saved, usesLegacyDataFolder ? { dataFolder: DEFAULT_DATA_FOLDER } : {});
    // 旧数据可能缺 themePreset 或存了非法值，加载时统一校验回落。
    this.settings.themePreset = setCurrentThemePreset(this.settings.themePreset);
    if (usesLegacyDataFolder) {
      await this.migrateLegacyDataFolder();
      await this.saveData(this.settings);
    }
  }

  private async migrateLegacyDataFolder(): Promise<void> {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(LEGACY_DATA_FOLDER))) return;

    let current = "";
    for (const part of DEFAULT_DATA_FOLDER.split("/").filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      if (!(await adapter.exists(current))) await adapter.mkdir(current);
    }

    const legacyFiles = await adapter.list(LEGACY_DATA_FOLDER);
    for (const sourcePath of legacyFiles.files) {
      const fileName = sourcePath.slice(`${LEGACY_DATA_FOLDER}/`.length);
      const targetPath = `${DEFAULT_DATA_FOLDER}/${fileName}`;
      const source = await adapter.read(sourcePath);
      if (await adapter.exists(targetPath)) {
        const target = await adapter.read(targetPath);
        const normalizedTarget = target.trim();
        if (normalizedTarget && normalizedTarget !== "[]" && normalizedTarget !== "{}") continue;
      }
      await adapter.write(targetPath, source);
    }
  }

  async updateSettings(next: MistakeNotebookSettings): Promise<void> {
    const dataFolderChanged = next.dataFolder !== this.settings.dataFolder;
    const themePreset = normalizeThemePreset(next.themePreset);
    const themeChanged = themePreset !== this.settings.themePreset;
    next = { ...next, themePreset };
    await this.store.changeSettings(async () => {
      await this.saveData(next);
      this.settings = { ...next };
    });
    setCurrentThemePreset(themePreset);
    if (themeChanged) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
        if (leaf.view instanceof MistakeNotebookView) leaf.view.applyThemePreset();
      }
    }
    if (dataFolderChanged) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
        if (leaf.view instanceof MistakeNotebookView) await leaf.view.reload();
      }
    }
  }

  async openReview(): Promise<void> {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)[0];
    if (leaf?.view instanceof MistakeNotebookView) leaf.view.startReviewSession();
  }

  async openDataFiles(): Promise<void> {
    await this.activateView();
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)[0];
    if (leaf?.view instanceof MistakeNotebookView) leaf.view.openDataFiles();
  }

  async activateView(sidebar = false): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)[0];
    let leaf: WorkspaceLeaf | null = existing || null;
    if (!leaf && sidebar) leaf = this.app.workspace.getRightLeaf(false) || this.app.workspace.getRightLeaf(true);
    if (!leaf) leaf = this.app.workspace.getLeaf(true);
    if (!leaf) return;
    await leaf.setViewState({ type: VIEW_TYPE_MISTAKE_NOTEBOOK, active: true });
    this.app.workspace.revealLeaf(leaf);
  }
}
