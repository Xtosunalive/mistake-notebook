import { setLucideIcon as setIcon } from "../ui/lucide-icon";
import type { DashboardData, StatCardsContext } from "../types";
import { animateNumber, prefersReducedMotion } from "../utils/motion";

/**
 * 「数据统计」卡片：创建笔记数 / 完成任务数。
 * 首次渲染或数据变化时数字从 0 滚动到目标值。
 */

interface StatCardDef {
  icon: string;
  raw: number;
  fmt: (value: number) => string;
  label: string;
  color: string;
}

export class StatCards {
  private bodyEl: HTMLElement;
  private lastSignature = "";

  constructor(bodyEl: HTMLElement) {
    this.bodyEl = bodyEl;
  }

  update(data: DashboardData, ctx: StatCardsContext): void {
    const mode = ctx.animation ?? "always";
    const completedTasks = ctx.completedTasks ?? data.completedTasks;
    const signature = `${data.files.length}|${completedTasks}`;
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (mode === "auto" && !changed) return;
    const animate = (mode === "always" || (mode === "auto" && changed)) && !prefersReducedMotion();

    this.bodyEl.empty();
    const cards: StatCardDef[] = [
      {
        icon: "file-text",
        raw: data.files.length,
        fmt: (value) => `${Math.round(value).toLocaleString()} 篇`,
        label: "创建笔记",
        color: "var(--jd-data-blue)",
      },
      {
        icon: "check-circle",
        raw: completedTasks,
        fmt: (value) => `${Math.round(value).toLocaleString()} 条`,
        label: "完成任务",
        color: "var(--jd-data-purple)",
      },
    ];
    const grid = this.bodyEl.createDiv({ cls: "jd-stat-cards" });
    for (const def of cards) {
      const card = grid.createDiv({ cls: "jd-stat-card" });
      card.style.setProperty("--card-color", def.color);
      if (def.label === "完成任务" && ctx.onCompletedTasksClick) {
        card.addClass("is-clickable");
        card.setAttribute("role", "button");
        card.setAttribute("tabindex", "0");
        card.setAttribute("aria-label", "查看已完成任务");
        card.setAttribute("data-jd-tip", "查看已完成任务");
        card.addEventListener("click", () => ctx.onCompletedTasksClick?.());
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            ctx.onCompletedTasksClick?.();
          }
        });
      }
      const icon = card.createDiv({ cls: "jd-stat-icon" });
      setIcon(icon, def.icon);
      icon.setAttribute("aria-hidden", "true");
      const content = card.createDiv({ cls: "jd-stat-content" });
      const valueEl = content.createDiv({ cls: "jd-stat-value", text: def.fmt(0) });
      content.createDiv({ cls: "jd-stat-label", text: def.label });
      if (animate && def.raw > 0) animateNumber(valueEl, def.raw, def.fmt);
      else valueEl.setText(def.fmt(def.raw));
    }
  }
}