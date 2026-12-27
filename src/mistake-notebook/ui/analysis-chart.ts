import {
  CategoryScale,
  Chart,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from "chart.js";
import type { ChartConfiguration, ScriptableContext } from "chart.js";
import type { DayPoint, RangeStats } from "../domain/analysis";

Chart.register(CategoryScale, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip);

export type TrendMetric = "total" | "wrong" | "accuracy";
export type AnswerTrendChart = Chart<"line", (number | null)[], string>;

/** 日期点联动：近 7 / 30 天可点选某一天看当日薄弱，近 90 天 pickable 为 false。 */
export interface TrendPick {
  selectedDay: string | null;
  pickable: boolean;
  onPick: (date: string) => void;
}

/** 让宿主解析主题颜色（包括 color-mix 和 oklch），Canvas 只接收计算值。 */
function readColors(root: HTMLElement) {
  const styles = getComputedStyle(root);
  const probe = root.ownerDocument.createElement("span");
  probe.hidden = true;
  root.appendChild(probe);
  const color = (token: string) => {
    probe.style.color = "var(" + token + ")";
    return getComputedStyle(probe).color;
  };
  try {
    return {
      accent: color("--mn-accent"),
      danger: color("--mn-danger"),
      muted: color("--mn-muted"),
      text: color("--mn-text"),
      border: color("--mn-border"),
      surface: color("--mn-surface"),
      grid: color("--mn-chart-grid"),
      mean: color("--mn-chart-mean"),
      top: color("--mn-chart-top"),
      bottom: color("--mn-chart-bottom"),
      fontFamily: styles.fontFamily,
      fontSize: Number.parseFloat(styles.getPropertyValue("--mn-font-xs")),
      radius: Number.parseFloat(styles.getPropertyValue("--mn-radius-sm")),
    };
  } finally {
    probe.remove();
  }
}

function areaGradient(top: string, bottom: string) {
  return (context: ScriptableContext<"line">): string | CanvasGradient => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return top;
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    return gradient;
  };
}

/** 作答量是次数，纵轴至少按整数步长撑开到 2 格。 */
function countScale(maxValue: number): { max: number; step: number } {
  const max = Math.max(1, maxValue);
  const step = Math.max(1, Math.ceil(max / 2));
  return { max: Math.max(step * 2, max), step };
}

export function trendSummary(stats: RangeStats, metric: TrendMetric): string {
  const values = [
    { key: "total", name: "作答次数", value: stats.total, delta: stats.totalDelta },
    { key: "wrong", name: "答错次数", value: stats.wrong, delta: stats.wrongDelta },
    { key: "accuracy", name: "正确率", value: stats.accuracy + "%", delta: stats.accuracyDelta },
  ];
  return `<div class="mn-trend-summary" role="group" aria-label="选择趋势指标">${values.map(item => {
    const unit = item.key === "accuracy" ? " 个百分点" : " 次";
    const difference = item.delta === 0 ? "持平" : (item.delta > 0 ? "+" : "") + item.delta + unit;
    return `<button type="button" class="mn-trend-option" data-trend="${item.key}" aria-pressed="${metric === item.key}">
      <span>${item.name}</span><strong>${item.value}</strong>
      ${stats.prevTotal ? `<small>较上期 <span>${difference}</span></small>` : ""}</button>`;
  }).join("")}</div>`;
}

function dailyMean(stats: RangeStats, metric: TrendMetric): number {
  return metric === "wrong" ? Number((stats.wrong / stats.days).toFixed(1)) : stats.dailyAverage;
}

export function trendCaption(stats: RangeStats, metric: TrendMetric): string {
  if (metric === "accuracy") return "每日正确率";
  const average = dailyMean(stats, metric);
  return `每日${metric === "wrong" ? "答错" : "作答"}次数<span class="mn-area-mean">日均 ${average} 次</span>`;
}

export function trendDescription(stats: RangeStats, metric: TrendMetric): string {
  const label = metric === "accuracy" ? "正确率" : metric === "wrong" ? "答错次数" : "作答次数";
  const value = metric === "accuracy" ? `${stats.accuracy}%` : `${metric === "wrong" ? stats.wrong : stats.total} 次`;
  const delta = metric === "accuracy" ? stats.accuracyDelta : metric === "wrong" ? stats.wrongDelta : stats.totalDelta;
  let comparison = "";
  if (stats.prevTotal && delta !== null) {
    const unit = metric === "accuracy" ? " 个百分点" : " 次";
    comparison = delta === 0 ? "，与上期持平" : `，较上期${delta > 0 ? "增加" : "减少"}${Math.abs(delta)}${unit}`;
  }
  return `近 ${stats.days} 天${label}${value}${comparison}。其中 ${stats.activeDays} 天有作答，连续学习 ${stats.streak} 天。`;
}

export function mountAnswerTrendChart(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  series: DayPoint[],
  stats: RangeStats,
  animate: boolean,
  metric: TrendMetric,
  pick?: TrendPick | null,
): AnswerTrendChart {
  const colors = readColors(root);
  const rate = metric === "accuracy";
  const wrong = metric === "wrong";
  const daily = series.map(point => {
    if (rate) return point.attempts ? Math.round(100 * point.correct / point.attempts) : null;
    return wrong ? point.wrong : point.attempts;
  });
  const color = wrong ? colors.danger : colors.accent;
  const average = dailyMean(stats, metric);
  const scale = rate ? { max: 100, step: 50 } : countScale(Math.max(...daily));
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const playIntro = animate && !canvas.ownerDocument.hidden;
  const chartWidth = canvas.parentElement?.clientWidth || canvas.clientWidth || 600;
  const narrow = chartWidth < 520;
  const labels = series.map((point) => point.date.slice(5));
  const maxTicks = series.length <= 7 ? 7 : series.length <= 30 ? 6 : 5;

  const config: ChartConfiguration<"line", (number | null)[], string> = {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: rate ? "每日正确率" : wrong ? "每日答错" : "每日作答",
          data: daily,
          borderColor: color,
          backgroundColor: wrong ? "transparent" : areaGradient(colors.top, colors.bottom),
          fill: !wrong,
          cubicInterpolationMode: "monotone",
          tension: 0.4,
          borderWidth: 2.5,
          pointRadius: pick?.pickable
            ? (context) => pick.selectedDay === series[context.dataIndex]?.date ? 6 : 3
            : 3,
          pointHoverRadius: 6,
          pointHitRadius: narrow ? 18 : 12,
          pointBackgroundColor: color,
          pointBorderColor: colors.surface,
          pointBorderWidth: 2,
          clip: 8,
          order: 2,
        },
        ...(rate ? [] : [{
          label: "均值",
          data: series.map(() => average),
          borderColor: colors.mean,
          backgroundColor: "transparent",
          fill: false,
          tension: 0,
          borderWidth: 1.5,
          borderDash: [5, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          pointHitRadius: 0,
          order: 0,
          animations: { x: { duration: 0 }, y: { duration: 0 } },
        }]),
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: playIntro ? 700 : 0, easing: "easeOutQuart" },
      onHover: (event, _elements, chart) => {
        if (!pick?.pickable) return;
        const native = event.native;
        const hits = native ? chart.getElementsAtEventForMode(native, "point", { intersect: true }, false) : [];
        chart.canvas.style.cursor = hits.length ? "pointer" : "default";
      },
      onClick: (event, _elements, chart) => {
        if (!pick?.pickable || !event.native) return;
        const hits = chart.getElementsAtEventForMode(event.native, "point", { intersect: true }, false);
        const point = series[hits[0]?.index ?? -1];
        if (point) pick.onPick(point.date);
      },
      transitions: {
        active: { animation: { duration: 250, easing: "easeOutQuart" } },
      },
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 8, right: 8, bottom: 0, left: 0 } },
      font: { family: colors.fontFamily, size: colors.fontSize },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: colors.surface,
          titleColor: colors.text,
          bodyColor: colors.muted,
          borderColor: colors.border,
          borderWidth: 1,
          padding: 10,
          cornerRadius: colors.radius,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true,
          titleFont: { family: colors.fontFamily, size: colors.fontSize, weight: 600 },
          bodyFont: { family: colors.fontFamily, size: colors.fontSize },
          filter: (item) => item.dataset.label !== "均值",
          callbacks: {
            title: (items) => {
              const point = series[items[0]?.dataIndex ?? -1];
              return point?.date || "";
            },
            label: (item) => {
              const point = series[item.dataIndex];
              if (!point) return "";
              if (rate) return `正确率 ${item.parsed.y}%（${point.attempts} 次中答对 ${point.correct} 次）`;
              return `作答 ${point.attempts} 次，答错 ${point.wrong} 次`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: colors.muted,
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: maxTicks,
            font: { family: colors.fontFamily, size: colors.fontSize },
          },
        },
        y: {
          min: 0,
          max: scale.max,
          grid: { color: colors.grid, drawTicks: false },
          border: { display: false },
          ticks: {
            callback: value => rate ? value + "%" : value,
            stepSize: scale.step,
            precision: 0,
            color: colors.muted,
            padding: 8,
            font: { family: colors.fontFamily, size: colors.fontSize },
          },
        },
      },
    },
  };

  return new Chart(canvas, config);
}
