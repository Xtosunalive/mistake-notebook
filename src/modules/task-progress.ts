import type { AnimationMode, DashboardData, ProgressScope, ProgressStats, TaskProgressRange } from "../types";
import { pathMatchesFolders, monthKey } from "../utils/misc";

/**
 * 「任务进度」卡片。
 * 对应反编译包中的 Re / gi，以及纯计算函数 qr（computeTaskProgress）。
 *
 * 口径：
 *  - 已完成：只统计完成日期（done / 文本日期 / 文件 mtime）落在本月的任务；
 *  - 待办：library 口径下统计全库未完成任务；month 口径下只统计本月新建或更新过的文件里的未完成任务。
 *  - 接入任务池后，优先使用任务池按「本周 / 本月」传入的统计覆盖值。
 */

/** 进度条填充动画时长（毫秒） */
export const PROGRESS_FILL_MS = 1200;

/** 计算指定年月的任务进度 */
export function computeTaskProgress(
  data: DashboardData,
  excludeFolders: string[],
  year: number,
  month: number,
  scope: ProgressScope = "library",
): ProgressStats {
  const currentMonth = `${year}-${String(month).padStart(2, "0")}`;
  const inCurrentMonth = (mtime: number, ctime: number) =>
    monthKey(new Date(mtime)) === currentMonth || monthKey(new Date(ctime)) === currentMonth;

  let done = 0;
  let pending = 0;
  for (const file of data.files) {
    if (pathMatchesFolders(file.path, excludeFolders)) continue;
    const skipPending = scope === "month" && !inCurrentMonth(file.mtime, file.ctime);
    for (const task of file.tasks) {
      if (!task.completed) {
        if (!skipPending) pending++;
        continue;
      }
      const completedMonth = task.done ?? extractTaskDate(task) ?? monthKey(new Date(file.mtime));
      if (completedMonth.startsWith(currentMonth)) done++;
    }
  }
  const total = done + pending;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return { done, pending, total, pct };
}

function extractTaskDate(task: { text: string }): string | undefined {
  const m = task.text.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : undefined;
}

export interface TaskProgressOptions {
  onRangeChange?: (range: TaskProgressRange) => void;
  /** 标题栏里的标签容器（与标题同一行） */
  headerEl?: HTMLElement;
}

export class TaskProgress {
  private bodyEl: HTMLElement;
  private headEl: HTMLElement;
  private rangeButtons = new Map<TaskProgressRange, HTMLElement>();
  private rangeEl: HTMLElement;
  private statsEl: HTMLElement;
  private trackEl: HTMLElement;
  private fillEl: HTMLElement;
  private labelEl: HTMLElement;
  private onRangeChange?: (range: TaskProgressRange) => void;
  private rollToken = 0;
  private lastSignature = "";

  constructor(container: HTMLElement, options: TaskProgressOptions = {}) {
    this.bodyEl = container;
    this.onRangeChange = options.onRangeChange;
    const root = container.createDiv({ cls: "jd-progress" });
    this.headEl = options.headerEl ?? root.createDiv({ cls: "jd-progress-head" });
    if (!options.headerEl) this.headEl.addClass("jd-progress-head");
    const rangeEl = this.headEl.createDiv({ cls: "jd-header-tabs", attr: { role: "group", "aria-label": "任务进度统计周期" } });
    for (const [value, label] of [
      ["week", "本周"],
      ["month", "本月"],
    ] as const) {
      const btn = rangeEl.createEl("button", {
        cls: "jd-header-tab",
        text: label,
        attr: { type: "button", "aria-pressed": "false" },
      });
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.onRangeChange?.(value);
      });
      this.rangeButtons.set(value, btn);
    }
    this.rangeEl = rangeEl;
    this.statsEl = root.createDiv({ cls: "jd-progress-stats" });
    this.trackEl = root.createDiv({ cls: "jd-progress-track" });
    this.fillEl = this.trackEl.createDiv({ cls: "jd-progress-fill" });
    this.labelEl = this.trackEl.createDiv({ cls: "jd-progress-label" });
  }

  update(
    data: DashboardData,
    excludeFolders: string[],
    scope: ProgressScope = "library",
    animation: AnimationMode = "always",
    statsOverride?: ProgressStats,
  ): void {
    const now = new Date();
    const stats =
      statsOverride ??
      computeTaskProgress(data, excludeFolders, now.getFullYear(), now.getMonth() + 1, scope);
    const range = stats.periodRange;
    const periodName = range === "week" ? "本周" : range === "month" ? "本月" : "";
    const signature = `${stats.done}|${stats.pending}|${stats.total}|${scope}|${range ?? ""}|${stats.periodLabel ?? ""}`;
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (animation === "auto" && !changed) return;
    const animate = animation === "always" || (animation === "auto" && changed);

    this.headEl.toggleClass("is-hidden", !range);
    this.rangeEl?.toggleClass("is-hidden", !range);
    if (range) {
      for (const [value, btn] of this.rangeButtons) {
        const active = value === range;
        btn.toggleClass("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      }
    }

    if (stats.total === 0) {
      this.renderStatus(`${periodName}任务进度：暂无任务`);
      return;
    }
    if (stats.pending === 0) {
      this.renderStatus(`${periodName}任务进度：已完成 ${stats.done} 项，当前暂无待办`);
      return;
    }
    this.statsEl.removeClass("is-hidden");
    this.labelEl.removeClass("is-hidden");

    const scopeLabel = range
      ? range === "week"
        ? "本周完成 ÷（本周完成 + 当前待办）"
        : "本月完成 ÷（本月完成 + 当前待办）"
      : scope === "month"
        ? "只看当月（本月完成 ÷ 本月待办）"
        : "全库分母（本月完成 ÷ 全库待办）";

    this.statsEl.innerHTML = `<span>已完成 <b>${stats.done}</b></span><span class="jd-sep">·</span><span>待办 <b>${stats.pending}</b></span><span class="jd-sep">·</span><span>完成率 <b class="jd-pct-num">${stats.pct}%</b></span>`;
    this.trackEl.setAttribute("role", "progressbar");
    this.trackEl.setAttribute("aria-valuemin", "0");
    this.trackEl.setAttribute("aria-valuemax", "100");
    this.trackEl.setAttribute("aria-valuenow", String(stats.pct));
    this.trackEl.setAttribute(
      "aria-label",
      `${periodName || "本月"}任务进度：总任务 ${stats.total}，已完成 ${stats.done}，待办 ${stats.pending}，完成率 ${stats.pct}%（口径：${scopeLabel}）`,
    );
    this.fillEl.toggleClass("jd-fill--low", stats.pct < 33);
    this.fillEl.toggleClass("jd-fill--mid", stats.pct >= 33 && stats.pct < 66);
    this.fillEl.toggleClass("jd-fill--ok", stats.pct >= 66);
    this.labelEl.toggleClass("at-end", stats.pct >= 90);

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate && !reduced && stats.pct > 0) {
      this.playFill(stats.pct);
      this.rollPct(0, stats.pct);
    } else {
      this.setFinal(stats.pct);
    }
  }

  /** 暂无任务或已全部完成：只保留空进度条，不显示文案和虚假的 100% */
  private renderStatus(ariaLabel: string): void {
    this.rollToken++;
    for (const anim of this.fillEl.getAnimations()) anim.cancel();
    this.fillEl.style.width = "0%";
    this.fillEl.removeClass("jd-fill--low");
    this.fillEl.removeClass("jd-fill--mid");
    this.fillEl.removeClass("jd-fill--ok");
    this.labelEl.removeClass("at-end");
    this.labelEl.removeClass("is-hidden");
    this.labelEl.setText("0%");
    this.statsEl.addClass("is-hidden");
    this.statsEl.empty();
    this.trackEl.setAttribute("role", "progressbar");
    this.trackEl.setAttribute("aria-valuemin", "0");
    this.trackEl.setAttribute("aria-valuemax", "100");
    this.trackEl.setAttribute("aria-valuenow", "0");
    this.trackEl.setAttribute("aria-label", ariaLabel);
  }

  private setFinal(pct: number): void {
    for (const anim of this.fillEl.getAnimations()) anim.cancel();
    this.fillEl.style.width = `${pct}%`;
    this.labelEl.setText(`${pct}%`);
    const num = this.statsEl.querySelector(".jd-pct-num");
    if (num) num.textContent = `${pct}%`;
  }

  private playFill(pct: number): void {
    for (const anim of this.fillEl.getAnimations()) anim.cancel();
    this.fillEl.style.width = `${pct}%`;
    const from = Math.max(0, pct - 60);
    this.fillEl.animate([{ width: `${from}%` }, { width: `${pct}%` }], {
      duration: PROGRESS_FILL_MS,
      easing: "cubic-bezier(0.33, 1, 0.68, 1)",
      fill: "both",
    });
  }

  destroy(): void {
    this.rollToken++;
    for (const anim of this.fillEl.getAnimations()) anim.cancel();
  }

  /** 完成率数字从 from 滚动到 to */
  private rollPct(from: number, to: number): void {
    const token = ++this.rollToken;
    const num = this.statsEl.querySelector(".jd-pct-num");
    const start = performance.now();
    const step = (now: number) => {
      if (token !== this.rollToken) return;
      const t = Math.min((now - start) / PROGRESS_FILL_MS, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const shown = Math.round(from + (to - from) * eased);
      this.labelEl.setText(`${shown}%`);
      if (num != null && num.isConnected) num.textContent = `${shown}%`;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
}
