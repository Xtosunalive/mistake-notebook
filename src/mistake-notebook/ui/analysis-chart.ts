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
import type { ChartConfiguration, Plugin } from "chart.js";
import type { DayPoint, RangeStats } from "../domain/analysis";
import { t } from "../i18n";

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
      muted: color("--mn-muted"),
      text: color("--mn-text"),
      border: color("--mn-border"),
      surface: color("--mn-surface"),
      area: color("--mn-chart-area"),
      guide: color("--mn-chart-guide"),
      inverseBg: color("--mn-primary-bg"),
      inverseFg: color("--mn-primary-fg"),
      fontFamily: styles.fontFamily,
      fontSize: Number.parseFloat(styles.getPropertyValue("--mn-font-xs")),
      radius: Number.parseFloat(styles.getPropertyValue("--mn-radius-sm")),
    };
  } finally {
    probe.remove();
  }
}

export function trendDescription(stats: RangeStats, metric: TrendMetric): string {
  const label = metric === "accuracy" ? t("正确率") : metric === "wrong" ? t("答错次数") : t("作答次数");
  const value = metric === "accuracy" ? `${stats.accuracy}%` : t("{count} 次", { count: metric === "wrong" ? stats.wrong : stats.total });
  const delta = metric === "accuracy" ? stats.accuracyDelta : metric === "wrong" ? stats.wrongDelta : stats.totalDelta;
  let comparison = "";
  if (stats.prevTotal && delta !== null) {
    const unit = metric === "accuracy" ? t(" 个百分点") : t(" 次");
    comparison = delta === 0
      ? t("，与上期持平")
      : delta > 0
        ? t("，较上期增加{delta}{unit}", { delta: Math.abs(delta), unit })
        : t("，较上期减少{delta}{unit}", { delta: Math.abs(delta), unit });
  }
  return t("近 {days} 天{label}{value}{comparison}。其中 {activeDays} 天有作答，连续学习 {streak} 天。", {
    days: stats.days,
    label,
    value,
    comparison,
    activeDays: stats.activeDays,
    streak: stats.streak,
  });
}

function pointDateLabel(date: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  return t("{month}月{day}日", { month: Number(parts[1]), day: Number(parts[2]) });
}

/**
 * 点日期整列或底部日期标签都落到最近日期；90 天不可点。
 * Chart.js 默认只在绘图区、且命中圆点/柱体时触发，这里按横坐标算最近日期。
 */
export function pointAt(chart: AnswerTrendChart, x: number, y: number): string | null {
  const { chartArea, width } = chart;
  if (!chartArea || x < 0 || x > width || y < chartArea.top || y > chart.height) return null;
  const value = chart.scales.x.getValueForPixel(x);
  const label = typeof value === "number" ? chart.data.labels?.[Math.round(value)] : value;
  return typeof label === "string" && label ? label : null;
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
  const maxValue = Math.max(...daily.map(value => value ?? 0), 1);
  const scaleMax = maxValue * 1.2;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const playIntro = animate && !canvas.ownerDocument.hidden;
  const chartWidth = canvas.parentElement?.clientWidth || canvas.clientWidth || 600;
  const narrow = chartWidth < 520;
  const today = series[series.length - 1]?.date;
  const labels = series.map(point => point.date);
  const tickLabel = (index: number) => {
    const date = series[index]?.date;
    if (!date) return "";
    return date === today ? t("今天") : date.slice(5).replace("-", "/");
  };
  const maxTicks = series.length <= 7 ? 7 : series.length <= 30 ? 6 : 5;
  const paddingScale = chartWidth / 720;
  const isSelected = (index: number) => pick?.selectedDay === series[index]?.date;
  const pointRadius = pick?.pickable
    ? (context: { dataIndex: number }) => isSelected(context.dataIndex) ? 5.5 : 3
    : 3;
  const pointFill = (context: { dataIndex: number }) => isSelected(context.dataIndex) ? colors.accent : colors.surface;
  const pointStroke = (context: { dataIndex: number }) => isSelected(context.dataIndex) ? colors.surface : colors.accent;
  const pointStrokeWidth = (context: { dataIndex: number }) => isSelected(context.dataIndex) ? 2 : 1.6;

  const guidePlugin: Plugin<"line"> = {
    id: "mnDayGuide",
    beforeDatasetsDraw(chart) {
      if (!pick?.selectedDay) return;
      const index = series.findIndex(point => point.date === pick.selectedDay);
      if (index < 0) return;
      const x = chart.scales.x.getPixelForValue(index);
      const { top, bottom } = chart.chartArea;
      const { ctx } = chart;
      ctx.save();
      ctx.strokeStyle = colors.guide;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.restore();
    },
  };

  const dataset = {
    label: rate ? "每日正确率" : wrong ? "每日答错" : "每日作答",
    data: daily,
    borderColor: colors.text,
    backgroundColor: colors.area,
    fill: true,
    tension: 0,
    borderWidth: 1.8,
    pointRadius,
    pointHoverRadius: pointRadius,
    pointHitRadius: narrow ? 18 : 12,
    pointBackgroundColor: pointFill,
    pointHoverBackgroundColor: pointFill,
    pointBorderColor: pointStroke,
    pointHoverBorderColor: pointStroke,
    pointBorderWidth: pointStrokeWidth,
    pointHoverBorderWidth: pointStrokeWidth,
    clip: 8,
    order: 2,
  };
  dataset.label = t(dataset.label as "每日正确率" | "每日答错" | "每日作答");

  const config: ChartConfiguration<"line", (number | null)[], string> = {
    type: "line",
    data: {
      labels,
      datasets: [dataset],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: playIntro ? 700 : 0, easing: "easeOutQuart" },
      transitions: {
        active: { animation: { duration: 250, easing: "easeOutQuart" } },
      },
      interaction: { mode: "index", intersect: false },
      layout: {
        padding: {
          top: 16 * paddingScale,
          right: 14 * paddingScale,
          bottom: 0,
          left: 34 * paddingScale,
        },
      },
      font: { family: colors.fontFamily, size: colors.fontSize },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: pick?.pickable === true,
          backgroundColor: colors.inverseBg,
          titleColor: colors.inverseFg,
          bodyColor: colors.inverseFg,
          borderWidth: 0,
          caretSize: 0,
          caretPadding: 0,
          padding: 6,
          cornerRadius: colors.radius,
          displayColors: false,
          titleMarginBottom: 0,
          titleFont: { family: colors.fontFamily, size: colors.fontSize, weight: 500 },
          bodyFont: { family: colors.fontFamily, size: colors.fontSize, weight: 500 },
          callbacks: {
            title: () => [],
            label: (item) => {
              const point = series[item.dataIndex];
              if (!point) return "";
              const name = point.date === today
                ? t("今天（{date}）", { date: pointDateLabel(point.date) })
                : pointDateLabel(point.date);
              return t("{name}，作答 {attempts}，答错 {wrong}", { name, attempts: point.attempts, wrong: point.wrong });
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            callback: (_value, index) => tickLabel(index),
            color: (context) => isSelected(context.index) ? colors.text : colors.muted,
            font: (context) => ({
              family: colors.fontFamily,
              size: colors.fontSize,
              weight: isSelected(context.index) ? 600 : 400,
            }),
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: maxTicks,
          },
        },
        y: {
          min: 0,
          max: scaleMax,
          grid: {
            color: colors.border,
            drawTicks: false,
            tickLength: 0,
          },
          border: { display: false },
          ticks: {
            display: false,
            stepSize: scaleMax / 2,
          },
        },
      },
    },
    plugins: [guidePlugin],
  };

  const chart = new Chart(canvas, config) as AnswerTrendChart;

  if (pick?.pickable) {
    const fromEvent = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const x = (event.clientX - rect.left) * (chart.width / rect.width);
      const y = (event.clientY - rect.top) * (chart.height / rect.height);
      return pointAt(chart, x, y);
    };
    const onCanvasClick = (event: MouseEvent) => {
      const date = fromEvent(event);
      if (date) pick.onPick(date);
    };
    const onCanvasMove = (event: MouseEvent) => {
      canvas.style.cursor = fromEvent(event) ? "pointer" : "default";
    };
    const onCanvasLeave = () => {
      canvas.style.cursor = "default";
    };
    canvas.addEventListener("click", onCanvasClick);
    canvas.addEventListener("mousemove", onCanvasMove);
    canvas.addEventListener("mouseleave", onCanvasLeave);
    const destroy = chart.destroy.bind(chart);
    chart.destroy = () => {
      canvas.removeEventListener("click", onCanvasClick);
      canvas.removeEventListener("mousemove", onCanvasMove);
      canvas.removeEventListener("mouseleave", onCanvasLeave);
      destroy();
    };
  }

  return chart;
}