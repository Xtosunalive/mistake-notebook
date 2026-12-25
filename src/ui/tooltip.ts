/**
 * 悬停提示（HoverTip）。
 * 对应反编译包中的 li：给带 [data-jd-tip] 的元素显示统一风格的浮动提示，
 * 触摸屏不触发；提示节点挂在 document.body 上，destroy 时移除。
 */
export class HoverTip {
  private host: HTMLElement;
  private doc: Document;
  private win: Window | null;
  private tip: HTMLElement;
  private showTimer: number | null = null;
  private current: HTMLElement | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    this.doc = host.ownerDocument;
    this.win = this.doc.defaultView;
    this.tip = this.doc.body.createDiv({ cls: "jd-hover-tip" });
    host.addEventListener("pointerover", this.onOver);
    host.addEventListener("pointerout", this.onOut);
    host.addEventListener("pointerdown", this.hideNow);
    this.win?.addEventListener("scroll", this.hideNow, true);
  }

  private onOver = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    const target = ev.target;
    if (!(target instanceof HTMLElement)) return;
    const el = target.closest<HTMLElement>("[data-jd-tip]");
    if (!el || !this.host.contains(el) || el === this.current) return;
    this.current = el;
    this.scheduleShow(el);
  };

  private onOut = (ev: PointerEvent) => {
    if (ev.pointerType === "touch") return;
    const related = ev.relatedTarget;
    if (related instanceof HTMLElement) {
      if (this.current !== null && this.current.contains(related)) return;
      const el = related.closest<HTMLElement>("[data-jd-tip]");
      if (el && el !== this.current && this.host.contains(el)) {
        const visible = this.tip.hasClass("is-visible");
        this.current = el;
        if (visible) {
          this.clearTimer();
          this.show(el);
        } else {
          this.scheduleShow(el);
        }
        return;
      }
    }
    this.hideNow();
  };

  private hideNow = () => {
    this.clearTimer();
    this.current = null;
    this.tip.removeClass("is-visible");
  };

  destroy(): void {
    this.clearTimer();
    this.host.removeEventListener("pointerover", this.onOver);
    this.host.removeEventListener("pointerout", this.onOut);
    this.host.removeEventListener("pointerdown", this.hideNow);
    this.win?.removeEventListener("scroll", this.hideNow, true);
    this.tip.remove();
  }

  private clearTimer(): void {
    if (this.showTimer !== null) {
      this.win?.clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private scheduleShow(target: HTMLElement): void {
    this.clearTimer();
    const win = this.win;
    if (!win) return;
    this.showTimer = win.setTimeout(() => {
      this.showTimer = null;
      if (this.current === target && target.isConnected) this.show(target);
    }, 160);
  }

  private show(target: HTMLElement): void {
    const text = target.getAttribute("data-jd-tip")?.trim();
    if (!text) return;
    this.tip.setText(text);
    const anchor = target.getBoundingClientRect();
    const tipRect = this.tip.getBoundingClientRect();
    const viewportWidth = this.win?.innerWidth ?? this.doc.documentElement.clientWidth;
    const margin = 8;
    let left = anchor.left + anchor.width / 2 - tipRect.width / 2;
    left = Math.max(margin, Math.min(left, viewportWidth - tipRect.width - margin));
    let top = anchor.top - tipRect.height - 8;
    if (top < margin) top = anchor.bottom + 8;
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${top}px`;
    this.tip.addClass("is-visible");
  }
}