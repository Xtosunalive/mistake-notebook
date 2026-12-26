import {
  BarController,
  BarElement,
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

Chart.register(BarController, BarElement, CategoryScale, LinearScale, LineController, LineElement, PointElement, Filler, Tooltip);

export type AnswerTrendChart = Chart<"line", number[], string>;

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

export function mountAnswerTrendChart(
  canvas: HTMLCanvasElement,
  root: HTMLElement,
  series: DayPoint[],
  stats: RangeStats,
  animate: boolean,
): AnswerTrendChart {
  const colors = readColors(root);
  const average = stats.dailyAverage;
  const maxAttempts = Math.max(1, ...series.map((point) => point.attempts));
  const scale = countScale(maxAttempts);
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const playIntro = animate && !canvas.ownerDocument.hidden;
  const chartWidth = canvas.parentElement?.clientWidth || canvas.clientWidth || 600;
  const narrow = chartWidth < 520;
  const labels = series.map((point) => point.date.slice(5));
  const maxTicks = series.length <= 7 ? 7 : series.length <= 30 ? 6 : 5;

  const config: ChartConfiguration<"line", number[], string> = {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "每日作答",
          data: series.map((point) => point.attempts),
          borderColor: colors.accent,
          backgroundColor: areaGradient(colors.top, colors.bottom),
          fill: true,
          tension: 0.4,
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 6,
          pointHitRadius: narrow ? 18 : 12,
          pointBackgroundColor: colors.accent,
          pointBorderColor: colors.surface,
          pointBorderWidth: 2,
          clip: 8,
          order: 2,
        },
        {
          label: "错题",
          data: series.map((point) => point.wrong),
          borderColor: colors.danger,
          backgroundColor: "transparent",
          fill: false,
          tension: 0.4,
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 5,
          pointHitRadius: narrow ? 18 : 12,
          pointBackgroundColor: colors.danger,
          pointBorderColor: colors.surface,
          pointBorderWidth: 2,
          clip: 8,
          order: 1,
        },
        {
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
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: reducedMotion ? false : { duration: playIntro ? 700 : 0, easing: "easeOutQuart" },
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
              if (item.dataset.label === "错题") return `答错 ${point.wrong} 次`;
              if (item.dataset.label === "每日作答") return `作答 ${point.attempts} 次，答对 ${point.correct}，答错 ${point.wrong}`;
              return "";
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

/** 每行有独立的标签和按钮，长标签可以换行。各行使用同一量程，翻页与筛选时保持可比。 */
export function mountTagBar(canvas: HTMLCanvasElement, value: number, max: number) {
  const style = getComputedStyle(canvas);
  return new Chart(canvas, {
    type: "bar",
    data: {
      labels: [""],
      datasets: [{
        data: [value],
        backgroundColor: style.color,
        borderSkipped: false,
        borderRadius: Number.parseFloat(style.getPropertyValue("--mn-radius-sm")),
        barPercentage: 1,
        categoryPercentage: 1,
      }],
    },
    options: {
      indexAxis: "y",
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      events: [],
      plugins: { tooltip: { enabled: false }, legend: { display: false } },
      scales: { x: { min: 0, max, display: false }, y: { display: false } },
    },
  });
}
