import { Chart } from "chart.js";
import type { ChartModuleContext, DashboardData } from "../types";
import { animationOptionFor } from "../utils/motion";
import { recentMonths } from "../utils/misc";
import { ChartController } from "./chart-controller";
import { countCompletedTasksPerMonth, niceAxisScale } from "./stats";
import { buildTooltipOptions, getChartPalette, withAlpha } from "./theme";

/**
 * 「任务趋势」柱状图 + 月均虚线。
 * 对应反编译包中的 rs：按月统计完成任务数，最高月份的柱子高亮，
 * 入场时柱子从基线依次长出（growFromBaseline）。
 */
export class TaskTrendChart extends ChartController {
  update(data: DashboardData, ctx: ChartModuleContext): void {
    const months = recentMonths(ctx.months);
    const counts = ctx.completedByMonth ?? countCompletedTasksPerMonth(data.files, ctx.excludeFolders ?? [], months);
    const animate = this.shouldAnimate(ctx.animation, `${months.join(",")}|${counts.join(",")}`);
    if (animate === null) return;

    const palette = getChartPalette();
    const accent = ctx.brandColor || palette.accent;
    const scale = niceAxisScale(Math.max(...counts, 1));
    const peakIndex = counts.indexOf(Math.max(...counts, 1));
    const faint = withAlpha(accent, 0.06);
    const mid = withAlpha(accent, 0.5);
    const midStrong = withAlpha(accent, 0.25);
    const solid = withAlpha(accent, 1);
    const gradientCache = new Map<string, CanvasGradient>();
    const average = counts.length > 0 ? counts.reduce((sum, value) => sum + value, 0) / counts.length : 0;

    this.rebuildChart(
      (canvas) =>
        new Chart(canvas, {
          type: "bar",
          data: {
            labels: months,
            datasets: [
              {
                type: "bar",
                label: "完成任务",
                data: counts,
                backgroundColor: (context: any) => {
                  const highlight = context.dataIndex === peakIndex;
                  const { ctx: c, chartArea } = context.chart;
                  if (!chartArea) return highlight ? midStrong : faint;
                  const key = `${highlight ? 1 : 0}|${chartArea.bottom}|${chartArea.top}`;
                  const cached = gradientCache.get(key);
                  if (cached) return cached;
                  const gradient = c.createLinearGradient(0, chartArea.bottom, 0, chartArea.top);
                  gradient.addColorStop(0, highlight ? midStrong : faint);
                  gradient.addColorStop(1, highlight ? solid : mid);
                  gradientCache.set(key, gradient);
                  return gradient;
                },
                hoverBackgroundColor: (context: any) => withAlpha(accent, context.dataIndex === peakIndex ? 1 : 0.7),
                borderColor: (context: any) => withAlpha(accent, context.dataIndex === peakIndex ? 1 : 0.35),
                borderWidth: 1,
                borderRadius: 4,
              },
              {
                type: "line",
                label: "月均",
                data: months.map(() => average),
                borderColor: withAlpha(palette.muted, 0.6),
                borderWidth: 1.5,
                borderDash: [5, 4],
                pointRadius: 0,
                pointHoverRadius: 0,
                fill: false,
                tension: 0,
                order: 0,
                animations: { x: { duration: 0 }, y: { duration: 0 } },
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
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
                title: { display: true, text: "完成任务数量", color: palette.muted },
              },
            },
          },
        }),
      animate,
      animate ? (chart) => this.growFromBaseline(chart as Chart, counts.length) : undefined,
    );
  }

  /** 柱子从基线依次长出：先归零，再以 680ms easeOutCubic 依次延迟更新 */
  private growFromBaseline(chart: Chart, barCount: number): void {
    if (animationOptionFor(true) === false) return;
    const stagger = barCount > 1 ? Math.min(46, 200 / (barCount - 1)) : 0;
    const options = (chart.config as any).options;
    const frozenAxes = { x: { duration: 0 }, width: { duration: 0 }, base: { duration: 0 } };
    options.animation = { duration: 0 };
    options.animations = frozenAxes;
    for (const bar of chart.getDatasetMeta(0).data as any[]) {
      if (typeof bar.base === "number") {
        bar.y = bar.base;
        bar.height = 0;
      }
    }
    options.animation = {
      duration: 680,
      easing: "easeOutCubic",
      delay: (ctx: any) =>
        ctx.type === "data" && (ctx.mode === undefined || ctx.mode === "default" || ctx.mode === "reset")
          ? Math.round((ctx.dataIndex ?? 0) * stagger)
          : 0,
    };
    options.animations = {
      ...frozenAxes,
      backgroundColor: { duration: 0 },
      hoverBackgroundColor: { duration: 0 },
      borderColor: { duration: 0 },
      borderWidth: { duration: 0 },
    };
    chart.update();
  }
}