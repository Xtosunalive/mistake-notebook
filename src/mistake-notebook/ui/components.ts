import { MESSAGES, t, type MessageKey } from "../i18n";
import type { Paper } from "../types";
import { escapeHtml } from "../utils";

function tx(text: string): string {
  return Object.prototype.hasOwnProperty.call(MESSAGES, text) ? t(text as MessageKey) : text;
}

export function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    due: t("待重做"),
    scheduled: t("巩固中"),
    mastered: t("已掌握"),
    archived: t("已归档"),
  };
  return labels[status] || status;
}

export function statusPill(status: string): string {
  return `<span class="mn-plain-status">${escapeHtml(statusLabel(status))}</span>`;
}

export function resultStatus(correct: boolean, label = ""): string {
  return `<span class="mn-plain-status">${escapeHtml(label ? tx(label) : (correct ? t("答对") : t("答错")))}</span>`;
}

export function emptyState(title: string, detail: string, action = ""): string {
  return `<div class="mn-empty"><strong>${escapeHtml(title)}</strong>${detail ? `<p>${escapeHtml(detail)}</p>` : ""}${action}</div>`;
}


export interface SearchBoxOptions {
  attrs?: string;
  placeholder: string;
  ariaLabel: string;
  value?: string;
  className?: string;
}

/** 共享搜索框：边框与聚焦态统一收在外层，内部 input 彻底去掉宿主默认边框与粗焦点环。 */
export function searchBox(options: SearchBoxOptions): string {
  const className = options.className ? ` ${options.className}` : "";
  const attrs = options.attrs ? ` ${options.attrs}` : "";
  const value = options.value ? ` value="${escapeHtml(options.value)}"` : "";
  return `<label class="mn-search-box${className}"><span class="mn-search-box-icon" data-icon="search" aria-hidden="true"></span><input type="search"${attrs}${value} placeholder="${escapeHtml(options.placeholder)}" aria-label="${escapeHtml(options.ariaLabel)}" autocomplete="off"></label>`;
}

// 表头措辞只在这里定义一次，三张表都引用它，避免同一概念出现多种列名。
export const TABLE_LABELS = {
  order: "#",
  time: "时间",
  type: "题型",
  stem: "题干",
  answer: "标准答案",
  responded: "作答",
  result: "判分",
  topics: "知识点",
  causes: "本次错因",
  pool: "导入方式",
  title: "错题",
  links: "关联卷",
  status: "状态",
  timeline: "作答时间线",
  due: "下次复习",
  action: "操作",
  scene: "来源 / 判分",
  item: "项目",
  field: "字段",
  current: "当前版本",
  deleted: "删除前版本",
} as const;

export interface DataTableColumn {
  key: string;
  label: string;
  width?: string;
  mono?: boolean;
  align?: "left" | "right";
  cellClass?: string;
  // 日期、编号这类短值不折行，避免「2026-12-30」被拆成两行。
  nowrap?: boolean;
  // 单元格 title 提示取自该行字段，用于题干这类需要看全文的列。
  titleKey?: string;
}

export interface DataTableOptions {
  columns: DataTableColumn[];
  // 行数据是已转义的 HTML 片段，转义由调用方负责。
  rows: Array<Record<string, string>>;
  empty: string;
}

export function dataTable({ columns, rows, empty }: DataTableOptions): string {
  const cellClasses = (column: DataTableColumn): string =>
    [column.mono ? "mn-mono" : "", column.align === "right" ? "mn-num" : "", column.nowrap ? "mn-nowrap" : "", column.cellClass || ""].filter(Boolean).join(" ");
  const head = columns.map((column) => `<th scope="col"${column.align === "right" ? ' class="mn-num"' : ""}>${escapeHtml(tx(column.label))}</th>`).join("");
  const cols = columns.some((column) => column.width)
    ? `<colgroup>${columns.map((column) => `<col${column.width ? ` style="width:${escapeHtml(column.width)}"` : ""}>`).join("")}</colgroup>`
    : "";
  const body = rows.length
    ? rows
        .map((row) => {
          const cells = columns.map((column) => {
            const classes = cellClasses(column);
            const title = column.titleKey ? row[column.titleKey] : "";
            return `<td${classes ? ` class="${classes}"` : ""}${title ? ` title="${title}"` : ""}>${row[column.key] ?? ""}</td>`;
          });
          return `<tr>${cells.join("")}</tr>`;
        })
        .join("")
    : `<tr><td colspan="${columns.length}" class="mn-table-empty">${escapeHtml(tx(empty))}</td></tr>`;
  return `<div class="mn-table-wrap"><table>${cols}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

export function paperListItem(paper: Paper, questionCount: number, wrongCount: number): string {
  return `<button type="button" class="mn-paper-item" data-open-paper="${escapeHtml(paper.id)}"><span><strong>${escapeHtml(paper.title)}</strong><small>${escapeHtml(t("{date}，共 {count} 题", { date: paper.created_at, count: questionCount }))}</small></span><span class="mn-paper-due">${escapeHtml(t("待复习 {count} 题", { count: wrongCount }))}</span></button>`;
}


export interface CollapsibleCardOptions {
  id: string;
  title?: string;
  /** 标头左侧自定义内容（如下划线指标页签）；提供时替代标题文本。 */
  headLead?: string;
  subtitle?: string;
  actions?: string;
  body: string;
  collapsed?: boolean;
  /** 嵌在父卡片正文里的无外框子板块。 */
  variant?: "nested";
  className?: string;
  titleAttr?: string;
}

// 统一模块卡片：标头仅保留标题、右侧操作区与折叠交互，正文由 WAAPI 驱动高度/内边距/透明度过渡。
const CARD_EASE = "cubic-bezier(0.42, 0, 0.58, 1)";
const CARD_DURATION_MIN = 240;
const CARD_DURATION_MAX = 320;
const CARD_DURATION_HEIGHT_MIN = 60;
const CARD_DURATION_HEIGHT_MAX = 310;

export function collapsibleCard(options: CollapsibleCardOptions): string {
  const collapsed = options.collapsed === true;
  const classes = ["mn-card", "mn-collapse-card", "is-collapsible", options.variant === "nested" ? "mn-card--nested" : "", options.className || "", collapsed ? "is-collapsed" : ""].filter(Boolean).join(" ");
  const titleAttr = options.titleAttr ? ` title="${escapeHtml(options.titleAttr)}"` : "";
  return `<section class="${classes}" data-collapse-card="${escapeHtml(options.id)}">
    <div class="mn-card-head" data-card-head="${escapeHtml(options.id)}" role="heading" aria-level="2" tabindex="0" aria-expanded="${!collapsed}">
      ${options.title ? `<span class="mn-card-head-title"${titleAttr}>${tx(options.title)}</span>` : ""}
      ${options.headLead ? `<div class="mn-card-head-lead">${options.headLead}</div>` : ""}
      ${options.subtitle ? `<span class="mn-card-head-sub">${escapeHtml(tx(options.subtitle))}</span>` : ""}
      ${options.actions ? `<div class="mn-card-head-actions" data-card-actions>${options.actions}</div>` : ""}
    </div>
    <div class="mn-card-body"${collapsed ? " hidden" : ""}>${options.body}</div>
  </section>`;
}

/** 给容器内所有统一卡片绑定标头点击/键盘收起；正文操作控件不触发折叠。 */
export interface ActionButtonOptions {
  label: string;
  variant?: "primary" | "subtle" | "danger";
  size?: "sm" | "md";
  icon?: string;
  attrs?: string;
  className?: string;
}

/** 全局共享动作按钮：统一高度、字号、图标位与主次变体，页面只传文案和动作。 */
export function actionButton(options: ActionButtonOptions): string {
  const variant = options.variant === "primary" ? "mn-primary" : options.variant === "danger" ? "mn-danger-button" : "mn-subtle";
  const size = options.size === "sm" ? "mn-button-sm" : "mn-button-md";
  const className = options.className ? ` ${options.className}` : "";
  const attrs = options.attrs ? ` ${options.attrs}` : "";
  return `<button class="mn-button ${variant} ${size}${className}" type="button"${attrs}>${options.icon ? `<span data-icon="${escapeHtml(options.icon)}" aria-hidden="true"></span>` : ""}<span>${tx(options.label)}</span></button>`;
}

export interface IconButtonOptions {
  icon: string;
  label: string;
  title?: string;
  attrs?: string;
  className?: string;
  size?: "sm" | "md";
}

/** 全局共享纯图标按钮：统一 32px/20px 两档触达尺寸，用 aria-label 与 title 说明动作。 */
export function iconButton(options: IconButtonOptions): string {
  const size = options.size === "sm" ? "mn-icon-button-sm" : "mn-icon-button-md";
  const className = options.className ? ` ${options.className}` : "";
  const attrs = options.attrs ? ` ${options.attrs}` : "";
  const label = tx(options.label);
  const title = escapeHtml(options.title ? tx(options.title) : label);
  return `<button class="mn-link-button mn-icon-link ${size}${className}" type="button"${attrs} title="${title}" aria-label="${escapeHtml(label)}" data-icon="${escapeHtml(options.icon)}"></button>`;
}

export interface FilterPopoverOptions {
  id: string;
  label?: string;
  placeholder: string;
  searchLabel: string;
  queryLabel: string;
  queryPlaceholder: string;
  queryAriaLabel: string;
  queryValue?: string;
  count?: number;
  showQuery?: boolean;
  showClear?: boolean;
  doneLabel?: string;
  manageLabel?: string;
}

/** 共享筛选弹层：输入搜候选，中间列表由调用方填充；题干搜索可收进弹层或放在工具条。 */
export function filterPopover(options: FilterPopoverOptions): string {
  const id = escapeHtml(options.id);
  const count = options.count ? ` ${options.count}` : "";
  const value = options.queryValue ? ` value="${escapeHtml(options.queryValue)}"` : "";
  const queryField = options.showQuery === false ? "" : `
        <div class="mn-pop-foot">
          <label class="mn-pop-label" for="${id}-query">${escapeHtml(tx(options.queryLabel))}</label>
          <input id="${id}-query" type="search" data-query placeholder="${escapeHtml(tx(options.queryPlaceholder))}" aria-label="${escapeHtml(tx(options.queryAriaLabel))}" autocomplete="off"${value}>
        </div>`;
  const actions = options.showClear || options.doneLabel || options.manageLabel ? `
        <div class="mn-pop-actions">
          ${options.showClear ? `<button class="mn-link-button" type="button" data-filter-clear>${escapeHtml(t("清除筛选"))}</button>` : ""}
          ${options.doneLabel ? `<button class="mn-button mn-subtle mn-button-sm" type="button" data-filter-done>${escapeHtml(tx(options.doneLabel))}</button>` : ""}
        </div>
        ${options.manageLabel ? `<button class="mn-pop-manage" type="button" data-manage-topics>${escapeHtml(tx(options.manageLabel))}</button>` : ""}` : "";
  return `<div class="mn-pop-anchor" data-filter-anchor="${id}">
    <button class="mn-filter-btn${options.count ? " has-count" : ""}" type="button" id="${id}-btn" data-filter-toggle aria-haspopup="true" aria-expanded="false">${escapeHtml(tx(options.label || "筛选"))}<span data-filter-count>${count}</span></button>
    <div class="mn-filter-pop" id="${id}-pop" data-filter-pop hidden>
      <label class="mn-pop-search"><span class="mn-search-box-icon" data-icon="search" aria-hidden="true"></span><input type="search" data-filter-search placeholder="${escapeHtml(tx(options.placeholder))}" aria-label="${escapeHtml(tx(options.searchLabel))}" autocomplete="off"></label>
      <div class="mn-pop-list" data-filter-list></div>
      ${queryField}${actions}
    </div>
  </div>`;
}

export interface AppliedFilterTag {
  kind: string;
  label: string;
}

export function appliedFilterTags(tags: AppliedFilterTag[], clearAttr: string): string {
  return tags.map(tag => `<button class="mn-applied-tag" type="button" ${clearAttr}="${escapeHtml(tag.kind)}" aria-label="${escapeHtml(t("清除筛选：{label}", { label: tag.label }))}"><span class="mn-applied-tag-label">${escapeHtml(tag.label)}</span><span class="mn-applied-tag-x" data-icon="x" aria-hidden="true"></span></button>`).join("");
}

export interface LinkButtonOptions {
  label: string;
  icon?: string;
  attrs?: string;
  className?: string;
}

/** 全局共享文字链接按钮（无底色，用于次级入口）。 */
export function linkButton(options: LinkButtonOptions): string {
  const className = options.className ? ` ${options.className}` : "";
  const attrs = options.attrs ? ` ${options.attrs}` : "";
  return `<button class="mn-link-button${className}" type="button"${attrs}>${options.icon ? `<span data-icon="${escapeHtml(options.icon)}" aria-hidden="true"></span>` : ""}<span>${tx(options.label)}</span></button>`;
}

export interface TaskRowOptions {
  /** div 用于行内还要放多个按钮的复习队列；button 用于整行可点的优先处理题单。 */
  tag?: "div" | "button";
  className?: string;
  attrs?: string;
  leading: string;
  title: string;
  meta?: string;
  actions?: string;
}

/** 全局共享待办任务行：统一 DOM 结构，页面只传数据与动作。 */
export function taskRow(options: TaskRowOptions): string {
  const tag = options.tag || "div";
  const textTag = tag === "button" ? "span" : "div";
  const classes = ["mn-task-row", options.className || ""].filter(Boolean).join(" ");
  const attrs = options.attrs ? ` ${options.attrs}` : "";
  const actions = options.actions && tag !== "button" ? `<div class="mn-task-actions">${options.actions}</div>` : "";
  const meta = options.meta ? `<${textTag} class="mn-task-src">${options.meta}</${textTag}>` : "";
  return `<${tag} class="${classes}"${attrs}>${options.leading}<${textTag} class="mn-task-text"><${textTag} class="mn-task-title-line">${options.title}</${textTag}></${textTag}>${actions}${meta}</${tag}>`;
}

export function bindCollapsibleCards(root: ParentNode, collapsed?: Set<string>, onChange?: () => void): void {
  const animations = new WeakMap<HTMLElement, Animation>();

  const clearBodyInline = (body: HTMLElement): void => {
    body.style.height = "";
    body.style.paddingTop = "";
    body.style.paddingBottom = "";
    body.style.opacity = "";
  };

  const settle = (body: HTMLElement, hidden: boolean, animation: Animation): void => {
    if (animations.get(body) !== animation) return;
    animations.delete(body);
    animation.cancel();
    clearBodyInline(body);
    body.hidden = hidden;
  };

  const toggleCard = (head: HTMLElement): void => {
    const card = head.closest<HTMLElement>("[data-collapse-card]");
    if (!card) {
      return;
    }
    const id = card.dataset.collapseCard || head.dataset.cardHead || "";
    const wasCollapsed = card.classList.contains("is-collapsed");
    const collapsedNext = !wasCollapsed;
    const body = card.querySelector<HTMLElement>(".mn-card-body");
    const beforeStyle = body ? getComputedStyle(body) : null;
    const before = body && beforeStyle
      ? {
          height: body.getBoundingClientRect().height,
          padTop: Number.parseFloat(beforeStyle.paddingTop) || 0,
          padBottom: Number.parseFloat(beforeStyle.paddingBottom) || 0,
          opacity: beforeStyle.display === "none" ? 0 : Number.parseFloat(beforeStyle.opacity) || 0,
        }
      : null;
    card.classList.toggle("is-collapsed", collapsedNext);
    head.setAttribute("aria-expanded", String(!collapsedNext));
    if (body && before && beforeStyle) {
      const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
      const previous = animations.get(body);
      previous?.cancel();
      animations.delete(body);
      clearBodyInline(body);
      if (wasCollapsed === collapsedNext || reducedMotion || typeof body.animate !== "function") {
        body.hidden = collapsedNext;
      } else {
        const padY = Number.parseFloat(beforeStyle.getPropertyValue("--mn-body-pad-y")) || before.padTop || 12;
        body.hidden = false;
        if (collapsedNext) {
          const from = before;
          const progress = Math.min(1, Math.max(0, (from.height - CARD_DURATION_HEIGHT_MIN) / (CARD_DURATION_HEIGHT_MAX - CARD_DURATION_HEIGHT_MIN)));
          const duration = Math.round(CARD_DURATION_MIN + (CARD_DURATION_MAX - CARD_DURATION_MIN) * progress);
          body.style.height = `${from.height}px`;
          body.style.paddingTop = `${from.padTop}px`;
          body.style.paddingBottom = `${from.padBottom}px`;
          body.style.opacity = String(from.opacity);
          const animation = body.animate(
            [
              { height: `${from.height}px`, paddingTop: `${from.padTop}px`, paddingBottom: `${from.padBottom}px`, opacity: String(from.opacity) },
              { height: "0px", paddingTop: "0px", paddingBottom: "0px", opacity: "0" },
            ],
            { duration, easing: CARD_EASE, fill: "forwards" },
          );
          animations.set(body, animation);
          const timer = window.setTimeout(() => settle(body, true, animation), duration + 240);
          animation.finished.then(() => {
            window.clearTimeout(timer);
            settle(body, true, animation);
          }).catch(() => window.clearTimeout(timer));
        } else {
          body.style.paddingTop = "0px";
          body.style.paddingBottom = "0px";
          const contentHeight = body.getBoundingClientRect().height;
          const targetHeight = contentHeight + padY * 2;
          const progress = Math.min(1, Math.max(0, (targetHeight - CARD_DURATION_HEIGHT_MIN) / (CARD_DURATION_HEIGHT_MAX - CARD_DURATION_HEIGHT_MIN)));
          const duration = Math.round(CARD_DURATION_MIN + (CARD_DURATION_MAX - CARD_DURATION_MIN) * progress);
          body.style.height = "0px";
          body.style.paddingTop = "0px";
          body.style.paddingBottom = "0px";
          body.style.opacity = "0";
          const animation = body.animate(
            [
              { height: "0px", paddingTop: "0px", paddingBottom: "0px", opacity: "0" },
              { height: `${targetHeight}px`, paddingTop: `${padY}px`, paddingBottom: `${padY}px`, opacity: "1" },
            ],
            { duration, easing: CARD_EASE, fill: "forwards" },
          );
          animations.set(body, animation);
          const timer = window.setTimeout(() => settle(body, false, animation), duration + 240);
          animation.finished.then(() => {
            window.clearTimeout(timer);
            settle(body, false, animation);
          }).catch(() => window.clearTimeout(timer));
        }
      }
    }
    if (collapsed) {
      if (collapsedNext) {
        collapsed.add(id);
      } else {
        collapsed.delete(id);
      }
    }
    onChange?.();
  };

  const onActivate = (event: Event): void => {
    const target = event.target as Element | null;
    if (!target) {
      return;
    }
    const head = target.closest<HTMLElement>("[data-card-head]");
    if (!head) {
      return;
    }
    if (target.closest("button, a, input, textarea, select, label")) {
      return;
    }
    toggleCard(head);
  };
  root.addEventListener("click", onActivate);
  root.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== "Enter" && key !== " ") {
      return;
    }
    const target = event.target as Element | null;
    if (!target || !target.matches("[data-card-head]")) {
      return;
    }
    event.preventDefault();
    toggleCard(target as HTMLElement);
  });
}
