import { App, PluginSettingTab, Setting } from "obsidian";
import type MistakeNotebookPlugin from "./main";
import { DEFAULT_SETTINGS } from "./settings";

export class MistakeNotebookSettingTab extends PluginSettingTab {
  private plugin: MistakeNotebookPlugin;

  constructor(app: App, plugin: MistakeNotebookPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "错题本" });
    containerEl.createEl("p", {
      text: "题目、挂载、调度、流水和每日统计分离保存；原卷与随卷错题本使用普通 Markdown 双向链接。",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("数据目录")
      .setDesc("questions / paper_links / cards / attempts / daily_log 等真源文件所在目录")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.dataFolder)
          .setValue(this.plugin.settings.dataFolder)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ ...this.plugin.settings, dataFolder: value.trim() || DEFAULT_SETTINGS.dataFolder });
          }),
      );

    new Setting(containerEl)
      .setName("数据文件")
      .setDesc("查看和复制 questions / paper_links / cards / attempts 等真源文件；原卷与错题本 Markdown 也可在这里打开。")
      .addButton((button) =>
        button
          .setButtonText("打开数据文件")
          .onClick(() => void this.plugin.openDataFiles()),
      );

    new Setting(containerEl)
      .setName("卷子目录")
      .setDesc("新导入原卷和随卷错题本 Markdown 的保存位置")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.paperFolder)
          .setValue(this.plugin.settings.paperFolder)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ ...this.plugin.settings, paperFolder: value.trim() || DEFAULT_SETTINGS.paperFolder });
          }),
      );

    new Setting(containerEl)
      .setName("笔记模板目录")
      .setDesc("原卷模板.md 与 随卷错题本模板.md 的存放目录。导入页可以直接按原卷模板创建 Markdown，填写后再登记为卷子。随卷错题本模板由插件在导入后生成和更新。{{...}} 占位符由插件填充，<% ... %> 交给 Templater 解析。")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.templateFolder)
          .setValue(this.plugin.settings.templateFolder)
          .onChange(async (value) => {
            await this.plugin.updateSettings({ ...this.plugin.settings, templateFolder: value.trim() });
          }),
      );

    new Setting(containerEl)
      .setName("启动时打开错题本")
      .setDesc("Obsidian 布局加载完成后打开并激活错题本主标签页")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openOnStartup).onChange(async (value) => {
          await this.plugin.updateSettings({ ...this.plugin.settings, openOnStartup: value });
        }),
      );

    new Setting(containerEl)
      .setName("复习策略")
      .setDesc("「答错 x 天出现 x 次 / 答对 x 天巩固 x 次」在学习分析页调整，只影响之后的判分。");
  }
}
