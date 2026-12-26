import { App, Notice, SecretComponent, Setting } from "obsidian";
import { askModel, readConnection, saveConnection } from "../adapters/topic-model";
import { actionButton } from "./components";
import { AppModal } from "./modals";

export class TopicConnectionModal extends AppModal {
  constructor(app: App, private saved?: () => void) {
    super(app, { size: "md", className: "mn-topic-connection" });
  }

  onOpen(): void {
    const draft = readConnection(this.app);
    this.setFrame({
      header: '<h2 class="mn-app-modal-title">AI 整理设置</h2>',
      body: `<p>使用兼容 Chat Completions 的模型。分析时会将题干、选项、标答、解析和知识点目录发送至下方接口。</p>
        <div data-connection></div><p role="status" data-test-result></p>`,
      footer: actionButton({ label: "测试连接", attrs: "data-test-model" }) + actionButton({ label: "保存设置", variant: "primary", attrs: "data-save-model" }),
    });
    const form = this.contentEl.querySelector<HTMLElement>("[data-connection]");
    const result = this.contentEl.querySelector<HTMLElement>("[data-test-result]");
    new Setting(form).setName("接口地址").setDesc("填写服务商提供的 API 基础地址，支持本机模型。")
      .addText(text => text.setPlaceholder("https://…/v1").setValue(draft.endpoint).onChange(value => { draft.endpoint = value.trim(); }));
    new Setting(form).setName("模型名称").addText(text => text.setPlaceholder("填写模型 ID").setValue(draft.model)
      .onChange(value => { draft.model = value.trim(); }));
    const secret = new Setting(form).setName("API 密钥");
    if (this.app.secretStorage && SecretComponent?.prototype.setValue) {
      secret.setDesc("选择或新建 Obsidian 密钥。免密接口可留空。");
      new SecretComponent(this.app, secret.controlEl).setValue(draft.secretId).onChange(id => { draft.secretId = id || ""; });
    } else {
      secret.setDesc("密钥管理需要 Obsidian 1.11.4 或更高版本。当前可用免密接口或手动粘贴。");
    }
    new Setting(form).setName("导入后自动整理").setDesc("只分析本卷未分类题。模型标为有把握的建议会自动保存，其余由你核对。")
      .addToggle(toggle => toggle.setValue(draft.automatic).onChange(value => { draft.automatic = value; }));
    const test = this.contentEl.querySelector<HTMLButtonElement>("[data-test-model]");
    test.onclick = async () => {
      test.disabled = true;
      result.setText("正在测试连接…");
      try {
        await askModel(this.app, { ...draft }, "请仅回复 OK");
        result.setText("连接成功，请保存设置。");
      } catch (error) { result.setText(error.message); }
      finally { test.disabled = false; }
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-save-model]").onclick = () => {
      try {
        saveConnection(this.app, draft);
        this.close();
        this.saved?.();
        new Notice("已保存 AI 整理设置");
      } catch (error) { result.setText(error.message); }
    };
  }
}
