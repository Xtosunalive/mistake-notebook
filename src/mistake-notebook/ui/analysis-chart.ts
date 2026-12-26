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

export type AnswerTrendChart = Chart<"line", number[], string>;

interface TrendColors {
  accent: string;
  danger: string;
  muted: string;
  text: string;
  border: string;
  surface: string;
  fontFamily: string;
}

/** 从 .mn-root 的令牌里解析实际颜色；Canvas 不认 CSS 变量字符串。 */
function resolveToken(root: HTMLElement, token: string, fallback: string): string {
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.color = `var(${token})`;
  root.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color && color !== "rgba(0, 0, 0, 0)" ? color : fallback;
}

function readColors(root: HTMLElement): TrendColors {
  const styles = getComputedStyle(root);
  const fontFamily = styles.getPropertyValue("--mn-font").trim() || styles.fontFamily;
  return {
    accent: resolveToken(root, "--mn-accent", "gray"),
    danger: resolveToken(root, "--mn-danger", "gray"),
    muted: resolveToken(root, "--mn-muted", "gray"),
    text: resolveToken(root, "--mn-text", "black"),
    border: resolveToken(root, "--mn-border", "lightgray"),
    surface: resolveToken(root, "--mn-surface", "white"),
    fontFamily,
  };
}

function withAlpha(color: string, alpha: number): string {
  const match = color.match(/rgba?\(([^)]+)\)/i);
  if (!match) return color;
  const parts = match[1].split(/[,\s/]+/).map(Number).filter(Number.isFinite);
  if (parts.length < 3) return color;
  return ["rgba", "(", parts[0], ", ", parts[1], ", ", parts[2], ", ", alpha, ")"].join("");
}

function areaGradient(color: string, topAlpha: number, bottomAlpha: number) {
  return (context: ScriptableContext<"line">): string | CanvasGradient => {
    const { ctx, chartArea } = context.chart;
    if (!chartArea) return withAlpha(color, topAlpha);
    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    gradient.addColorStop(0, withAlpha(color, topAlpha));
    gradient.addColorStop(1, withAlpha(color, bottomAlpha));
    return gradient;
  };
}

/** 作答量是题数，纵轴至少按整数步长撑开到 2 格。 */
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
  const average = stats.total ? Number((stats.total / stats.days).toFixed(1)) : 0;
  const maxAttempts = Math.max(1, ...series.map((point) => point.attempts));
  const scale = countScale(maxAttempts);
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const chartWidth = canvas.parentElement?.clientWidth || canvas.clientWidth || 600;
  const narrow = chartWidth < 520;
  const labels = series.map((point) => point.date.slice(5));
  const maxTicks = series.length <= 7 ? 7 : series.length <= 30 ? 6 : 5;

  Chart.defaults.font.family = colors.fontFamily;
  Chart.defaults.font.size = 12;

  const config: ChartConfiguration<"line", number[], string> = {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "每日作答",
          data: series.map((point) => point.attempts),
          borderColor: colors.accent,
          backgroundColor: areaGradient(colors.accent, 0.35, 0.01),
          fill: true,
          tension: 0.4,
          borderWidth: 2.5,
          pointRadius: 3,
          pointHoverRadius: 6,
          pointHitRadius: narrow ? 18 : 12,
          pointBackgroundColor: colors.accent,
          pointBorderColor: colors.surface,
          pointBorderWidth: 2,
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
          order: 1,
        },
        {
          label: "均值",
          data: series.map(() => average),
          borderColor: withAlpha(colors.muted, 0.6),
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
      animation: animate && !reducedMotion ? { duration: 700, easing: "easeOutQuart" } : false,
      transitions: {
        active: { animation: { duration: 250, easing: "easeOutQuart" } },
      },
      interaction: { mode: "index", intersect: false },
      layout: { padding: { top: 8, right: 8, bottom: 0, left: 0 } },
      font: { family: colors.fontFamily, size: 12 },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: colors.surface,
          titleColor: colors.text,
          bodyColor: colors.muted,
          borderColor: colors.border,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8,
          boxWidth: 8,
          boxHeight: 8,
          usePointStyle: true,
          titleFont: { family: colors.fontFamily, size: 12, weight: 600 },
          bodyFont: { family: colors.fontFamily, size: 12 },
          filter: (item) => item.dataset.label !== "均值",
          callbacks: {
            title: (items) => {
              const point = series[items[0]?.dataIndex ?? -1];
              return point?.date || "";
            },
            label: (item) => {
              const point = series[item.dataIndex];
              if (!point) return "";
              if (item.dataset.label === "错题") return `错题 ${point.wrong} 题`;
              if (item.dataset.label === "每日作答") return `作答 ${point.attempts} 题，答对 ${point.correct}，答错 ${point.wrong}`;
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
            font: { family: colors.fontFamily, size: 12 },
          },
        },
        y: {
          min: 0,
          max: scale.max,
          grid: { color: withAlpha(colors.border, 0.55), drawTicks: false },
          border: { display: false },
          ticks: {
            stepSize: scale.step,
            precision: 0,
            color: colors.muted,
            padding: 8,
            font: { family: colors.fontFamily, size: 12 },
          },
        },
      },
    },
  };

  return new Chart(canvas, config);
}