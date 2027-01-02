import { App, SecretComponent, Setting } from "obsidian";
import { askModel, readConnection, saveConnection } from "../adapters/topic-model";
import { t } from "../i18n";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";
import { AppModal } from "./modals";

export class TopicConnectionModal extends AppModal {
  constructor(app: App, private saved?: () => void) {
    super(app, { size: "md", className: "mn-topic-connection" });
  }

  onOpen(): void {
    const draft = readConnection(this.app);
    this.setFrame({
      header: `<h2 class="mn-app-modal-title">${escapeHtml(t("模型设置"))}</h2>`,
      body: `<p>${escapeHtml(t("分析时会向此接口发送题目标识、题干、选项、标准答案、解析和知识点。"))}</p>
        <p>${escapeHtml(t("知识点讲解仅在你主动点击时发送当前知识点及最多 12 道该知识点错题的题干、选项、参考答案和解析，不含个人错答与错因；图片、[[双链]] 语法和带协议或文件扩展名的链接地址会先去掉，题干正文、公式和代码原样发送，正文里手写的路径（包括库内路径）不处理；外部链接仅在你主动查看时通过 HTTPS 访问。"))}</p>
        <div class="mn-model-presets">
          <span class="mn-model-presets-label">${escapeHtml(t("快捷填入："))}</span>
          ${actionButton({ label: "本地 Ollama", variant: "subtle", size: "sm", attrs: 'data-preset="ollama"' })}
          ${actionButton({ label: "本地 LM Studio", variant: "subtle", size: "sm", attrs: 'data-preset="lmstudio"' })}
          ${actionButton({ label: "云端接口", variant: "subtle", size: "sm", attrs: 'data-preset="cloud"' })}
        </div>
        <div data-connection></div><div class="mn-ai-feedback"><span role="status" data-test-result></span></div>`,
      footer: actionButton({ label: "测试连接", attrs: "data-test-model" }) + actionButton({ label: "保存", variant: "primary", attrs: "data-save-model" }),
    });
    const form = this.contentEl.querySelector<HTMLElement>("[data-connection]");
    const result = this.contentEl.querySelector<HTMLElement>("[data-test-result]");
    const test = this.contentEl.querySelector<HTMLButtonElement>("[data-test-model]");
    const save = this.contentEl.querySelector<HTMLButtonElement>("[data-save-model]");
    const feedback = result.parentElement;
    let revision = 0;
    const resetResult = () => {
      revision++;
      result.empty();
      result.setAttribute("role", "status");
      feedback.removeClass("mn-ai-error");
      test.querySelector("span").textContent = t("测试连接");
      if (test.parentElement === feedback) save.before(test);
    };
    const showError = (message: string) => {
      result.setAttribute("role", "alert");
      result.setText(message);
      feedback.addClass("mn-ai-error");
      feedback.scrollIntoView({ block: "nearest" });
    };
    let endpointInput: HTMLInputElement | null = null;
    let modelInput: HTMLInputElement | null = null;
    new Setting(form).setName(t("接口地址")).setDesc(t("支持云端 OpenAI 兼容接口（HTTPS）与本机小模型（Ollama / LM Studio，http://127.0.0.1 或 localhost）。"))
      .addText(text => {
        endpointInput = text.inputEl;
        text.setPlaceholder("https://…/v1 / http://127.0.0.1:11434/v1").setValue(draft.endpoint).onChange(value => { draft.endpoint = value.trim(); resetResult(); });
      });
    new Setting(form).setName(t("模型名称")).addText(text => {
      modelInput = text.inputEl;
      text.setPlaceholder(t("服务商提供的模型 ID")).setValue(draft.model)
        .onChange(value => { draft.model = value.trim(); resetResult(); });
    });
    const secret = new Setting(form).setName(t("API 密钥"));
    if (this.app.secretStorage && SecretComponent?.prototype.setValue) {
      secret.setDesc(t("本地模型或免密接口留空即可。"));
      new SecretComponent(this.app, secret.controlEl).setValue(draft.secretId).onChange(id => { draft.secretId = id || ""; resetResult(); });
    } else {
      secret.setDesc(t("密钥管理需要 Obsidian 1.11.4 或更高版本。当前可用免密接口或手动粘贴。"));
    }
    new Setting(form).setName(t("导入后自动整理")).setDesc(t("仅处理未分类题。自动保存模型有把握的建议，其余请手动核对。"))
      .addToggle(toggle => toggle.setValue(draft.automatic).onChange(value => { draft.automatic = value; }));
    const applyPreset = (endpoint: string, model: string) => {
      draft.endpoint = endpoint;
      if (endpointInput) endpointInput.value = endpoint;
      if (model && !draft.model) {
        draft.model = model;
        if (modelInput) modelInput.value = model;
      }
      resetResult();
      (model && !draft.model ? modelInput : endpointInput)?.focus();
    };
    this.contentEl.querySelector<HTMLButtonElement>('[data-preset="ollama"]')?.addEventListener("click", () => applyPreset("http://127.0.0.1:11434/v1", "qwen2.5:7b"));
    this.contentEl.querySelector<HTMLButtonElement>('[data-preset="lmstudio"]')?.addEventListener("click", () => applyPreset("http://127.0.0.1:1234/v1", ""));
    this.contentEl.querySelector<HTMLButtonElement>('[data-preset="cloud"]')?.addEventListener("click", () => applyPreset("https://api.openai.com/v1", ""));
    test.onclick = async () => {
      const tested = revision;
      feedback.removeClass("mn-ai-error");
      result.setAttribute("role", "status");
      test.disabled = true;
      result.setText(t("正在测试连接…"));
      try {
        await askModel(this.app, { ...draft }, "请仅回复 OK");
        if (tested !== revision || !result.isConnected) return;
        resetResult();
        result.setText(t("连接成功"));
      } catch (error) {
        if (tested !== revision || !result.isConnected) return;
        test.querySelector("span").textContent = t("重试");
        feedback.append(test);
        showError(error.message || t("连接失败，请重试"));
      } finally { test.disabled = false; }
    };
    save.onclick = () => {
      try {
        saveConnection(this.app, draft);
        this.close();
        this.saved?.();
      } catch (error) {
        resetResult();
        showError(error.message);
      }
    };
  }
}
