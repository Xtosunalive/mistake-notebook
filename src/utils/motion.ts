/**
 * 动效工具：数字滚动、列表逐项入场、Chart.js 动画参数。
 * 对应反编译包中的 lr / En / ni / iu / Pe。
 */

/** 数字滚动与图表入场统一时长（毫秒） */
export const ANIMATION_MS = 700;

/** 用户系统是否开启了「减少动态效果」 */
export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 生成 Chart.js 动画配置：开启且系统未要求减弱动效时返回配置，否则 false */
export function animationOptionFor(enabled: boolean): false | { duration: number; easing: string } {
  return enabled && !prefersReducedMotion()
    ? { duration: ANIMATION_MS, easing: "easeOutQuart" }
    : false;
}

/** 在元素上把数字从 0 滚动到 raw，用 format 渲染每一帧文本 */
export function animateNumber(el: HTMLElement, raw: number, format: (value: number) => string): void {
  const start = performance.now();
  const tick = (now: number) => {
    if (!el.isConnected) return;
    const t = Math.min((now - start) / ANIMATION_MS, 1);
    const eased = 1 - Math.pow(1 - t, 4);
    el.textContent = format(raw * eased);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * 给容器内匹配 selector 的子元素加上逐项入场动画（jd-anim-in）。
 * 依赖 styles.css 中的 @keyframes jd-anim-in 与 --jd-delay 变量。
 */
export function animateIn(
  container: HTMLElement,
  selector: string,
  enabled: boolean,
  startDelay = 0,
  stagger = 26,
): void {
  if (!enabled || prefersReducedMotion()) return;
  const items = Array.from(container.querySelectorAll<HTMLElement>(selector));
  for (const item of items) item.classList.remove("jd-anim-in");
  if (items.length > 0) void container.offsetWidth;
  items.forEach((item, index) => {
    item.style.setProperty("--jd-delay", `${startDelay + index * stagger}ms`);
    item.classList.add("jd-anim-in");
    const onEnd = (ev: AnimationEvent) => {
      if (ev.target !== item) return;
      item.removeEventListener("animationend", onEnd);
      item.classList.remove("jd-anim-in");
      item.style.removeProperty("--jd-delay");
    };
    item.addEventListener("animationend", onEnd);
  });
}