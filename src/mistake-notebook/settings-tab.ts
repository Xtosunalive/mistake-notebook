import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { TopicConnectionModal } from "./ui/topic-connection";
import type MistakeNotebookPlugin from "./main";
import { cleanFolder } from "./utils";
import { DEFAULT_SETTINGS, THEME_PRESETS, normalizeThemePreset, themePresetLabel } from "./settings";
import { normalizeLanguageSetting, t } from "./i18n";

export class MistakeNotebookSettingTab extends PluginSettingTab {
  private plugin: MistakeNotebookPlugin;

  constructor(app: App, plugin: MistakeNotebookPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    const folders = { ...this.plugin.settings };
    containerEl.empty();

    new Setting(containerEl)
      .setName(t("语言"))
      .setDesc(t("跟随 Obsidian 界面语言，或手动指定插件显示语言。"))
      .addDropdown((dropdown) => {
        dropdown.addOption("auto", t("跟随 Obsidian"));
        dropdown.addOption("zh", "简体中文");
        dropdown.addOption("en", "English");
        dropdown.addOption("ko", "한국어");
        dropdown.setValue(normalizeLanguageSetting(this.plugin.settings.language)).onChange(async (value) => {
          await this.plugin.updateSettings({
            ...this.plugin.settings,
            language: normalizeLanguageSetting(value),
          });
          this.display();
        });
      });

    new Setting(containerEl)
      .setName(t("数据目录"))
      .setDesc(t("保存题库、作答记录和复习计划。"))
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.dataFolder)
          .setValue(this.plugin.settings.dataFolder)
          .onChange((value) => {
            folders.dataFolder = value.trim();
          }),
      );

    new Setting(containerEl)
      .setName(t("数据文件"))
      .setDesc(t("查看原卷、错题本和原始数据。"))
      .addButton((button) =>
        button
          .setButtonText(t("打开数据文件"))
          .onClick(() => void this.plugin.openDataFiles()),
      );

    new Setting(containerEl)
      .setName(t("卷子目录"))
      .setDesc(t("新导入原卷和随卷错题本 Markdown 的保存位置"))
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.paperFolder)
          .setValue(this.plugin.settings.paperFolder)
          .onChange((value) => {
            folders.paperFolder = value.trim();
          }),
      );

    new Setting(containerEl)
      .setName(t("笔记模板目录"))
      .setDesc(t("存放「原卷模板.md」和「随卷错题本模板.md」。留空使用内置模板。"))
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.templateFolder)
          .setValue(this.plugin.settings.templateFolder)
          .onChange((value) => {
            folders.templateFolder = value.trim();
          }),
      );

    new Setting(containerEl)
      .setName(t("目录设置"))
      .setDesc(t("请填写库内相对路径。切换数据目录后，原数据仍在原目录。"))
      .addButton(button => button.setButtonText(t("保存目录")).setCta().onClick(async () => {
        const paths = [folders.dataFolder, folders.paperFolder, folders.templateFolder];
        if (paths.some(path => /^[\\/]|[:*?"<>|\x00-\x1f]/.test(path) || path.split(/[\\/]/).some(part => part.trim() === ".."))) {
          new Notice(t("请填写库内相对路径，避免使用上级目录和非法字符"));
          return;
        }
        button.setDisabled(true);
        try {
          await this.plugin.updateSettings({
            ...this.plugin.settings,
            dataFolder: cleanFolder(folders.dataFolder) || DEFAULT_SETTINGS.dataFolder,
            paperFolder: cleanFolder(folders.paperFolder) || DEFAULT_SETTINGS.paperFolder,
            templateFolder: cleanFolder(folders.templateFolder),
          });
          this.display();
          new Notice(t("目录已保存"));
        } catch (error) {
          new Notice(String(error));
        } finally {
          button.setDisabled(false);
        }
      }));

    new Setting(containerEl)
      .setName(t("启动时打开错题本"))
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openOnStartup).onChange(async (value) => {
          await this.plugin.updateSettings({ ...this.plugin.settings, openOnStartup: value });
        }),
      );

    new Setting(containerEl)
      .setName(t("外观主题"))
      .setDesc(t("只换强调色，界面骨架不变；深浅跟随 Obsidian。"))
      .addDropdown((dropdown) => {
        for (const preset of THEME_PRESETS) dropdown.addOption(preset.value, themePresetLabel(preset.label));
        dropdown.setValue(normalizeThemePreset(this.plugin.settings.themePreset)).onChange(async (value) => {
          await this.plugin.updateSettings({ ...this.plugin.settings, themePreset: value });
        });
      });

    new Setting(containerEl)
      .setName(t("导入后自动分类"))
      .setDesc(t("用模型给新导入的题目分类；模型在「AI 给题目分类」里设置。"))
      .addButton(button => button.setButtonText(t("模型设置")).onClick(() => new TopicConnectionModal(this.app).open()));
  }
}
