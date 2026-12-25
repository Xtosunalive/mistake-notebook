import { prepareFuzzySearch, renderResults } from "obsidian";
import type { TagIndex } from "./tag-index";

/**
 * 快速记录输入框里的 # 标签自动补全（TagAutocomplete）。
 * 对应反编译包中的 ui：监听光标前的 `#查询词`，弹出候选列表，
 * 支持方向键 / Ctrl+N/P / Enter / Tab / Esc，鼠标点击时防止穿透。
 */

const MAX_POPOVER_HEIGHT = 100;
const MAX_SUGGESTIONS = 80;
const POPOVER_GAP = 6;
const VIEWPORT_MARGIN = 8;
const CLICK_GUARD_DISTANCE = 12;
const CLICK_GUARD_TIMEOUT = 600;

let popoverSequence = 0;

interface TagSuggestion {
  tag: string;
  result: ReturnType<ReturnType<typeof prepareFuzzySearch>> | null;
}

interface TagQuery {
  query: string;
  from: number;
  to: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class TagAutocomplete {
  private inputEl: HTMLTextAreaElement;
  private tagIndex: TagIndex;
  private popoverEl: HTMLElement | null = null;
  private popoverId: string;
  private suggestions: TagSuggestion[] = [];
  private selectedIndex = 0;
  private renderedQuery: string | null = null;
  private requestGeneration = 0;

  private dismissed: { anchor: number; head: number } | null = null;
  private repositionFrameId: number | null = null;
  private mirrorEl: HTMLElement | null = null;
  private pointerDownInPopover = false;
  private clearClickGuard: (() => void) | null = null;
  private disposeHandlers: (() => void) | null = null;
  private cachedQuery: string | null = null;
  private cachedSearch: ReturnType<typeof prepareFuzzySearch> | null = null;
  private cachedCS: CSSStyleDeclaration | null = null;
  private markerEl: HTMLElement | null = null;

  constructor(inputEl: HTMLTextAreaElement, tagIndex: TagIndex) {
    this.inputEl = inputEl;
    this.tagIndex = tagIndex;
    this.popoverId = `jd-tag-suggest-${popoverSequence++}`;
  }

  open(): void {
    this.dismissed = null;
    this.cachedCS = null;
    this.refresh();
    const generation = ++this.requestGeneration;
    this.tagIndex.ensureReady().then(() => {
      if (generation === this.requestGeneration) this.refresh();
    });
  }

  close(): void {
    this.dismissed = {
      anchor: this.inputEl.selectionStart ?? 0,
      head: this.inputEl.selectionEnd ?? 0,
    };
    this.clear();
  }

  refresh(): void {
    if (!this.inputEl.isConnected) return;
    if (this.inputEl.ownerDocument.activeElement !== this.inputEl) {
      this.close();
      return;
    }
    const anchor = this.inputEl.selectionStart ?? 0;
    const head = this.inputEl.selectionEnd ?? 0;
    if (this.dismissed !== null && this.dismissed.anchor === anchor && this.dismissed.head === head) return;
    this.dismissed = null;

    const selectedTag = this.suggestions[this.selectedIndex]?.tag ?? null;
    const next = this.getSuggestions();
    const query = this.getTagQueryAtCursor()?.query ?? null;

    if (
      this.popoverEl !== null &&
      query === this.renderedQuery &&
      next.length === this.suggestions.length &&
      next.every((item, idx) => item.tag === this.suggestions[idx]?.tag)
    ) {
      this.queueReposition();
      return;
    }

    this.clear();
    if (next.length === 0) return;
    this.renderedQuery = query;
    this.suggestions = next;
    this.selectedIndex = Math.max(
      0,
      next.findIndex((item) => item.tag === selectedTag),
    );
    this.renderPopover();
    this.queueReposition();
  }

  registerLifecycle(): void {
    const doc = this.inputEl.ownerDocument;
    const win = doc.defaultView;
    const onKeydown = (ev: KeyboardEvent) => {
      this.handleKeydown(ev);
    };
    const onKeyup = (ev: KeyboardEvent) => {
      if (ev.isComposing || ev.ctrlKey || ev.metaKey) return;
      this.refresh();
    };
    const onInput = (ev: Event) => {
      if ((ev as InputEvent).isComposing) return;
      this.refresh();
    };
    const onBlur = () => {
      if (!this.pointerDownInPopover) this.close();
    };
    const onScroll = () => this.queueReposition();
    const onPointerDown = (ev: PointerEvent) => {
      this.pointerDownInPopover = this.popoverEl !== null && this.popoverEl.contains(ev.target as Node);
    };
    const onPointerUp = (ev: PointerEvent) => {
      if (!this.pointerDownInPopover) return;
      this.pointerDownInPopover = false;
      const popover = this.popoverEl;
      if (popover !== null && !popover.contains(ev.target as Node)) this.close();
    };
    const onPointerCancel = () => {
      this.pointerDownInPopover = false;
    };
    const onResize = () => this.queueReposition();

    doc.addEventListener("keydown", onKeydown, true);
    doc.addEventListener("keyup", onKeyup);
    doc.addEventListener("pointerdown", onPointerDown, true);
    doc.addEventListener("pointerup", onPointerUp, true);
    doc.addEventListener("pointercancel", onPointerCancel);
    this.inputEl.addEventListener("input", onInput);
    this.inputEl.addEventListener("blur", onBlur);
    this.inputEl.addEventListener("scroll", onScroll, { passive: true });
    win?.addEventListener("resize", onResize);
    win?.visualViewport?.addEventListener("resize", onResize);

    this.disposeHandlers = () => {
      doc.removeEventListener("keydown", onKeydown, true);
      doc.removeEventListener("keyup", onKeyup);
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("pointerup", onPointerUp, true);
      doc.removeEventListener("pointercancel", onPointerCancel);
      this.inputEl.removeEventListener("input", onInput);
      this.inputEl.removeEventListener("blur", onBlur);
      this.inputEl.removeEventListener("scroll", onScroll);
      win?.removeEventListener("resize", onResize);
      win?.visualViewport?.removeEventListener("resize", onResize);
    };
  }

  destroy(): void {
    this.disposeHandlers?.();
    this.disposeHandlers = null;
    this.clear();
    this.mirrorEl?.remove();
    this.mirrorEl = null;
    this.markerEl?.remove();
    this.markerEl = null;
    this.cachedCS = null;
  }

  private handleKeydown(ev: KeyboardEvent): boolean {
    if (this.popoverEl === null || ev.isComposing || this.inputEl.ownerDocument.activeElement !== this.inputEl) {
      return false;
    }
    const ctrlNav =
      ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !ev.shiftKey &&
      ["n", "p"].includes(ev.key.toLowerCase());
    if (
      ((ev.ctrlKey || ev.metaKey) && !ctrlNav) ||
      (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(ev.key) && !ctrlNav) ||
      (ev.key === "Enter" && ev.shiftKey)
    ) {
      return false;
    }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.key === "Escape") {
      this.close();
    } else if (ev.key === "Enter" || ev.key === "Tab") {
      this.selectSuggestion(this.suggestions[this.selectedIndex]);
    } else {
      const delta = ev.key === "ArrowDown" || ev.key.toLowerCase() === "n" ? 1 : -1;
      this.setSelectedIndex(
        (this.selectedIndex + delta + this.suggestions.length) % this.suggestions.length,
        true,
      );
    }
    return true;
  }

  private clear(): void {
    this.requestGeneration += 1;
    if (this.repositionFrameId !== null) {
      this.inputEl.ownerDocument.defaultView?.cancelAnimationFrame(this.repositionFrameId);
      this.repositionFrameId = null;
    }
    this.clearClickGuard?.();
    this.clearClickGuard = null;
    this.pointerDownInPopover = false;
    this.popoverEl?.remove();
    this.popoverEl = null;
    this.suggestions = [];
    this.renderedQuery = null;
    this.inputEl.setAttribute("aria-expanded", "false");
    this.inputEl.removeAttribute("aria-activedescendant");
    this.inputEl.removeAttribute("aria-controls");
  }

  private getSuggestions(): TagSuggestion[] {
    const query = this.getTagQueryAtCursor();
    if (query === null) return [];
    const all = this.tagIndex.getSnapshot().suggestions;
    if (query.query.length === 0) {
      return all.slice(0, MAX_SUGGESTIONS).map((tag) => ({ tag, result: null }));
    }
    if (this.cachedQuery !== query.query) {
      this.cachedQuery = query.query;
      this.cachedSearch = prepareFuzzySearch(query.query);
    }
    const search = this.cachedSearch;
    const matched: TagSuggestion[] = [];
    for (const tag of all) {
      const result = search(tag);
      if (result !== null) matched.push({ tag, result });
    }
    matched.sort((a, b) => (b.result?.score ?? 0) - (a.result?.score ?? 0));
    return matched.slice(0, MAX_SUGGESTIONS);
  }

  private getTagQueryAtCursor(): TagQuery | null {
    const start = this.inputEl.selectionStart ?? 0;
    const end = this.inputEl.selectionEnd ?? 0;
    if (start !== end) return null;
    const match = this.inputEl.value.slice(0, start).match(/(?:^|\s)#([^\s#]*)$/);
    if (match === null) return null;
    return { query: match[1], from: start - 1 - match[1].length, to: start };
  }

  private renderPopover(): void {
    const doc = this.inputEl.ownerDocument;
    const popover = doc.createElement("div");
    popover.id = this.popoverId;
    popover.addClass("suggestion-container");
    popover.addClass("jd-tag-suggest");
    popover.addClass("jd-tag-suggest-positioning");
    popover.setAttribute("role", "listbox");
    (this.inputEl.closest(".modal-container") ?? doc.body).appendChild(popover);
    this.popoverEl = popover;

    const fragment = doc.createDocumentFragment();
    for (const [index, suggestion] of this.suggestions.entries()) {
      const item = doc.createElement("div");
      item.addClass("suggestion-item");
      item.setAttribute("role", "option");
      item.id = `${this.popoverId}-${index}`;
      item.setAttribute("aria-selected", String(index === this.selectedIndex));
      item.toggleClass("is-selected", index === this.selectedIndex);
      this.renderSuggestion(suggestion, item);
      item.addEventListener("pointerdown", (ev) => {
        const el = this.popoverEl;
        if (el !== null && el.scrollHeight <= el.clientHeight + 1) ev.preventDefault();
      });
      item.addEventListener("pointerup", (ev) => {
        ev.stopImmediatePropagation();
        this.guardClickThrough(ev);
        this.selectSuggestion(suggestion);
      });
      item.addEventListener("pointermove", (ev) => {
        if (ev.pointerType === "mouse") this.setSelectedIndex(index, false);
      });
      fragment.appendChild(item);
    }
    popover.appendChild(fragment);
    this.inputEl.setAttribute("aria-controls", this.popoverId);
    this.inputEl.setAttribute("aria-expanded", "true");
    this.inputEl.setAttribute("aria-activedescendant", `${this.popoverId}-${this.selectedIndex}`);
  }

  private renderSuggestion(suggestion: TagSuggestion, el: HTMLElement): void {
    if (suggestion.result === null) {
      el.setText(suggestion.tag);
      return;
    }
    renderResults(el, suggestion.tag, suggestion.result);
  }

  private selectSuggestion(suggestion: TagSuggestion | undefined): void {
    const query = this.getTagQueryAtCursor();
    if (query === null || suggestion === undefined) {
      this.close();
      return;
    }
    this.inputEl.value =
      this.inputEl.value.slice(0, query.from) + `#${suggestion.tag} ` + this.inputEl.value.slice(query.to);
    this.inputEl.selectionStart = this.inputEl.selectionEnd = query.from + suggestion.tag.length + 2;
    this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    this.inputEl.focus({ preventScroll: true });
    this.close();
  }

  private setSelectedIndex(index: number, scrollIntoView: boolean): void {
    const popover = this.popoverEl;
    if (popover === null) return;
    const previous = popover.children[this.selectedIndex] as HTMLElement | undefined;
    if (previous) {
      previous.removeClass("is-selected");
      previous.setAttribute("aria-selected", "false");
    }
    this.selectedIndex = index;
    const current = popover.children[index] as HTMLElement | undefined;
    if (current) {
      current.addClass("is-selected");
      current.setAttribute("aria-selected", "true");
      if (scrollIntoView) current.scrollIntoView({ block: "nearest" });
    }
    this.inputEl.setAttribute("aria-activedescendant", `${this.popoverId}-${index}`);
  }

  /** 点选候选项后，拦截同一手势后续派发的 mousedown/mouseup/click，避免穿透到别处 */
  private guardClickThrough(pointerEvent: PointerEvent): void {
    this.clearClickGuard?.();
    const win = this.inputEl.ownerDocument.defaultView;
    if (win === null) return;
    const events = ["touchend", "mousedown", "mouseup", "click"];
    const cleanup = () => {
      for (const type of events) win.removeEventListener(type, guard, true);
      win.removeEventListener("pointerdown", cleanup, true);
      win.clearTimeout(timer);
      this.clearClickGuard = null;
    };
    const guard = (ev: Event) => {
      if (ev.type === "click" && (ev as MouseEvent).detail === 0) return;
      const point = ev.type === "touchend" ? (ev as TouchEvent).changedTouches[0] : (ev as MouseEvent);
      if (!point) return;
      if (Math.hypot(point.clientX - pointerEvent.clientX, point.clientY - pointerEvent.clientY) > CLICK_GUARD_DISTANCE) {
        return;
      }
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (ev.type === "click") cleanup();
    };
    const timer = win.setTimeout(cleanup, CLICK_GUARD_TIMEOUT);
    for (const type of events) win.addEventListener(type, guard, { capture: true, passive: false });
    win.addEventListener("pointerdown", cleanup, true);
    this.clearClickGuard = cleanup;
  }

  private queueReposition(): void {
    if (this.popoverEl === null) return;
    const win = this.inputEl.ownerDocument.defaultView;
    if (win === null) {
      this.repositionPopover();
      return;
    }
    if (this.repositionFrameId === null) {
      this.repositionFrameId = win.requestAnimationFrame(() => {
        this.repositionFrameId = null;
        this.repositionPopover();
      });
    }
  }

  private repositionPopover(): void {
    const popover = this.popoverEl;
    if (popover === null) return;
    const query = this.getTagQueryAtCursor();
    if (query === null) return;
    const caret = this.getCaretRect(query.to);
    if (caret === null) return;

    const doc = this.inputEl.ownerDocument;
    const win = doc.defaultView;
    const vv = win?.visualViewport ?? null;
    const viewLeft = vv ? Math.max(0, vv.offsetLeft) : 0;
    const viewTop = vv ? Math.max(0, vv.offsetTop) : 0;
    const viewWidth = vv ? vv.width : (win?.innerWidth ?? doc.documentElement.clientWidth);
    const viewHeight = vv ? vv.height : (win?.innerHeight ?? doc.documentElement.clientHeight);

    const rect = popover.getBoundingClientRect();
    const maxHeight = Math.min(MAX_POPOVER_HEIGHT, viewHeight - VIEWPORT_MARGIN * 2);
    const width = clamp(rect.width, 160, Math.min(320, viewWidth - VIEWPORT_MARGIN * 2));
    const height = Math.min(rect.height, maxHeight);
    const left = clamp(caret.left, viewLeft + VIEWPORT_MARGIN, viewLeft + viewWidth - VIEWPORT_MARGIN - width);
    let top = caret.bottom + POPOVER_GAP;
    if (top + height > viewTop + viewHeight - VIEWPORT_MARGIN) {
      const above = caret.top - POPOVER_GAP;
      top = above - height >= viewTop + VIEWPORT_MARGIN ? above - height : Math.max(viewTop + VIEWPORT_MARGIN, viewTop + viewHeight - VIEWPORT_MARGIN - height);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
    popover.style.width = `${Math.round(width)}px`;
    popover.style.maxHeight = `${Math.round(maxHeight)}px`;
    popover.removeClass("jd-tag-suggest-positioning");
  }

  /** 用镜像 div 测量光标在 textarea 中的屏幕坐标 */
  private getCaretRect(offset: number): { left: number; top: number; bottom: number } | null {
    const doc = this.inputEl.ownerDocument;
    const win = doc.defaultView;
    if (win === null) return null;
    const mirror = this.ensureMirror(doc);
    if (this.cachedCS === null) this.cachedCS = win.getComputedStyle(this.inputEl);
    const cs = this.cachedCS;
    const style = mirror.style;
    style.boxSizing = "border-box";
    style.width = `${this.inputEl.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`;
    style.fontFamily = cs.fontFamily;
    style.fontSize = cs.fontSize;
    style.fontWeight = cs.fontWeight;
    style.fontStyle = cs.fontStyle;
    style.letterSpacing = cs.letterSpacing;
    style.lineHeight = cs.lineHeight;
    style.textTransform = cs.textTransform;
    style.textIndent = cs.textIndent;
    style.tabSize = cs.tabSize;
    style.paddingTop = cs.paddingTop;
    style.paddingRight = cs.paddingRight;
    style.paddingBottom = cs.paddingBottom;
    style.paddingLeft = cs.paddingLeft;
    style.borderTopWidth = cs.borderTopWidth;
    style.borderRightWidth = cs.borderRightWidth;
    style.borderBottomWidth = cs.borderBottomWidth;
    style.borderLeftWidth = cs.borderLeftWidth;
    mirror.textContent = this.inputEl.value.substring(0, offset);
    if (this.markerEl === null) {
      this.markerEl = doc.createElement("span");
      this.markerEl.textContent = "\u200B";
    }
    mirror.appendChild(this.markerEl);
    const inputRect = this.inputEl.getBoundingClientRect();
    const left = inputRect.left + parseFloat(cs.borderLeftWidth) + this.markerEl.offsetLeft - this.inputEl.scrollLeft;
    const top = inputRect.top + parseFloat(cs.borderTopWidth) + this.markerEl.offsetTop - this.inputEl.scrollTop;
    const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 20;
    mirror.textContent = "";
    return { left, top, bottom: top + lineHeight };
  }

  private ensureMirror(doc: Document): HTMLElement {
    if (this.mirrorEl === null || this.mirrorEl.ownerDocument !== doc) {
      this.mirrorEl?.remove();
      const mirror = doc.createElement("div");
      mirror.setAttribute("aria-hidden", "true");
      const s = mirror.style;
      s.position = "absolute";
      s.top = "0";
      s.left = "-9999px";
      s.visibility = "hidden";
      s.whiteSpace = "pre-wrap";
      (s as any).wordWrap = "break-word";
      s.overflowX = "hidden";
      s.margin = "0";
      s.borderStyle = "solid";
      s.borderColor = "transparent";
      doc.body.appendChild(mirror);
      this.mirrorEl = mirror;
    }
    return this.mirrorEl;
  }
}