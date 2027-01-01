import { t } from "../i18n";

/** 全局统一分页状态：固定每页 10 条，多页时渲染标准页码按钮（shadcn/ui / Ant Design 规范）。 */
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

export const DEFAULT_PAGE_SIZE = 10;

/** 生成标准分页页码序列（0-based 页码 + 省略号）：始终保留首尾页与当前页左右邻页。 */
export function pageTokens(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index);
  const tokens: Array<number | "ellipsis"> = [0];
  const left = Math.max(1, current - 1);
  const right = Math.min(total - 2, current + 1);
  if (left > 1) tokens.push("ellipsis");
  for (let index = left; index <= right; index += 1) tokens.push(index);
  if (right < total - 2) tokens.push("ellipsis");
  tokens.push(total - 1);
  return tokens;
}

/** 统一切页并同步 state：全站固定每页 DEFAULT_PAGE_SIZE 条，保证各页面显示条目数一致。 */
export function paginate<T>(
  list: T[],
  state: PageState,
  _anchor?: HTMLElement | null,
  _metrics?: PageMetrics,
): PageSlice<T> {
  const size = DEFAULT_PAGE_SIZE;
  state.size = size;
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / size));
  if (state.page >= pages) state.page = pages - 1;
  if (state.page < 0) state.page = 0;
  const start = state.page * size;
  return { items: list.slice(start, start + size), page: state.page, size, pages, total };
}

/** 全局统一分页条：仅在多页时显示分页按钮（上一页 + 页码按钮 + 下一页），不展示每页条数文字。 */
export function pagerHtml(pageAttr: string, slice: PageSlice<unknown>): string {
  if (slice.pages <= 1) return "";
  const buttons = pageTokens(slice.page, slice.pages).map((token) => {
    if (token === "ellipsis") return `<span class="mn-pager-ellipsis" aria-hidden="true">…</span>`;
    const active = token === slice.page;
    return `<button class="mn-button ${active ? "mn-primary" : "mn-subtle"} mn-button-sm mn-pager-btn${active ? " is-active" : ""}" type="button" ${pageAttr}="${token}"${active ? ' aria-current="page"' : ""}>${token + 1}</button>`;
  }).join("");
  return `<nav class="mn-pager" aria-label="${t("分页")}"><button class="mn-button mn-subtle mn-button-sm mn-pager-nav" type="button" ${pageAttr}="prev"${slice.page === 0 ? " disabled" : ""}>${t("上一页")}</button>${buttons}<button class="mn-button mn-subtle mn-button-sm mn-pager-nav" type="button" ${pageAttr}="next"${slice.page >= slice.pages - 1 ? " disabled" : ""}>${t("下一页")}</button></nav>`;
}

/** 处理分页条点击（上一页 / 下一页 / 指定页码），页码变化时返回 true。 */
export function applyPagerClick(event: Event, pageAttr: string, state: PageState): boolean {
  const target = event.target as HTMLElement | null;
  const button = target?.closest<HTMLButtonElement>(`[${pageAttr}]`);
  if (!button || button.disabled) return false;
  const value = button.getAttribute(pageAttr);
  if (value === "prev") {
    state.page = Math.max(0, state.page - 1);
    return true;
  }
  if (value === "next") {
    state.page += 1;
    return true;
  }
  const page = Number.parseInt(value || "", 10);
  if (!Number.isInteger(page) || page < 0 || page === state.page) return false;
  state.page = page;
  return true;
}
