import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { TopicConnectionModal } from "./ui/topic-connection";
import type MistakeNotebookPlugin from "./main";
import { cleanFolder } from "./utils";
import { DEFAULT_SETTINGS } from "./settings";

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
    containerEl.createEl("h2", { text: "错题本" });
    containerEl.createEl("p", {
      text: "题目、挂载、调度、流水和每日统计分离保存；原卷与随卷错题本使用普通 Markdown 双向链接。",
      cls: "setting-item-description",
    });

    new Setting(containerEl)
      .setName("AI 整理知识点")
      .setDesc("连接模型、测试接口，或开启导入后自动整理未分类题。")
      .addButton(button => button.setButtonText("AI 整理设置").onClick(() => new TopicConnectionModal(this.app).open()));

    new Setting(containerEl)
      .setName("数据目录")
      .setDesc("questions / paper_links / cards / attempts / daily_log 等真源文件所在目录")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.dataFolder)
          .setValue(this.plugin.settings.dataFolder)
          .onChange((value) => {
            folders.dataFolder = value.trim();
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
          .onChange((value) => {
            folders.paperFolder = value.trim();
          }),
      );

    new Setting(containerEl)
      .setName("笔记模板目录")
      .setDesc("原卷模板.md 与 随卷错题本模板.md 的存放目录。导入页可以直接按原卷模板创建 Markdown，填写后再登记为卷子。随卷错题本模板由插件在导入后生成和更新。{{...}} 占位符由插件填充，<% ... %> 交给 Templater 解析。")
      .addText((text) =>
        text
          .setPlaceholder(DEFAULT_SETTINGS.templateFolder)
          .setValue(this.plugin.settings.templateFolder)
          .onChange((value) => {
            folders.templateFolder = value.trim();
          }),
      );

    new Setting(containerEl)
      .setName("保存目录")
      .setDesc("请输入库内相对路径。切换数据目录后会加载该目录的数据，原数据留在原目录。")
      .addButton(button => button.setButtonText("保存目录").setCta().onClick(async () => {
        const paths = [folders.dataFolder, folders.paperFolder, folders.templateFolder];
        if (paths.some(path => /^[\\/]|[:*?"<>|\x00-\x1f]/.test(path) || path.split(/[\\/]/).some(part => part.trim() === ".."))) {
          new Notice("请填写库内相对路径，避免使用上级目录和非法字符");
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
          new Notice("目录已保存");
        } catch (error) {
          new Notice(String(error));
        } finally {
          button.setDisabled(false);
        }
      }));

    new Setting(containerEl)
      .setName("启动时打开错题本")
      .setDesc("Obsidian 布局加载完成后打开并激活错题本主标签页")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openOnStartup).onChange(async (value) => {
          await this.plugin.updateSettings({ ...this.plugin.settings, openOnStartup: value });
        }),
      );
  }
}
