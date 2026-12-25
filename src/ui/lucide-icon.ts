import { LUCIDE_ICONS } from "./lucide-icons";

const SVG_NS = "http://www.w3.org/2000/svg";

function createIconSvg(name: string): SVGSVGElement | null {
  const node = LUCIDE_ICONS[name];
  if (!node) return null;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "1em");
  svg.setAttribute("height", "1em");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("lucide", `lucide-${name}`, "jd-lucide");
  for (const [tag, attrs] of node) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key === "key") continue;
      child.setAttribute(key, value);
    }
    svg.appendChild(child);
  }
  return svg;
}

/** 用与 cheeses 相同的 Lucide 图标数据渲染 SVG（统一 1.75 描边） */
export function setLucideIcon(el: HTMLElement, name: string): void {
  el.replaceChildren();
  const svg = createIconSvg(name);
  if (svg) el.appendChild(svg);
}

/** 生成 SVG 字符串，供 addIcon 注册 Obsidian 图标 */
export function lucideIconSvg(name: string): string {
  const svg = createIconSvg(name);
  return svg ? new XMLSerializer().serializeToString(svg) : "";
}
