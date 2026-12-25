/**
 * 可搜索下拉选择框：适合模板、项目笔记等会随 Vault 增长的长列表。
 * 输入名称、路径或分组关键字过滤，支持方向键、Enter、Esc 与鼠标选择。
 */

export interface SearchableOption {
  value: string;
  label: string;
  /** 次要说明（通常放完整路径） */
  hint?: string;
  /** 分组标题 */
  group?: string;
}

export interface SearchableSelectConfig {
  options: SearchableOption[];
  ariaLabel: string;
  placeholder?: string;
  emptyText?: string;
  initialValue?: string;
  onChange?: (value: string) => void;
}

export class SearchableSelect {
  readonly element: HTMLDivElement;
  readonly inputEl: HTMLInputElement;
  private menuEl: HTMLDivElement;
  private options: SearchableOption[];
  private filtered: SearchableOption[] = [];
  private selectedValue = "";
  private activeIndex = -1;
  private open = false;
  private config: SearchableSelectConfig;
  private listeners: Array<(value: string) => void> = [];

  constructor(parent: HTMLElement, config: SearchableSelectConfig) {
    this.config = config;
    this.options = config.options;
    this.element = parent.createDiv({ cls: "jd-searchable-select" });
    this.inputEl = this.element.createEl("input", {
      cls: "jd-create-input jd-searchable-input",
      attr: {
        type: "text",
        role: "combobox",
        "aria-label": config.ariaLabel,
        "aria-autocomplete": "list",
        "aria-expanded": "false",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: config.placeholder ?? "输入关键字搜索…",
      },
    });
    this.menuEl = this.element.createDiv({
      cls: "jd-searchable-menu",
      attr: { role: "listbox", "aria-label": config.ariaLabel },
    });
    this.menuEl.hidden = true;

    this.inputEl.addEventListener("focus", () => {
      this.inputEl.select();
      this.openMenu();
    });
    this.inputEl.addEventListener("input", () => {
      this.openMenu(this.inputEl.value);
    });
    this.inputEl.addEventListener("keydown", (ev) => this.handleKeydown(ev));
    this.inputEl.addEventListener("blur", () => {
      window.setTimeout(() => {
        if (document.activeElement === this.inputEl) return;
        this.closeMenu();
        this.syncInputToSelection();
      }, 120);
    });

    if (config.onChange) this.listeners.push(config.onChange);
    this.setValue(config.initialValue ?? "");
  }

  get value(): string {
    return this.selectedValue;
  }

  setValue(value: string, emit = false): void {
    const next = String(value ?? "");
    const existed = next !== this.selectedValue;
    this.selectedValue = this.optionValueExists(next) ? next : "";
    this.syncInputToSelection();
    if (emit && existed) this.emit();
  }

  onChange(listener: (value: string) => void): void {
    this.listeners.push(listener);
  }

  focus(): void {
    this.inputEl.focus();
  }

  destroy(): void {
    this.closeMenu();
    this.listeners = [];
  }

  private optionValueExists(value: string): boolean {
    return this.options.some((opt) => opt.value === value);
  }

  private selectedOption(): SearchableOption | undefined {
    return this.options.find((opt) => opt.value === this.selectedValue);
  }

  private syncInputToSelection(): void {
    this.inputEl.value = this.selectedOption()?.label ?? "";
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.selectedValue);
      } catch (err) {
        console.error("[j-dashboard] 搜索选择框回调失败", err);
      }
    }
  }

  private openMenu(rawQuery?: string): void {
    this.open = true;
    this.menuEl.hidden = false;
    this.inputEl.setAttribute("aria-expanded", "true");
    const selectedLabel = this.selectedOption()?.label ?? "";
    let query = rawQuery ?? "";
    if (query === selectedLabel) query = "";
    this.renderOptions(query);
  }

  private closeMenu(): void {
    this.open = false;
    this.menuEl.hidden = true;
    this.inputEl.setAttribute("aria-expanded", "false");
    this.activeIndex = -1;
  }

  private renderOptions(rawQuery: string): void {
    const query = String(rawQuery ?? "").trim().toLowerCase();
    const tokens = query ? query.split(/\s+/g) : [];
    this.filtered = !tokens.length
      ? [...this.options]
      : this.options.filter((opt) => {
          const haystack = `${opt.label} ${opt.value} ${opt.hint ?? ""} ${opt.group ?? ""}`.toLowerCase();
          return tokens.every((token) => haystack.includes(token));
        });

    this.menuEl.empty();
    this.activeIndex = -1;
    if (this.filtered.length === 0) {
      this.menuEl.createDiv({
        cls: "jd-searchable-empty",
        text: this.config.emptyText ?? "没有匹配结果",
      });
      return;
    }

    const selectedIndex = this.filtered.findIndex((opt) => opt.value === this.selectedValue);
    if (selectedIndex >= 0) this.activeIndex = selectedIndex;
    let lastGroup = "";
    for (const opt of this.filtered) {
      if (opt.group && opt.group !== lastGroup) {
        this.menuEl.createDiv({ cls: "jd-searchable-group", text: opt.group });
        lastGroup = opt.group;
      }
      const index = this.filtered.indexOf(opt);
      const btn = this.menuEl.createEl("button", {
        cls: `jd-searchable-option${opt.value === this.selectedValue ? " is-selected" : ""}${index === this.activeIndex ? " is-active" : ""}`,
        attr: {
          type: "button",
          role: "option",
          "aria-selected": String(opt.value === this.selectedValue),
        },
      });
      btn.createSpan({ cls: "jd-searchable-option-label", text: opt.label });
      if (opt.hint && opt.hint !== opt.label) {
        btn.createSpan({ cls: "jd-searchable-option-hint", text: opt.hint });
      }
      btn.addEventListener("mousedown", (ev) => ev.preventDefault());
      btn.addEventListener("click", () => this.choose(opt));
    }
  }

  private refreshActive(): void {
    const nodes = this.menuEl.querySelectorAll<HTMLElement>(".jd-searchable-option");
    nodes.forEach((node, index) => {
      node.classList.toggle("is-active", index === this.activeIndex);
      if (index === this.activeIndex) node.scrollIntoView({ block: "nearest" });
    });
  }

  private handleKeydown(ev: KeyboardEvent): void {
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!this.open) this.openMenu();
      if (!this.filtered.length) return;
      const delta = ev.key === "ArrowDown" ? 1 : -1;
      const start = this.activeIndex < 0 ? (delta > 0 ? -1 : 0) : this.activeIndex;
      this.activeIndex = (start + delta + this.filtered.length) % this.filtered.length;
      this.refreshActive();
      return;
    }
    if (ev.key === "Enter" && this.open) {
      if (this.activeIndex >= 0 && this.filtered[this.activeIndex]) {
        ev.preventDefault();
        this.choose(this.filtered[this.activeIndex]);
      }
      return;
    }
    if (ev.key === "Escape" && this.open) {
      ev.preventDefault();
      ev.stopPropagation();
      this.closeMenu();
      this.syncInputToSelection();
    }
  }

  private choose(opt: SearchableOption): void {
    const changed = opt.value !== this.selectedValue;
    this.selectedValue = opt.value;
    this.syncInputToSelection();
    this.closeMenu();
    if (changed) this.emit();
  }
}
