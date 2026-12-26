import type { NotebookState } from "../types";
import { addDays, todayString } from "../utils";

export interface DayPoint {
  date: string;
  attempts: number;
  correct: number;
  wrong: number;
}

export function dayKey(timestamp: string): string {
  const value = String(timestamp || "");
  if (value.length <= 10) return value;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value.slice(0, 10) : todayString(date);
}

/** 按真实日期聚合作答流水；daily_log 可能滞后，统计一律以 attempts 为准。 */
export function dailySeries(state: NotebookState, today: string, days: number): DayPoint[] {
  const bucket = new Map<string, DayPoint>();
  for (const attempt of state.attempts) {
    const date = dayKey(attempt.timestamp);
    const point = bucket.get(date) || { date, attempts: 0, correct: 0, wrong: 0 };
    point.attempts += 1;
    if (attempt.is_correct) point.correct += 1;
    else point.wrong += 1;
    bucket.set(date, point);
  }
  const series: DayPoint[] = [];
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    series.push(bucket.get(date) || { date, attempts: 0, correct: 0, wrong: 0 });
  }
  return series;
}

export interface RangeStats {
  days: number;
  total: number;
  dailyAverage: number;
  correct: number;
  wrong: number;
  accuracy: number;
  activeDays: number;
  streak: number;
  longestStreak: number;
  best: DayPoint | null;
  /** 与前一个等长区间相比的绝对差值。 */
  prevTotal: number;
  totalDelta: number;
  wrongDelta: number;
  accuracyDelta: number | null;
}

/** 当前连续活跃天数：从今天（或昨天）往前数，中间断一天就停。 */
function streakOf(series: DayPoint[]): number {
  let streak = 0;
  for (let index = series.length - 1; index >= 0; index -= 1) {
    if (!series[index].attempts) {
      // 今天还没作答不算断签，继续看前一天。
      if (index === series.length - 1) continue;
      break;
    }
    streak += 1;
  }
  return streak;
}

function longestStreakOf(series: DayPoint[]): number {
  let longest = 0;
  let current = 0;
  for (const point of series) {
    current = point.attempts ? current + 1 : 0;
    longest = Math.max(longest, current);
  }
  return longest;
}

export function rangeStats(series: DayPoint[], prevSeries: DayPoint[]): RangeStats {
  const sum = (list: DayPoint[], key: "attempts" | "wrong") => list.reduce((total, point) => total + point[key], 0);
  const total = sum(series, "attempts");
  const correct = series.reduce((value, point) => value + point.correct, 0);
  const wrong = sum(series, "wrong");
  const prevTotal = sum(prevSeries, "attempts");
  const prevWrong = sum(prevSeries, "wrong");
  const accuracy = total ? Math.round((correct / total) * 100) : 0;
  const prevAccuracy = prevTotal ? Math.round(((prevTotal - prevWrong) / prevTotal) * 100) : 0;
  const best = series.reduce<DayPoint | null>((top, point) => (point.attempts > (top?.attempts || 0) ? point : top), null);
  return {
    days: series.length,
    total,
    dailyAverage: series.length ? Number((total / series.length).toFixed(1)) : 0,
    correct,
    wrong,
    accuracy,
    activeDays: series.filter((point) => point.attempts > 0).length,
    streak: streakOf(series),
    longestStreak: longestStreakOf(series),
    best,
    prevTotal,
    totalDelta: total - prevTotal,
    wrongDelta: wrong - prevWrong,
    accuracyDelta: total && prevTotal ? accuracy - prevAccuracy : null,
  };
}

export function previousSeries(state: NotebookState, today: string, days: number): DayPoint[] {
  return dailySeries(state, addDays(today, -days), days);
}
