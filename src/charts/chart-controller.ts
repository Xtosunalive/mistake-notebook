import { Chart } from "chart.js";
import type { AnimationMode } from "../types";
import { animationOptionFor } from "../utils/motion";

/**
 * 图表控制器基类（ChartController）。
 * 对应反编译包中的 oi：负责 canvas 生命周期、Chart 实例销毁重建、入场动画编排，
 * 以及「何时需要重绘」（由数据签名 + 动画模式决定）。
 */

/** 自定义揭示动画回调：chart 建好后调用 done() 表示可以开始正式动画 */
export type RevealStarter = (chart: Chart, done: () => void) => void;

export class ChartController {
  protected chart: Chart | null = null;
  protected box: HTMLElement;
  private mountToken = 0;
  private entryGuard: number | null = null;
  private lastSignature = "";

  constructor(container: HTMLElement) {
    this.box = container.createDiv({ cls: "jd-chart-box" });
  }

  /**
   * 根据动画模式与数据签名决定本次是否重绘：
   *  - 返回 null：数据没变且模式为 auto，跳过本次更新；
   *  - 返回 true：需要播放动画；
   *  - 返回 false：需要更新但不播动画。
   */
  protected shouldAnimate(mode: AnimationMode, signature: string): boolean | null {
    const changed = signature !== this.lastSignature;
    this.lastSignature = signature;
    if (mode === "auto" && !changed) return null;
    return mode === "always" || (mode === "auto" && changed);
  }

  /**
   * 重建图表。
   * @param build   拿到 canvas 后创建并返回 Chart 实例
   * @param animate 是否播放入场动画
   * @param reveal  自定义揭示动画（如折线逐点绘制、环形图绽放）
   */
  protected rebuildChart(build: (canvas: HTMLCanvasElement) => Chart, animate = false, reveal?: RevealStarter): void {
    const token = ++this.mountToken;
    if (this.entryGuard !== null) {
      window.clearTimeout(this.entryGuard);
      this.entryGuard = null;
    }
    const previous = this.chart;
    this.chart = null;
    previous?.destroy();

    const mount = (canvas: HTMLCanvasElement) => {
      if (token !== this.mountToken || !this.box.isConnected) return;
      const animOption = animationOptionFor(animate);
      canvas.removeClass("jd-chart-in");
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      if (animOption) {
        void canvas.offsetWidth;
        canvas.addClass("jd-chart-in");
      }
      try {
        const chart = build(canvas);
        this.chart = chart;
        const options = chart.config.options as any;
        options.transitions = { active: { animation: { duration: 250, easing: "easeOutQuart" } } };
        if (animOption) {
          if (reveal) {
            reveal(chart, () => {
              if (token !== this.mountToken) return;
              options.animation = animOption;
              chart.update("none");
            });
            // 兜底：reveal 若在 2.4s 内没有调用 done，也强制切入动画
            this.entryGuard = window.setTimeout(() => {
              this.entryGuard = null;
              if (this.chart === chart && chart.options.animation === false) {
                options.animation = animOption;
                chart.update("none");
              }
            }, 2400);
          } else {
            options.animation = animOption;
            chart.reset();
            chart.draw();
            chart.update();
          }
        } else {
          // 不播动画也跑一次 0 时长 update，再以「无动画」刷新，确保旧实例残留状态被清掉
          options.animation = { duration: 0, easing: "easeOutQuart" };
          chart.update();
          const forced = animationOptionFor(true);
          options.animation = forced === false ? { duration: 0, easing: "easeOutQuart" } : forced;
          chart.update("none");
        }
      } catch (err) {
        console.error("[j-dashboard] 图表重建失败", err);
      }
    };

    const existing = this.box.querySelector("canvas");
    if (existing instanceof HTMLCanvasElement) {
      mount(existing);
      return;
    }
    requestAnimationFrame(() => {
      if (token !== this.mountToken || !this.box.isConnected) return;
      mount(this.box.createEl("canvas"));
    });
  }

  destroy(): void {
    this.mountToken++;
    if (this.entryGuard !== null) {
      window.clearTimeout(this.entryGuard);
      this.entryGuard = null;
    }
    this.chart?.destroy();
    this.chart = null;
  }
}