import { setLucideIcon as setIcon } from "./lucide-icon";

/**
 * 仪表盘模块卡片（ModuleCard）。
 * 对应反编译包中的 at：统一的模块外壳 = 标题栏（图标 / 标题 / 刷新按钮 / 折叠按钮）+ 内容区。
 * 折叠与展开使用 Web Animations API 做高度过渡，系统开启「减少动态效果」时直接切换。
 */

export interface ModuleCardAction {
  icon: string;
  label: string;
  onClick: () => void;
}

export interface ModuleCardOptions {
  id: string;
  icon: string;
  title: string;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onCollapseChange?: (collapsed: boolean) => void;
  /** 新增：标题栏上的自定义操作按钮（如「新建任务」「新建项目」） */
  extraActions?: ModuleCardAction[];
  /** 标题栏样式：tabs 把切换标签直接嵌在标题栏内 */
  variant?: "default" | "tabs";
  /** 内容区去掉默认内边距（行自带左右内边距） */
  bodyFlush?: boolean;
}

/** 折叠动画参数（时长随内容高度变化） */
const ANIM_DURATION_MIN = 240;
const ANIM_DURATION_MAX = 320;
const ANIM_HEIGHT_MIN = 60;
const ANIM_HEIGHT_MAX = 310;
const ANIM_EASING = "cubic-bezier(0.42, 0, 0.58, 1)";
const ANIM_SETTLE_GRACE_MS = 240;

interface BodyBox {
  height: number;
  padTop: number;
  padBottom: number;
  opacity: number;
}

export class ModuleCard {
  root: HTMLElement;
  header: HTMLElement;
  headerExtra: HTMLElement;
  body: HTMLElement;

  private opts: ModuleCardOptions;
  private collapseBtn: HTMLButtonElement | null = null;
  private collapsed = false;
  private collapseAnim: Animation | null = null;
  private animTimer: number | null = null;
  private lastPointerType = "mouse";

  constructor(container: HTMLElement, opts: ModuleCardOptions) {
    this.opts = opts;
    const rootCls = [
      "jd-module",
      opts.variant === "tabs" ? "jd-module--tabs" : "",
      opts.bodyFlush ? "jd-module--flush-body" : "",
    ].filter(Boolean).join(" ");
    this.root = container.createDiv({ cls: rootCls, attr: { "data-module-id": opts.id } });
    this.header = this.root.createDiv({ cls: "jd-module-header" });
    this.header.setAttribute("role", "heading");
    this.header.setAttribute("aria-level", "2");

    const iconEl = this.header.createSpan({ cls: "jd-module-icon" });
    iconEl.setAttribute("aria-hidden", "true");
    setIcon(iconEl, opts.icon);
    this.header.createSpan({ cls: "jd-module-title", text: opts.title });
    this.headerExtra = this.header.createDiv({ cls: "jd-module-header-extra" });

    this.header.addEventListener("pointerdown", (ev) => {
      this.lastPointerType = ev.pointerType;
    });

    const actions = this.header.createDiv({ cls: "jd-module-actions" });

    for (const extra of opts.extraActions ?? []) {
      const actionBtn = actions.createEl("button", {
        cls: "jd-module-btn jd-module-add-btn",
        attr: { "aria-label": extra.label, "data-jd-tip": extra.label },
      });
      setIcon(actionBtn, extra.icon);
      actionBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        extra.onClick();
      });
    }

    if (opts.collapsible !== false) {
      this.root.addClass("is-collapsible");
      // 标题栏本身就是折叠/展开开关，不再额外放置重复的箭头按钮
      this.header.addEventListener("click", () => this.toggle());
    }

    this.body = this.root.createDiv({ cls: "jd-module-body" });
    this.setCollapsed(opts.defaultCollapsed === true, false);
  }

  get isCollapsed(): boolean {
    return this.collapsed;
  }

  toggle(): void {
    this.setCollapsed(!this.collapsed, true);
    const type = this.lastPointerType;
    if (type === "touch" || type === "pen") {
      (document.activeElement as HTMLElement | null)?.blur?.();
    } else if (type === "mouse" && document.activeElement === this.collapseBtn) {
      this.collapseBtn?.blur();
    }
  }

  setCollapsed(collapsed: boolean, animate = true): void {
    const wasCollapsed = this.collapsed;
    this.collapsed = collapsed;
    const body = this.body;
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!animate || wasCollapsed === collapsed || reduced || typeof body.animate !== "function") {
      this.root.toggleClass("is-collapsed", collapsed);
      this.settleImmediately(collapsed);
      this.collapseBtn?.setAttribute("aria-expanded", String(!collapsed));
      this.opts.onCollapseChange?.(collapsed);
      return;
    }

    const padY = Number.parseFloat(getComputedStyle(body).getPropertyValue("--jd-body-pad-y")) || 12;
    const from = measureBody(body);

    this.root.toggleClass("is-collapsed", collapsed);
    this.collapseBtn?.setAttribute("aria-expanded", String(!collapsed));

    let to: BodyBox;
    if (collapsed) {
      to = { height: 0, padTop: 0, padBottom: 0, opacity: 0 };
      body.style.display = "";
      applyBoxStyles(body, from);
    } else {
      body.style.display = "";
      body.style.height = "";
      body.style.paddingTop = "0px";
      body.style.paddingBottom = "0px";
      to = measureBody(body);
      to.height += padY * 2;
      to.padTop = padY;
      to.padBottom = padY;
      to.opacity = 1;
      applyBoxStyles(body, from);
    }

    const duration = collapseDuration(collapsed ? from.height : to.height);
    this.collapseAnim?.cancel();
    const anim = body.animate(
      [
        {
          height: `${from.height}px`,
          paddingTop: `${from.padTop}px`,
          paddingBottom: `${from.padBottom}px`,
          opacity: String(from.opacity),
        },
        {
          height: `${to.height}px`,
          paddingTop: `${to.padTop}px`,
          paddingBottom: `${to.padBottom}px`,
          opacity: String(to.opacity),
        },
      ],
      { duration, easing: ANIM_EASING, fill: "forwards" },
    );
    this.collapseAnim = anim;
    if (this.animTimer !== null) window.clearTimeout(this.animTimer);
    this.animTimer = window.setTimeout(() => {
      this.animTimer = null;
      if (this.collapseAnim !== anim) return;
      try {
        anim.finish();
      } catch (e) {
        this.settle(anim);
      }
    }, duration + ANIM_SETTLE_GRACE_MS);
    anim.finished.then(() => this.settle(anim)).catch(() => {});
    this.opts.onCollapseChange?.(collapsed);
  }

  private settle(anim: Animation): void {
    if (this.collapseAnim !== anim) return;
    this.collapseAnim = null;
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
      this.animTimer = null;
    }
    const body = this.body;
    anim.cancel();
    clearBodyStyles(body);
    body.style.display = this.collapsed ? "none" : "";
  }

  private settleImmediately(collapsed: boolean): void {
    const body = this.body;
    if (this.animTimer !== null) {
      window.clearTimeout(this.animTimer);
      this.animTimer = null;
    }
    const anim = this.collapseAnim;
    this.collapseAnim = null;
    if (anim) anim.cancel();
    clearBodyStyles(body);
    body.style.display = collapsed ? "none" : "";
  }
}

/** 根据目标高度把折叠动画时长在 240–320ms 之间线性插值 */
function collapseDuration(height: number): number {
  const span = ANIM_HEIGHT_MAX - ANIM_HEIGHT_MIN;
  const e = (height - ANIM_HEIGHT_MIN) / span;
  const s = Math.min(1, Math.max(0, e));
  return Math.round(ANIM_DURATION_MIN + (ANIM_DURATION_MAX - ANIM_DURATION_MIN) * s);
}

/** 读取内容区当前的盒模型关键指标 */
function measureBody(body: HTMLElement): BodyBox {
  const cs = getComputedStyle(body);
  return {
    height: body.getBoundingClientRect().height,
    padTop: Number.parseFloat(cs.paddingTop) || 0,
    padBottom: Number.parseFloat(cs.paddingBottom) || 0,
    opacity: cs.display === "none" ? 0 : Number.parseFloat(cs.opacity) || 0,
  };
}

function applyBoxStyles(el: HTMLElement, box: BodyBox): void {
  el.style.height = `${box.height}px`;
  el.style.paddingTop = `${box.padTop}px`;
  el.style.paddingBottom = `${box.padBottom}px`;
  el.style.opacity = String(box.opacity);
}

function clearBodyStyles(el: HTMLElement): void {
  el.style.height = "";
  el.style.paddingTop = "";
  el.style.paddingBottom = "";
  el.style.opacity = "";
}