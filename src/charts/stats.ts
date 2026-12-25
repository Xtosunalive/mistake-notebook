import type { ScannedFile } from "../types";
import { pathMatchesFolders, monthKey } from "../utils/misc";

/**
 * 图表与统计卡片的纯计算函数。
 * 对应反编译包中的 ru / lu / cu / hu / dr（以及 hr，见 utils/misc 的 monthKey）。
 */

/** 按月份统计「新建笔记」数量（以文件 ctime 落在哪个月为准） */
export function countNotesPerMonth(files: ScannedFile[], excludeFolders: string[], months: string[]): number[] {
  const counts = new Map(months.map((month) => [month, 0]));
  for (const file of files) {
    if (pathMatchesFolders(file.path, excludeFolders)) continue;
    const key = monthKey(new Date(file.ctime));
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return months.map((month) => counts.get(month) ?? 0);
}

/** 按月份统计「完成任务」数量（优先取 done 日期，其次取任务文本中的日期，最后取文件 mtime） */
export function countCompletedTasksPerMonth(
  files: ScannedFile[],
  excludeFolders: string[],
  months: string[],
): number[] {
  const counts = new Map(months.map((month) => [month, 0]));
  const earliest = months[0];
  for (const file of files) {
    if (pathMatchesFolders(file.path, excludeFolders)) continue;
    for (const task of file.tasks) {
      if (!task.completed) continue;
      let date = task.done;
      if (!date) {
        const m = task.text.match(/(\d{4}-\d{2}-\d{2})/);
        date = m?.[1];
      }
      if (!date) date = monthKey(new Date(file.mtime));
      if (date < earliest) continue;
      const key = date.slice(0, 7);
      if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return months.map((month) => counts.get(month) ?? 0);
}

/** 统计一级标签分布，取前 maxSlices 个，其余合并为「其它」 */
export function aggregateTopTags(
  files: ScannedFile[],
  excludeFolders: string[],
  maxSlices: number,
): { labels: string[]; data: number[] } {
  const counts = new Map<string, number>();
  for (const file of files) {
    if (pathMatchesFolders(file.path, excludeFolders)) continue;
    for (const tag of file.tags) {
      const top = tag.split("/")[0];
      counts.set(top, (counts.get(top) ?? 0) + 1);
    }
  }
  let labels = [...counts.keys()];
  let data = labels.map((label) => counts.get(label) ?? 0);
  if (labels.length > maxSlices) {
    const ranked = labels
      .map((label, index) => ({ l: label, v: data[index] }))
      .sort((a, b) => b.v - a.v);
    const rest = ranked.slice(maxSlices).reduce((sum, item) => sum + item.v, 0);
    labels = [...ranked.slice(0, maxSlices).map((item) => item.l), "其它"];
    data = [...ranked.slice(0, maxSlices).map((item) => item.v), rest];
  }
  return { labels, data };
}

/** 为 Y 轴算一个「整十」上限与步长（10 等分） */
export function niceAxisScale(maxValue: number): { max: number; step: number } {
  const max = Math.ceil(Math.max(maxValue, 1) / 10) * 10;
  return { max, step: max / 10 };
}