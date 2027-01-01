import { getLocale, t } from "../i18n";

/** 自适应分页：按容器剩余高度算每页条数，最少 5 条，resize / 折叠变化时重算并保住当前页首条锚点。 */
export interface PageState {
  page: number;
  size: number;
}

export interface PageMetrics {
  row: number;
  rowNarrow: number;
  reserve: number;
  min?: number;
  max?: number;
}

export interface PageSlice<T> {
  items: T[];
  page: number;
  size: number;
  pages: number;
  total: number;
}

const DEFAULT_MIN = 5;
const DEFAULT_MAX = 40;
const NARROW_WIDTH = 560;

/** 量锚点上方剩余高度；锚点不可见（卡片收起或视图不在屏上）时沿用上次条数。 */
export function fitPageSize(anchor: HTMLElement | null, metrics: PageMetrics, previous = 0): number {
  const min = metrics.min ?? DEFAULT_MIN;
  const max = metrics.max ?? DEFAULT_MAX;
  const rects = anchor?.getClientRects();
  if (!anchor || !rects || !rects.length) return previous >= min ? Math.min(previous, max) : min;
  const rect = anchor.getBoundingClientRect();
  if (!rect.height && !rect.width) return previous >= min ? Math.min(previous, max) : min;
  const row = rect.width <= NARROW_WIDTH ? metrics.rowNarrow : metrics.row;
  const available = window.innerHeight - rect.top - metrics.reserve;
  return Math.max(min, Math.min(max, Math.floor(available / row)));
}

/** 切页并同步 state；条数变化时按上一页首条在列表中的比例重定位，避免跳丢。 */
export function paginate<T>(list: T[], state: PageState, anchor: HTMLElement | null, metrics: PageMetrics): PageSlice<T> {
  const previous = state.size;
  const size = fitPageSize(anchor, metrics, previous);
  if (previous && previous !== size) state.page = Math.floor((state.page * previous) / size);
  state.size = size;
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / size));
  if (state.page >= pages) state.page = pages - 1;
  if (state.page < 0) state.page = 0;
  const start = state.page * size;
  return { items: list.slice(start, start + size), page: state.page, size, pages, total };
}

/** 分页条：常驻「每页 N 条」，多页时给上一页/下一页（纯文字，无箭头图标）。 */
export function pagerHtml(pageAttr: string, slice: PageSlice<unknown>): string {
  if (!slice.total) return "";
  const sizeText = getLocale() === "zh"
    ? `每页 <span class="mn-pager-num">${slice.size}</span> 条`
    : t("每页 {count} 条", { count: `<span class="mn-pager-num">${slice.size}</span>` });
  const size = `<span class="mn-pager-size">${sizeText}</span>`;
  if (slice.pages <= 1) return `<div class="mn-pager">${size}</div>`;
  return `<div class="mn-pager">${size}<button class="mn-button mn-subtle mn-button-sm" type="button" ${pageAttr}="prev"${slice.page === 0 ? " disabled" : ""}>${t("上一页")}</button><span class="mn-pager-num">${slice.page + 1} / ${slice.pages}</span><button class="mn-button mn-subtle mn-button-sm" type="button" ${pageAttr}="next"${slice.page >= slice.pages - 1 ? " disabled" : ""}>${t("下一页")}</button></div>`;
}

/** 读取分页条点击方向；不是分页按钮时返回 null。 */
export function pagerStep(event: Event, pageAttr: string): -1 | 1 | null {
  const target = event.target as HTMLElement | null;
  const button = target?.closest<HTMLElement>(`[${pageAttr}]`);
  if (!button || (button as HTMLButtonElement).disabled) return null;
  return button.getAttribute(pageAttr) === "next" ? 1 : -1;
}