/**
 * 样稿脚手架引导：读 s / theme 参数，注入 lucide 等效图标，渲染场景。
 * 仅 preview 分支使用，不是产品代码。
 */

import { scenarios, scenarioMeta } from "./scenarios";

/** lucide 图标（ISC 许可）等效内联 SVG，模拟 Obsidian setIcon 注入。 */
const icons: Record<string, string> = {
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
};

function injectIcons(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>("[data-icon]").forEach(span => {
    const name = span.dataset.icon ?? "";
    const path = icons[name];
    if (!path) return;
    span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  });
}

/** 给堆叠的独立弹窗/视图快照面板加样稿标注条：说明它们是不同状态，不会同屏出现。 */
function labelPanels(mount: ParentNode, panels: string[]): void {
  const stages = [...mount.querySelectorAll<HTMLElement>(".hn-view-stage, .hn-modal-stage")];
  stages.forEach((stage, index) => {
    const name = panels[index] ?? `快照 ${index + 1}`;
    const caption = document.createElement("div");
    caption.className = "hn-panel-caption";
    caption.textContent = `样稿快照 ${index + 1}/${stages.length} · ${name}（真实产品中同一时刻只显示其中一个弹窗）`;
    if (stage.classList.contains("hn-view-stage") && stage.parentElement?.classList.contains("hn-grid3")) {
      stage.style.display = "flex";
      stage.style.flexDirection = "column";
      stage.prepend(caption);
    } else {
      stage.parentElement?.insertBefore(caption, stage);
    }
  });
}

/** 脚手架：多面板共用真实 answerField 的 radio name（mn-lib-qid），按面板加后缀防跨面板联动。
 *  07 契约本就要求 radio name 按宿主与题隔离（W2-B 参数化），此处仅为样稿同页多快照的展示隔离。 */
function isolateRadioNames(mount: ParentNode): void {
  mount.querySelectorAll<HTMLElement>(".hn-view-stage, .hn-modal-stage").forEach((stage, index) => {
    stage.querySelectorAll<HTMLInputElement>('input[type="radio"][name^="mn-lib-"]').forEach(input => {
      input.name = `${input.name}-${index + 1}`;
    });
  });
}

function boot(): void {
  const params = new URLSearchParams(location.search);
  const metaKey = document.querySelector<HTMLMetaElement>('meta[name="scenario"]')?.content ?? "S1";
  const key = (params.get("s") ?? metaKey).toUpperCase();
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  if (theme === "dark") document.body.classList.add("theme-dark");
  const meta = scenarioMeta[key] ?? { title: key, ui: "", panels: [] };
  // 标题附带页高，供出图脚本精确设定窗口高度（仅样稿使用）。
  const reportHeight = () => {
    document.title = `${key} ${meta.title} · PRAC2 样稿 · h=${document.body.scrollHeight}`;
  };
  reportHeight();
  const head = document.getElementById("hn-head")!;
  head.innerHTML = `<strong>${key} ${meta.title}</strong><span>引用 ${meta.ui} · 合成占位数据 · 真实组件与样式 · 样稿分支不合入产品</span><span class="hn-head-panels">${meta.panels.join(" / ")}</span>`;
  const mount = document.getElementById("mount")!;
  const render = scenarios[key];
  try {
    mount.innerHTML = render ? render() : `<p>未知场景 ${key}</p>`;
  } catch (error) {
    mount.textContent = `样稿渲染失败：${error instanceof Error ? error.message : String(error)}`;
    mount.classList.add("hn-render-error");
  }
  injectIcons(mount);
  labelPanels(mount, meta.panels);
  isolateRadioNames(mount);
  // 键盘焦点演示：？focus=1 时聚焦第一个输入控件，展示 :focus-visible 焦点环。
  if (params.get("focus")) {
    const first = mount.querySelector<HTMLElement>("input[type=search], input[type=text], input[type=radio]");
    first?.focus();
  }
  window.addEventListener("load", reportHeight);
}

document.addEventListener("DOMContentLoaded", boot);
