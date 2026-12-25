import { Plugin, WorkspaceLeaf } from "obsidian";
import { MistakeNotebookStore } from "./adapters/store";
import { DEFAULT_SETTINGS, VIEW_TYPE_MISTAKE_NOTEBOOK } from "./settings";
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
    this.settings = Object.assign({}, DEFAULT_SETTINGS, (await this.loadData()) || {});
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
