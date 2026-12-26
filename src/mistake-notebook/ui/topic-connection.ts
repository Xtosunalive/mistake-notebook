import { App, SecretComponent, Setting } from "obsidian";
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
      header: '<h2 class="mn-app-modal-title">模型设置</h2>',
      body: `<p>分析时会向此接口发送题目标识、题干、选项、标准答案、解析和知识点。</p>
        <div data-connection></div><p role="status" data-test-result></p>`,
      footer: actionButton({ label: "测试连接", attrs: "data-test-model" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save-model" }),
    });
    const form = this.contentEl.querySelector<HTMLElement>("[data-connection]");
    const result = this.contentEl.querySelector<HTMLElement>("[data-test-result]");
    let revision = 0;
    const resetResult = () => {
      revision++;
      result.empty();
    };
    new Setting(form).setName("接口地址").setDesc("使用兼容 Chat Completions 的地址。")
      .addText(text => text.setPlaceholder("https://…/v1").setValue(draft.endpoint).onChange(value => { draft.endpoint = value.trim(); resetResult(); }));
    new Setting(form).setName("模型名称").addText(text => text.setPlaceholder("填写模型 ID").setValue(draft.model)
      .onChange(value => { draft.model = value.trim(); resetResult(); }));
    const secret = new Setting(form).setName("API 密钥");
    if (this.app.secretStorage && SecretComponent?.prototype.setValue) {
      secret.setDesc("无需密钥时留空。");
      new SecretComponent(this.app, secret.controlEl).setValue(draft.secretId).onChange(id => { draft.secretId = id || ""; resetResult(); });
    } else {
      secret.setDesc("密钥管理需要 Obsidian 1.11.4 或更高版本。当前可用免密接口或手动粘贴。");
    }
    new Setting(form).setName("导入后自动整理").setDesc("仅处理未分类题。自动保存模型有把握的建议，其余请手动核对。")
      .addToggle(toggle => toggle.setValue(draft.automatic).onChange(value => { draft.automatic = value; }));
    const test = this.contentEl.querySelector<HTMLButtonElement>("[data-test-model]");
    test.onclick = async () => {
      const tested = revision;
      test.disabled = true;
      result.setText("正在测试连接…");
      try {
        await askModel(this.app, { ...draft }, "请仅回复 OK");
        if (tested === revision) result.setText("连接成功");
      } catch (error) {
        if (tested === revision) result.setText(error.message);
      } finally { test.disabled = false; }
    };
    this.contentEl.querySelector<HTMLButtonElement>("[data-save-model]").onclick = () => {
      try {
        saveConnection(this.app, draft);
        this.close();
        this.saved?.();
      } catch (error) { result.setText(error.message); }
    };
  }
}
