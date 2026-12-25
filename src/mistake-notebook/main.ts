import { Plugin, WorkspaceLeaf } from "obsidian";
import { MistakeNotebookStore } from "./adapters/store";
import { DEFAULT_DATA_FOLDER, DEFAULT_SETTINGS, LEGACY_DATA_FOLDER, VIEW_TYPE_MISTAKE_NOTEBOOK } from "./settings";
import { MistakeNotebookSettingTab } from "./settings-tab";
import type { MistakeNotebookSettings } from "./types";
import { MistakeNotebookView } from "./view";

export default class MistakeNotebookPlugin extends Plugin {
  settings: MistakeNotebookSettings = { ...DEFAULT_SETTINGS };
  store!: MistakeNotebookStore;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new MistakeNotebookStore(this.app, () => this.settings);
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
    this.settings = { ...next };
    await this.saveData(this.settings);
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
