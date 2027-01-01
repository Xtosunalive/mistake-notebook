import { requestUrl, type App } from "obsidian";
import { parseSuggestions, suggestionPrompt, type Suggestion, type TopicScope } from "../domain/topic-suggestions";
import { t } from "../i18n";
import type { Question } from "../types";

export interface TopicConnection {
  endpoint: string;
  model: string;
  secretId: string;
  automatic: boolean;
}

// 接口和密钥引用绑定本设备、当前库，避免同步来的配置直接触发外发。
const key = "mistake-notebook:topic-model";

export function readConnection(app: App): TopicConnection {
  const stored = app.loadLocalStorage?.(key);
  return {
    endpoint: typeof stored?.endpoint === "string" ? stored.endpoint : "",
    model: typeof stored?.model === "string" ? stored.model : "",
    secretId: typeof stored?.secretId === "string" ? stored.secretId : "",
    automatic: stored?.automatic === true,
  };
}

export function completionUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error(t("请填写完整的模型接口地址")); }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error(t("远程模型接口需要 HTTPS，本机可使用 HTTP"));
  }
  if (url.username || url.password || url.search || url.hash) throw new Error(t("接口地址请只填写域名和路径，密钥请单独选择"));
  const base = url.href.replace(/\/+$/, "");
  if (base.endsWith("/chat/completions")) return base;
  return base + (url.pathname === "/" ? "/v1" : "") + "/chat/completions";
}

function validate(app: App, connection: TopicConnection) {
  const url = completionUrl(connection.endpoint);
  if (!connection.model.trim()) throw new Error(t("请填写模型名称"));
  const token = connection.secretId ? app.secretStorage?.getSecret(connection.secretId)?.trim() : "";
  if (connection.secretId && !token) throw new Error(t("找不到所选密钥，请重新设置"));
  return { url, token };
}

export function saveConnection(app: App, connection: TopicConnection): void {
  if (!app.saveLocalStorage) throw new Error(t("请升级 Obsidian 后配置模型"));
  if (!connection.endpoint && !connection.model && !connection.automatic) {
    app.saveLocalStorage(key, null);
    return;
  }
  validate(app, connection);
  app.saveLocalStorage(key, { ...connection });
}

export async function askModel(app: App, connection: TopicConnection, prompt: string): Promise<string> {
  const { url, token } = validate(app, connection);
  const request = Promise.resolve().then(() => requestUrl({
    url, method: "POST", contentType: "application/json", throw: false,
    headers: token ? { Authorization: "Bearer " + token } : {},
    body: JSON.stringify({ model: connection.model, messages: [{ role: "user", content: prompt }] }),
  })).catch(() => { throw new Error(t("模型连接失败，请检查网络和接口地址")); });
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(t("模型响应超时，请稍后重试"))), 90000);
  });
  try {
    const response = await Promise.race([request, timeout]);
    if (response.status === 401 || response.status === 403) throw new Error(t("模型验证失败，请检查密钥和权限"));
    if (response.status === 429) throw new Error(t("模型请求受限，请检查额度或稍后重试"));
    if (response.status >= 500) throw new Error(t("模型服务暂时不可用（HTTP {status}），请稍后重试", { status: response.status }));
    if (response.status < 200 || response.status >= 300) throw new Error(t("模型请求失败（HTTP {status}），请检查接口与模型名称", { status: response.status }));
    let content: unknown;
    try { content = response.json?.choices?.[0]?.message?.content; }
    catch { throw new Error(t("模型接口返回格式异常，请检查接口地址")); }
    if (typeof content !== "string" || !content.trim()) throw new Error(t("模型未返回文本，请检查模型是否支持 Chat Completions"));
    return content;
  } finally {
    clearTimeout(timer);
  }
}

export async function analyzeTopics(questions: Question[], paths: string[], scope: TopicScope,
  ask: (prompt: string) => Promise<string>, active: () => boolean): Promise<Suggestion[]> {
  const result: Suggestion[] = [];
  const check = () => { if (!active()) throw new Error(t("分析已停止，请重新开始")); };
  for (let start = 0; start < questions.length; start += 20) {
    check();
    const batch = questions.slice(start, start + 20);
    const text = await ask(suggestionPrompt(batch, paths, scope));
    check();
    result.push(...parseSuggestions(text, batch, scope));
  }
  return result;
}
