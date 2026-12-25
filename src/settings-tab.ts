import { App, PluginSettingTab, Setting } from "obsidian";
import type JDashboardPlugin from "./main";
import { DEFAULT_SETTINGS } from "./settings";
import type { JDashboardSettings } from "./types";
import { SearchableSelect } from "./ui/searchable-select";

/**
 * 插件设置页（JDashboardSettingTab）。
 * 对应反编译包中的 j / Pn / Ln / ds。
 */

const MIN_COUNT = 1;
const MAX_COUNT = 200;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export class JDashboardSettingTab extends PluginSettingTab {
  plugin: JDashboardPlugin;

  constructor(app: App, plugin: JDashboardPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "J Dashboard 设置" });
    this.sectionBehavior(containerEl);
    this.sectionQuickRecord(containerEl);
    this.sectionQuickActions(containerEl);
    this.sectionTracking(containerEl);
    this.sectionTalosTasks(containerEl);
    this.sectionProgress(containerEl);
    this.sectionStats(containerEl);
    this.sectionAppearance(containerEl);

    new Setting(containerEl)
      .setName("重置为默认设置")
      .setDesc("恢复所有设置项为默认值")
      .addButton((button) =>
        button
          .setButtonText("重置")
          .setWarning()
          .onClick(async () => {
            await this.plugin.updateSettings({ ...DEFAULT_SETTINGS });
            this.display();
          }),
      );
  }

  private sectionBehavior(el: HTMLElement): void {
    el.createEl("h3", { text: "行为" });
    new Setting(el)
      .setName("启动时打开仪表盘（主标签页）")
      .setDesc(
        "Obsidian 启动后打开并激活仪表盘主标签页；工作区已保留该页时直接激活、不重复打开。仅作用于主标签页，不影响侧边栏。默认关闭，新装不会直接顶掉主页",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.openOnStartup).onChange((value) => this.save("openOnStartup", value)),
      );
    new Setting(el)
      .setName("关闭标签页后返回仪表盘（主标签页）")
      .setDesc(
        "把仪表盘主标签页设为主页：每关闭一个主区域标签页后直接跳回仪表盘，而不是最近上次打开的标签页。仅作用于主标签页，侧边栏的打开与关闭不受影响",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.alwaysReturnHome).onChange((value) => this.save("alwaysReturnHome", value)),
      );
  }

  private sectionQuickRecord(el: HTMLElement): void {
    el.createEl("h3", { text: "快速记录" });
    new Setting(el)
      .setName("日记文件夹")
      .setDesc("每日任务写入该文件夹下的 YYYY-MM-DD.md")
      .addText((text) =>
        text
          .setPlaceholder("01-日志")
          .setValue(this.plugin.settings.dailyNoteFolder)
          .onChange((value) => this.save("dailyNoteFolder", value.trim())),
      );
    new Setting(el)
      .setName("收件箱文件夹")
      .setDesc("快速创建笔记或任务发送后，在该文件夹下按「收件箱模板.md」新建速记笔记")
      .addText((text) =>
        text
          .setPlaceholder("00-收件箱")
          .setValue(this.plugin.settings.inboxFolder)
          .onChange((value) => this.save("inboxFolder", value.trim())),
      );
    new Setting(el)
      .setName("快速记录自然语言识别")
      .setDesc("在 - [ ] 待办行里识别日期、优先级、预计用时和 #标签，以建议条出现；不采纳则按原文创建")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.taskNaturalLanguage)
          .onChange((value) => this.save("taskNaturalLanguage", value)),
      );
    new Setting(el)
      .setName("日记模板（兜底）")
      .setDesc("模板文件夹没有「日记模板.md」时使用的初始内容")
      .addTextArea((area) =>
        area
          .setPlaceholder(
            `
# Day planner

`,
          )
          .setValue(this.plugin.settings.dailyNoteTemplate)
          .onChange((value) => this.save("dailyNoteTemplate", value)),
      );
  }

  private sectionQuickActions(el: HTMLElement): void {
    el.createEl("h3", { text: "快捷操作" });
    new Setting(el)
      .setName("工作记录文件夹")
      .setDesc("月度事项 / 待办记录直接创建在该文件夹下（完整路径，不再自动追加 年/月 子文件夹）")
      .addText((text) =>
        text
          .setPlaceholder("01-日志/月度")
          .setValue(this.plugin.settings.workRecordFolder)
          .onChange((value) => this.save("workRecordFolder", value.trim())),
      );
    new Setting(el)
      .setName("模板文件夹")
      .setDesc("事项记录 / 待办记录 / 日记 / 场景模板所在文件夹")
      .addText((text) =>
        text
          .setPlaceholder("07-模板")
          .setValue(this.plugin.settings.templateFolder)
          .onChange((value) => this.save("templateFolder", value.trim())),
      );
    new Setting(el)
      .setName("附件存放文件夹")
      .setDesc("快速记录附件与 Obsidian 粘贴图片的统一存放位置（同步到 Obsidian「新附件的默认位置」）")
      .addText((text) =>
        text
          .setPlaceholder("attachments/picture")
          .setValue(this.plugin.settings.attachmentFolder)
          .onChange((value) => this.save("attachmentFolder", value.trim())),
      );
    new Setting(el)
      .setName("Canvas 文件夹")
      .setDesc("今日白板（.canvas）的存放文件夹")
      .addText((text) =>
        text
          .setPlaceholder("attachments/Canvas")
          .setValue(this.plugin.settings.canvasFolder)
          .onChange((value) => this.save("canvasFolder", value.trim())),
      );
    new Setting(el)
      .setName("Excalidraw 文件夹")
      .setDesc("今日绘图的存放文件夹")
      .addText((text) =>
        text
          .setPlaceholder("attachments/Excalidraw")
          .setValue(this.plugin.settings.excalidrawFolder)
          .onChange((value) => this.save("excalidrawFolder", value.trim())),
      );
    new Setting(el)
      .setName("MindMap 文件夹")
      .setDesc("思维导图的存放文件夹（需启用 simple-mind-map）")
      .addText((text) =>
        text
          .setPlaceholder("attachments/MindMap")
          .setValue(this.plugin.settings.mindmapFolder)
          .onChange((value) => this.save("mindmapFolder", value.trim())),
      );
  }

  private sectionTracking(el: HTMLElement): void {
    el.createEl("h3", { text: "动态跟踪" });
    new Setting(el)
      .setName("最近笔记文件夹")
      .setDesc("逗号分隔多个文件夹")
      .addText((text) =>
        text
          .setPlaceholder("00-收件箱,01-日志,02-洞察,03-素材,04-项目,06-输出")
          .setValue(this.plugin.settings.recentNoteFolders)
          .onChange((value) => this.save("recentNoteFolders", value)),
      );
    new Setting(el)
      .setName("项目默认文件夹")
      .setDesc("新建项目放在第一个文件夹；项目跟踪按 frontmatter type: project 识别全库项目")
      .addText((text) =>
        text
          .setPlaceholder("04-项目")
          .setValue(this.plugin.settings.projectFolders)
          .onChange((value) => this.save("projectFolders", value)),
      );
    new Setting(el)
      .setName("最近创作文件夹")
      .setDesc("画布 / 绘图 / 导图等创作产出")
      .addText((text) =>
        text
          .setPlaceholder("attachments/Canvas,attachments/Excalidraw,attachments/MindMap")
          .setValue(this.plugin.settings.creationFolders)
          .onChange((value) => this.save("creationFolders", value)),
      );
    this.addCountSetting(el, {
      key: "maxTaskItems",
      name: "待办任务最大条数",
      desc: "待办任务卡片最多显示的待办条数",
    });
    this.addCountSetting(el, {
      key: "maxRecentItems",
      name: "最近列表条数",
      desc: "最近笔记 / 项目跟踪 / 最近创作的显示条数",
    });
  }

  private sectionTalosTasks(el: HTMLElement): void {
    el.createEl("h3", { text: "待办任务" });
    new Setting(el)
      .setName("启用待办任务")
      .setDesc(
        "在仪表盘显示独立的焦点任务 / 待办任务卡片；快速记录中以 - [ ] 开头的待办会自动加入待办任务。与原 Markdown 复选框待办互不影响",
      )
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.taskPoolEnabled).onChange((value) => this.save("taskPoolEnabled", value)),
      );
    new Setting(el)
      .setName("待办任务文件路径")
      .setDesc(
        "待办任务 JSON 的库内路径；默认使用本插件独立目录 .j-dashboard/tasks.json，留空也会回退到该路径",
      )
      .addText((text) =>
        text
          .setPlaceholder(".j-dashboard/tasks.json")
          .setValue(this.plugin.settings.taskPoolPath)
          .onChange((value) => this.save("taskPoolPath", value.trim())),
      );
    new Setting(el)
      .setName("复盘笔记文件夹")
      .setDesc("生成复盘笔记时的默认存放位置；留空则使用「日记目录/复盘」")
      .addText((text) =>
        text
          .setPlaceholder("留空 = 日记目录/复盘")
          .setValue(this.plugin.settings.reviewFolder)
          .onChange((value) => this.save("reviewFolder", value.trim())),
      );
    new Setting(el)
      .setName("任务池每日备份保留份数")
      .setDesc("每次写入前自动生成当日备份（tasks.json.bak-YYYYMMDD）；填 0 关闭备份，默认保留 3 份")
      .addText((text) => {
        text.setValue(String(this.plugin.settings.taskBackupCount)).onChange((raw) => {
          const parsed = parseInt(raw, 10);
          if (Number.isNaN(parsed)) return;
          const clamped = Math.min(20, Math.max(0, parsed));
          this.save("taskBackupCount", clamped);
        });
      });
  }

  private addCountSetting(
    el: HTMLElement,
    opts: { key: "maxTaskItems" | "maxRecentItems"; name: string; desc: string },
  ): void {
    let current = this.plugin.settings[opts.key];
    const setting = new Setting(el)
      .setName(opts.name)
      .setDesc(`${opts.desc}（${MIN_COUNT}–${MAX_COUNT}）`);
    const warning = el.createDiv({ cls: "jd-setting-warning" });
    warning.hide();
    setting.addText((text) => {
      text.setValue(String(current)).onChange((raw) => {
        const parsed = parseInt(raw, 10);
        if (Number.isNaN(parsed)) return;
        const clamped = Math.min(MAX_COUNT, Math.max(MIN_COUNT, parsed));
        current = clamped;
        if (parsed !== clamped) {
          warning.setText(`超出范围，已按 ${clamped} 保存（允许 ${MIN_COUNT}–${MAX_COUNT}）`);
          warning.show();
        } else {
          warning.hide();
        }
        this.save(opts.key, clamped);
      });
      text.inputEl.addEventListener("blur", () => text.setValue(String(current)));
    });
  }

  private sectionProgress(el: HTMLElement): void {
    el.createEl("h3", { text: "任务进度" });
    new Setting(el)
      .setName("进度统计排除文件夹")
      .setDesc("进度条统计不包含这些文件夹")
      .addText((text) =>
        text
          .setPlaceholder("07-模板,attachments,05-归档")
          .setValue(this.plugin.settings.progressExcludeFolders)
          .onChange((value) => this.save("progressExcludeFolders", value)),
      );
    const rangeSetting = new Setting(el)
      .setName("任务进度统计周期")
      .setDesc(
        "任务进度卡片统计本周或本月完成的任务数，待办始终取当前未完成任务；区间内没有任务时显示「暂无任务」而不是 100%。也可直接在进度卡片上切换。",
      );
    const rangeSelect = new SearchableSelect(rangeSetting.controlEl, {
      ariaLabel: "任务进度统计周期",
      placeholder: "输入统计周期搜索…",
      options: [
        { value: "week", label: "本周（默认）" },
        { value: "month", label: "本月" },
      ],
      initialValue: this.plugin.settings.taskProgressRange,
    });
    rangeSelect.onChange((value) => this.save("taskProgressRange", value === "month" ? "month" : "week"));
  }

  private sectionStats(el: HTMLElement): void {
    el.createEl("h3", { text: "数据统计" });
    new Setting(el)
      .setName("统计排除文件夹")
      .setDesc("笔记趋势 / 任务趋势 / 标签分布都不统计这些文件夹")
      .addText((text) =>
        text
          .setPlaceholder("07-模板,attachments,05-归档")
          .setValue(this.plugin.settings.statsExcludeFolders)
          .onChange((value) => this.save("statsExcludeFolders", value)),
      );
    new Setting(el)
      .setName("趋势图月数")
      .setDesc("笔记趋势 / 任务趋势展示的月数")
      .addText((text) =>
        text.setValue(String(this.plugin.settings.trendMonths)).onChange((value) => {
          const parsed = parseInt(value, 10);
          if (!Number.isNaN(parsed) && parsed >= 3 && parsed <= 36) this.save("trendMonths", parsed);
        }),
      );
  }

  private sectionAppearance(el: HTMLElement): void {
    el.createEl("h3", { text: "界面" });
    new Setting(el)
      .setName("品牌色")
      .setDesc("留空则跟随 Obsidian 主题强调色；支持 #RRGGBB")
      .addText((text) =>
        text
          .setPlaceholder("跟随主题")
          .setValue(this.plugin.settings.brandColor)
          .onChange((value) => {
            const trimmed = value.trim();
            if (trimmed === "" || HEX_COLOR_RE.test(trimmed)) this.save("brandColor", trimmed);
          }),
      );
    new Setting(el)
      .setName("图表动画")
      .setDesc("图表渲染时启用过渡动画")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.chartAnimation).onChange((value) => this.save("chartAnimation", value)),
      );
  }

  private save<K extends keyof JDashboardSettings>(key: K, value: JDashboardSettings[K]): void {
    const next: JDashboardSettings = { ...this.plugin.settings, [key]: value };
    void this.plugin.updateSettings(next);
  }
}