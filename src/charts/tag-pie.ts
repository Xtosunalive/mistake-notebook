import { Chart } from "chart.js";
import type { ChartModuleContext, DashboardData } from "../types";
import { animationOptionFor, ANIMATION_MS } from "../utils/motion";
import { ChartController } from "./chart-controller";
import { aggregateTopTags } from "./stats";
import { buildTooltipOptions, buildPiePalette, getChartPalette, withAlpha } from "./theme";

/**
 * 「标签分布」环形图。
 * 对应反编译包中的 as：取一级标签前 7 名（其余合并为「其它」），
 * 右侧自绘图例（宽度不足时隐藏）、中心显示「总标签数」并做 0→N 的滚数动画。
 */
export class TagPieChart extends ChartController {
  update(data: DashboardData, ctx: ChartModuleContext): void {
    const { labels, data: values } = aggregateTopTags(data.files, ctx.excludeFolders ?? [], 7);
    const animate = this.shouldAnimate(ctx.animation, `${labels.join(",")}|${values.join(",")}`);
    if (animate === null) return;

    const palette = getChartPalette();
    const accent = ctx.brandColor || palette.accent;
    // 隐藏图例的窄布局（紧凑 / 平板）：不留右侧图例宽度
    const hideLegend = ctx.compact || ctx.layout === "tablet";
    const legendWidth = hideLegend ? 0 : 140;
    for (const old of Array.from(this.box.querySelectorAll(".jd-pie-legend"))) old.remove();
    const sliceColors = buildPiePalette(accent, labels.length);

    let legendEl: HTMLElement | null = null;
    const legendPlugin = {
      id: "customLegend",
      afterDraw: (chart: any) => {
        const parent = chart.canvas.parentNode;
        const area = chart.chartArea;
        if (!parent || !area) return;
        if (legendEl === null || !legendEl.isConnected) {
          const doc: Document = chart.canvas.ownerDocument ?? document;
          const list = doc.createElement("ul");
          list.className = "jd-pie-legend";
          list.style.cssText = `position:absolute;right:0;margin:0;padding:0;list-style:none;display:flex;flex-direction:column;justify-content:space-around;font-size:12px;color:${palette.muted};`;
          const fragment = doc.createDocumentFragment();
          labels.forEach((label, index) => {
            const item = doc.createElement("li");
            item.style.cssText = "display:flex;align-items:center;white-space:nowrap;overflow:hidden;";
            if (animate) {
              item.className = "jd-pie-legend-item--in";
              item.style.animationDelay = `${260 + index * 45}ms`;
            }
            const dot = doc.createElement("span");
            dot.style.cssText = `display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;background:${sliceColors[index]};flex-shrink:0;`;
            const text = doc.createElement("span");
            text.style.cssText = "overflow:hidden;text-overflow:ellipsis;";
            text.textContent = String(label);
            item.appendChild(dot);
            item.appendChild(text);
            fragment.appendChild(item);
          });
          list.appendChild(fragment);
          (parent as HTMLElement).style.position = "relative";
          parent.appendChild(list);
          legendEl = list;
        }
        const { top, bottom, right } = area;
        const radius = Math.min(right - area.left, bottom - top) / 2;
        const midY = (top + bottom) / 2;
        legendEl.style.top = `${midY - radius}px`;
        legendEl.style.width = `${legendWidth - 10}px`;
        legendEl.style.height = `${radius * 2}px`;
      },
    };

    const total = values.reduce((sum, value) => sum + value, 0);
    const centerPlugin = {
      id: "jdDonutCenter",
      afterDraw: (chart: any) => {
        const { ctx: c, chartArea: area } = chart;
        if (!area) return;
        const cx = (area.left + area.right) / 2;
        const cy = (area.top + area.bottom) / 2;
        const fontFamily = Chart.defaults.font.family ?? "sans-serif";
        c.save();
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillStyle = palette.muted;
        c.font = `14px ${fontFamily}`;
        c.fillText("总标签数", cx, cy - 13);
        c.fillStyle = palette.text;
        c.font = `700 24px ${fontFamily}`;
        const startedAt = chart.$jdCenterStart;
        const progress = startedAt === undefined ? 1 : Math.min(1, (performance.now() - startedAt) / ANIMATION_MS);
        const shown = Math.round(total * (1 - Math.pow(1 - progress, 4)));
        c.fillText(shown.toLocaleString(), cx, cy + 14);
        c.restore();
      },
    };

    this.rebuildChart(
      (canvas) =>
        new Chart(canvas, {
          type: "doughnut",
          data: {
            labels,
            datasets: [
              {
                data: values,
                backgroundColor: (context: any) => {
                  const color = sliceColors[context.dataIndex] ?? accent;
                  const { ctx: c, chartArea } = context.chart;
                  if (!chartArea) return withAlpha(color, 0.7);
                  const cx = (chartArea.left + chartArea.right) / 2;
                  const cy = (chartArea.top + chartArea.bottom) / 2;
                  const outer = Math.max(Math.min(chartArea.width, chartArea.height) / 2, 1);
                  const gradient = c.createRadialGradient(cx, cy, outer * 0.2, cx, cy, outer);
                  gradient.addColorStop(0, withAlpha(color, 0.45));
                  gradient.addColorStop(1, withAlpha(color, 0.9));
                  return gradient;
                },
                hoverBackgroundColor: (context: any) => withAlpha(sliceColors[context.dataIndex] ?? accent, 1),
                borderWidth: 2,
                borderColor: palette.surface,
                hoverBorderWidth: 2,
                hoverBorderColor: palette.surface,
                hoverOffset: 14,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            cutout: "62%",
            layout: { padding: { right: legendWidth } },
            plugins: {
              legend: { display: false },
              tooltip: buildTooltipOptions({ callbacks: { label: (item: any) => `${item.label}: ${item.raw} 个` } }),
            },
          },
          plugins: (hideLegend ? [centerPlugin] : [legendPlugin, centerPlugin]) as any,
        }),
      animate,
      animate ? (chart) => this.bloom(chart as Chart) : undefined,
    );
  }

  /** 环形图绽放动画：扇区依次顺时针扫出，同时中心数字开始滚动 */
  private bloom(chart: Chart): void {
    const option = animationOptionFor(true);
    if (option === false) {
      const options = (chart.config as any).options;
      options.animation = { duration: 0, easing: "easeOutQuart" };
      chart.update();
      return;
    }
    (chart as any).$jdCenterStart = performance.now();
    const options = (chart.config as any).options;
    const delay = (ctx: any) =>
      ctx.type === "data" && (ctx.mode === undefined || ctx.mode === "default" || ctx.mode === "reset")
        ? ((ctx.dataIndex ?? 0) as number) * 45
        : 0;
    options.animation = { duration: 0 };
    chart.reset();
    chart.draw();
    options.animation = { ...option, animateRotate: true, animateScale: false, delay };
    chart.update();
  }
}