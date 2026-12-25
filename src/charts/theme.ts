import { Chart } from "chart.js";

/**
 * 图表主题与颜色工具。
 * 对应反编译包中的 rr / yt / tu / eu / Cn / Dn / An / ss / cr / or / ns / su / Z / ar / nu / ou / au。
 *
 * 所有颜色都从 Obsidian 主题 CSS 变量解析而来（--interactive-accent / --text-normal 等），
 * 支持 var()/color-mix()/hsl() 等浏览器能解析的写法。
 */

export interface ChartPalette {
  accent: string;
  text: string;
  muted: string;
  grid: string;
  surface: string;
}

const FALLBACK_PALETTE: ChartPalette = {
  accent: "#3b82f6",
  text: "#333333",
  muted: "#888888",
  grid: "rgba(127,127,127,0.2)",
  surface: "#f2f2f2",
};

let probeEl: HTMLSpanElement | null = null;
let fontProbeEl: HTMLSpanElement | null = null;
let canvasProbeCtx: CanvasRenderingContext2D | null = null;
let cachedPalette: ChartPalette | null = null;
let cachedDark: boolean | null = null;
const colorCache = new Map<string, [number, number, number] | null>();

/** 读取 body 上某个 CSS 变量的值；空值回退 fallback。rgb 三元组会被补成 rgb()；含 var()/color-mix() 时尝试解析成真实色值 */
export function readCssColor(varName: string, fallback: string): string {
  let value = getComputedStyle(document.body).getPropertyValue(varName).trim();
  if (!value) return fallback;
  if (/^\d+(\s*,\s*\d+){2}$/.test(value)) value = `rgb(${value})`;
  if (/\bvar\(|\bcolor-mix\(/.test(value)) value = resolveCssColor(value) ?? value;
  return value;
}

/** 解析界面字体族（用于 Chart.js 的默认字体） */
function resolveInterfaceFontFamily(): string {
  if (typeof document === "undefined") return "sans-serif";
  if (!fontProbeEl) {
    fontProbeEl = document.createElement("span");
    fontProbeEl.style.cssText =
      "position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;font-family:var(--font-interface)";
  }
  const wasConnected = fontProbeEl.isConnected;
  if (!wasConnected) document.body.appendChild(fontProbeEl);
  try {
    return getComputedStyle(fontProbeEl).fontFamily.trim() || "sans-serif";
  } finally {
    if (!wasConnected && fontProbeEl.isConnected) fontProbeEl.remove();
  }
}

/** 把界面字体和字号写入 Chart.js 全局默认值 */
function applyChartFontDefaults(): void {
  Chart.defaults.font.family = resolveInterfaceFontFamily();
  Chart.defaults.font.size = 12;
}

/** 统一的 tooltip 基础配置 */
export function buildTooltipOptions(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    backgroundColor: readCssColor("--background-primary", "#ffffff"),
    titleColor: readCssColor("--text-normal", "#333333"),
    bodyColor: readCssColor("--text-muted", "#888888"),
    borderColor: readCssColor("--background-modifier-border", "rgba(127,127,127,0.2)"),
    borderWidth: 1,
    padding: 10,
    cornerRadius: 8,
    ...overrides,
  };
}

/** 当前主题下的图表调色板（带缓存） */
export function getChartPalette(): ChartPalette {
  if (cachedPalette === null) {
    applyChartFontDefaults();
    cachedPalette = {
      accent: readCssColor("--interactive-accent", FALLBACK_PALETTE.accent),
      text: readCssColor("--text-normal", FALLBACK_PALETTE.text),
      muted: readCssColor("--text-muted", FALLBACK_PALETTE.muted),
      grid: readCssColor("--background-modifier-border", FALLBACK_PALETTE.grid),
      surface: readCssColor("--background-secondary", FALLBACK_PALETTE.surface),
    };
  }
  return cachedPalette;
}

/** 主题切换时清空调色板与颜色解析缓存 */
export function resetChartThemeCache(): void {
  cachedPalette = null;
  cachedDark = null;
  colorCache.clear();
}

/** 把 #rgb / #rrggbb / rgb() / rgba() 字符串解析成 [r,g,b]；无法解析返回 null */
export function parseColorToRgb(color: string): [number, number, number] | null {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3) {
      digits = digits
        .split("")
        .map((ch) => ch + ch)
        .join("");
    }
    return [parseInt(digits.slice(0, 2), 16), parseInt(digits.slice(2, 4), 16), parseInt(digits.slice(4, 6), 16)];
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = rgb[1].split(",").map((part) => parseFloat(part));
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return [parts[0], parts[1], parts[2]];
    }
  }
  return null;
}

/** 借助浏览器把任意 CSS 颜色表达式解析为 getComputedStyle 的 color 字符串 */
export function resolveCssColor(color: string): string | null {
  if (typeof document === "undefined") return null;
  if (!probeEl) probeEl = document.createElement("span");
  const probe = probeEl;
  const wasConnected = probe.isConnected;
  if (!wasConnected) document.body.appendChild(probe);
  try {
    probe.style.color = "";
    probe.style.color = color;
    return getComputedStyle(probe).color || null;
  } finally {
    if (!wasConnected && probe.isConnected) probe.remove();
  }
}

/** 借助 canvas 2D 上下文把颜色规范化为 #rrggbb（命名色、hsl 等）；无法解析返回 null */
export function normalizeColorViaCanvas(color: string): string | null {
  if (typeof document === "undefined") return null;
  if (!canvasProbeCtx) canvasProbeCtx = document.createElement("canvas").getContext("2d");
  const ctx = canvasProbeCtx;
  if (!ctx) return null;
  if (color.trim().toLowerCase() === "#abcdef") return "#abcdef";
  ctx.fillStyle = "#abcdef";
  const sentinel = ctx.fillStyle;
  ctx.fillStyle = color;
  const normalized = ctx.fillStyle;
  return normalized === sentinel ? null : normalized;
}

/** 把 CSS 颜色解析为 [r,g,b]（多级兜底，带缓存） */
export function resolveColorRgb(color: string): [number, number, number] | null {
  const cacheable = !/\bvar\(|\bcolor-mix\(|\bcalc\(/.test(color);
  const cached = cacheable ? colorCache.get(color) : undefined;
  if (cached !== undefined) return cached;
  let rgb = parseColorToRgb(color);
  if (!rgb) {
    const computed = resolveCssColor(color);
    if (computed && computed !== color) {
      rgb = parseColorToRgb(computed);
      if (!rgb) {
        const normalized = normalizeColorViaCanvas(computed);
        if (normalized) rgb = parseColorToRgb(normalized);
      }
    }
  }
  if (!rgb) {
    const normalized = normalizeColorViaCanvas(color);
    if (normalized) rgb = parseColorToRgb(normalized);
  }
  if (cacheable) colorCache.set(color, rgb);
  return rgb;
}

/** 根据 --background-primary 亮度判断当前是否深色主题 */
export function isDarkBackground(): boolean {
  if (cachedDark !== null) return cachedDark;
  const rgb = resolveColorRgb(readCssColor("--background-primary", "#ffffff"));
  cachedDark = rgb
    ? (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255 < 0.5
    : Boolean(document.body?.classList?.contains("theme-dark"));
  return cachedDark;
}

/** 给任意 CSS 颜色叠加透明度；解析失败时原样返回 */
export function withAlpha(color: string, alpha: number): string {
  const rgb = resolveColorRgb(color);
  return rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})` : color;
}

/** 把两个 CSS 颜色按 t（0..1）在 RGB 空间线性混合 */
export function mixRgbStrings(from: string, to: string, t: number): string {
  const a = resolveColorRgb(from);
  const b = resolveColorRgb(to);
  if (!a || !b) return from;
  const mix = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${mix(a[0], b[0])}, ${mix(a[1], b[1])}, ${mix(a[2], b[2])})`;
}

/** 以主色为基准生成 count 个由深到浅的饼图配色（向白色混合） */
export function buildPiePalette(base: string, count: number): string[] {
  if (count <= 1) return [base];
  return Array.from({ length: count }, (_, index) => mixRgbStrings(base, "#ffffff", (index * 0.72) / (count - 1)));
}

/**
 * 自定义 Chart.js 插件：折线图逐点揭示。
 * 通过 chart.$jdReveal（0..1）裁剪已绘制的折线区域，并在揭示前沿绘制发光圆点。
 * 对应反编译包中的 ar / nu（插件 id: jdLineDraw）。
 */
interface RevealChart {
  $jdReveal?: number;
  $jdClipSaved?: boolean;
  ctx: CanvasRenderingContext2D;
  chartArea?: { left: number; top: number; width: number; height: number };
  data: { datasets: Array<{ borderColor?: unknown }> };
  getDatasetMeta(index: number): { data: Array<{ x: number; y: number } | undefined> };
}

function revealProgress(chart: unknown): number {
  return (chart as RevealChart).$jdReveal ?? 1;
}

export const jdLineDrawPlugin = {
  id: "jdLineDraw",
  beforeDatasetDraw(chart: unknown) {
    const c = chart as RevealChart;
    c.$jdClipSaved = false;
    const progress = revealProgress(chart);
    if (progress >= 1) return;
    const { ctx, chartArea } = c;
    if (!chartArea) return;
    const edge = chartArea.left + chartArea.width * progress;
    ctx.save();
    c.$jdClipSaved = true;
    ctx.beginPath();
    ctx.rect(chartArea.left - 30, chartArea.top - 18, Math.max(edge - chartArea.left, 0) + 30, chartArea.height + 36);
    ctx.clip();
  },
  afterDatasetDraw(chart: unknown, args: { index: number }) {
    const c = chart as RevealChart;
    if (c.$jdClipSaved) {
      c.$jdClipSaved = false;
      c.ctx.restore();
    }
    const progress = revealProgress(chart);
    if (args.index !== 0 || progress < 0.02 || progress > 0.985) return;
    const { ctx, chartArea } = c;
    if (!chartArea) return;
    const edgeX = chartArea.left + chartArea.width * progress;
    const points = c.getDatasetMeta(0).data;
    let edgeY: number | null = null;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (!a || !b || b.x === a.x) continue;
      if (edgeX < Math.min(a.x, b.x) || edgeX > Math.max(a.x, b.x)) continue;
      edgeY = a.y + ((edgeX - a.x) / (b.x - a.x)) * (b.y - a.y);
      break;
    }
    if (edgeY === null) return;
    const borderColor = c.data.datasets[0]?.borderColor;
    if (typeof borderColor !== "string") return;
    ctx.save();
    ctx.globalAlpha = 0.9;
    const glow = ctx.createRadialGradient(edgeX, edgeY, 0, edgeX, edgeY, 11);
    glow.addColorStop(0, withAlpha(borderColor, 0.5));
    glow.addColorStop(1, withAlpha(borderColor, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(edgeX, edgeY, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = borderColor;
    ctx.beginPath();
    ctx.arc(edgeX, edgeY, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  },
};