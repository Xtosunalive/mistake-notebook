import { Chart } from "chart.js";
import type { ChartModuleContext, DashboardData } from "../types";
import { animationOptionFor } from "../utils/motion";
import { recentMonths } from "../utils/misc";
import { ChartController } from "./chart-controller";
import { countNotesPerMonth, niceAxisScale } from "./stats";
import { buildTooltipOptions, getChartPalette, isDarkBackground, jdLineDrawPlugin, withAlpha } from "./theme";

/**
 * 「笔记趋势」折线图。
 * 对应反编译包中的 os：按月的「新增笔记」数量，带渐变填充、逐点揭示动画。
 */
export class NotesTrendChart extends ChartController {
  update(data: DashboardData, ctx: ChartModuleContext): void {
    const months = recentMonths(ctx.months);
    const counts = countNotesPerMonth(data.files, ctx.excludeFolders ?? [], months);
    const animate = this.shouldAnimate(ctx.animation, `${months.join(",")}|${counts.join(",")}`);
    if (animate === null) return;

    const palette = getChartPalette();
    const accent = ctx.brandColor || palette.accent;
    const scale = niceAxisScale(Math.max(...counts, 1));
    const compactLayout = ctx.layout === "narrow" || ctx.layout === "compact";

    this.rebuildChart(
      (canvas) =>
        new Chart(canvas, {
          type: "line",
          data: {
            labels: months,
            datasets: [
              {
                label: "新增笔记",
                data: counts,
                borderColor: accent,
                backgroundColor: (context: any) => {
                  const chart = context.chart;
                  const { ctx: c, chartArea } = chart;
                  if (!chartArea) return "transparent";
                  const gradient = c.createLinearGradient(0, 0, 0, chartArea.bottom);
                  gradient.addColorStop(0, withAlpha(accent, 0.35));
                  gradient.addColorStop(1, withAlpha(accent, 0.01));
                  return gradient;
                },
                fill: true,
                tension: 0.4,
                borderWidth: 2.5,
                pointRadius: 3,
                pointHoverRadius: 6,
                pointHitRadius: compactLayout ? 18 : 12,
                pointBackgroundColor: accent,
                pointBorderColor: isDarkBackground() ? palette.text : "#ffffff",
                pointBorderWidth: 2,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: compactLayout ? { mode: "nearest", intersect: false } : undefined,
            plugins: { legend: { display: false }, tooltip: buildTooltipOptions({ displayColors: false }) },
            scales: {
              x: {
                grid: { display: false },
                ticks: { color: palette.muted, maxRotation: 0, autoSkip: true },
                title: { display: true, text: "月份", color: palette.muted },
              },
              y: {
                min: 0,
                max: scale.max,
                ticks: { stepSize: scale.step, color: palette.muted, precision: 0 },
                grid: { color: palette.grid },
                title: { display: true, text: "笔记数量", color: palette.muted },
              },
            },
          },
          plugins: [jdLineDrawPlugin as any],
        }),
      animate,
      animate ? (chart, done) => this.drawIn(chart as Chart, done) : undefined,
    );
  }

  /** 逐点揭示动画：在 1500ms 内把 $jdReveal 从 0 推到 1（easeInOutCubic） */
  private drawIn(chart: Chart, done: () => void): void {
    if (animationOptionFor(true) === false) {
      done();
      return;
    }
    const target = chart as any;
    const duration = 1500;
    const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const start = performance.now();
    target.$jdReveal = 0;
    chart.render();
    const step = (now: number) => {
      if (this.chart !== chart) return;
      const t = Math.min(1, (now - start) / duration);
      target.$jdReveal = ease(t);
      chart.render();
      if (t < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  }
}

