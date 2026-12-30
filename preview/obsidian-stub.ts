/**
 * Obsidian 桩（仅 preview 分支）：让真实组件的 obsidian 导入可打包。
 * 样稿不执行任何 Obsidian API。
 */

export class Notice {
  constructor(_message: string, _timeout?: number) {}
  setMessage(_message: string | DocumentFragment): this {
    return this;
  }
  hide(): void {}
}

export function setIcon(_parent: Element, _iconId: string): void {}

export class Modal {
  get app() {
    return undefined;
  }
  contentEl = document.createElement("div");
  modalEl = document.createElement("div");
  open(): void {}
  close(): void {}
  onOpen(): void {}
  onClose(): void {}
}
