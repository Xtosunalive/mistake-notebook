import { Notice, Plugin, TFile, WorkspaceLeaf, getLanguage } from "obsidian";
import { MistakeNotebookStore } from "./adapters/store";
import { normalizeLanguageSetting, setHostLanguage, setLanguageSetting, t } from "./i18n";
import { DEFAULT_SETTINGS, VIEW_TYPE_MISTAKE_NOTEBOOK, normalizeThemePreset, setCurrentThemePreset } from "./settings";
import { MistakeNotebookSettingTab } from "./settings-tab";
import type { MistakeNotebookSettings } from "./types";
import { ConfirmActionModal } from "./ui/modals";
import { hasClosedPracticeDrafts } from "./ui/practice-session";
import { registerPracticeLinks } from "./ui/practice-links";
import { MistakeNotebookView } from "./view";

export default class MistakeNotebookPlugin extends Plugin {
  settings: MistakeNotebookSettings = { ...DEFAULT_SETTINGS };
  store!: MistakeNotebookStore;

  onunload(): void {
    document.querySelectorAll<HTMLElement>(".mn-confirm-modal [data-cancel]")
      .forEach(button => button.click());
  }

  async onload(): Promise<void> {
    if (typeof getLanguage === "function") setHostLanguage(getLanguage());
    await this.loadSettings();
    this.store = new MistakeNotebookStore(this.app, () => this.settings, message => new Notice(message, 9000));
    registerPracticeLinks(this, this.store);
    this.registerDomEvent(window, "beforeunload", event => {
      if (hasClosedPracticeDrafts(this.store)) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      if (file instanceof TFile && !oldPath.toLowerCase().endsWith(".md")) return;
      void this.store.renamePaperPath(oldPath, file.path).catch(error => new Notice(String(error)));
    }));
    this.registerEvent(this.app.vault.on("delete", file => {
      const path = file.path;
      if (this.store.isUndoingImportPath(path)) return;
      const paper = this.store.snapshot.papers.find(item => item.path === path);
      if (!paper) return;
      const folder = this.store.dataFolder;
      new ConfirmActionModal(this.app, t("清理已删除的原卷？"),
        t("找不到「{title}」。可先在数据文件页复制备份。清理将移除卷子和仅属于这份卷子的题目；作答历史会保留，可在数据文件页清理。若正在同步或移动，请取消。", { title: paper.title }),
        t("清理卷子"), (pruneOrphans) => {
          if (this.store.dataFolder !== folder) return;
          return this.store.removeDeletedPaper(path, paper.id, this.manifest.version, Boolean(pruneOrphans));
        }, true, {
          label: t("同时清理仅属于这份卷子的历史作答（清空学习分析中的残留记录）"),
          checked: true,
        }).open();
    }));
    this.registerView(VIEW_TYPE_MISTAKE_NOTEBOOK, (leaf) => new MistakeNotebookView(leaf, this.store, this.manifest.version));

    this.addRibbonIcon("book-open-check", t("打开错题本"), () => void this.activateView());
    this.addCommand({
      id: "open-mistake-notebook",
      name: t("打开错题本（主标签页）"),
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "open-mistake-notebook-sidebar",
      name: t("打开错题本（侧边栏）"),
      callback: () => void this.activateView(true),
    });
    // 命令面板直接进入今日复习，不必先进首页再点按钮。
    this.addCommand({
      id: "start-review",
      name: t("开始今日复习"),
      callback: () => void this.openReview(),
    });
    // 界面不再放刷新按钮，重新读取留给命令面板与快捷键。
    this.addCommand({
      id: "refresh-mistake-notebook",
      name: t("刷新错题本数据"),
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
    this.settings = { ...DEFAULT_SETTINGS, ...saved };
    // 旧数据可能缺 themePreset / language 或存了非法值，加载时统一校验回落。
    this.settings.themePreset = setCurrentThemePreset(this.settings.themePreset);
    this.settings.language = setLanguageSetting(this.settings.language);
  }

  async updateSettings(next: MistakeNotebookSettings): Promise<void> {
    const dataFolderChanged = next.dataFolder !== this.settings.dataFolder;
    const themePreset = normalizeThemePreset(next.themePreset);
    const themeChanged = themePreset !== this.settings.themePreset;
    const language = normalizeLanguageSetting(next.language);
    const languageChanged = language !== normalizeLanguageSetting(this.settings.language);
    next = { ...next, themePreset, language };
    await this.store.changeSettings(async () => {
      await this.saveData(next);
      this.settings = { ...next };
    });
    setCurrentThemePreset(themePreset);
    setLanguageSetting(language);
    if (themeChanged) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
        if (leaf.view instanceof MistakeNotebookView) leaf.view.applyThemePreset();
      }
    }
    if (dataFolderChanged) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
        if (leaf.view instanceof MistakeNotebookView) await leaf.view.reload();
      }
    } else if (languageChanged) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MISTAKE_NOTEBOOK)) {
        if (leaf.view instanceof MistakeNotebookView) leaf.view.applyLanguage();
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
