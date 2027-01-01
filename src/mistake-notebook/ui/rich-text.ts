import type { App, TFile } from "obsidian";
import { escapeHtml } from "../utils";

const IMAGE_TOKEN = /!\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

/** 安全渲染题干与解析：先转义 HTML，再将 Markdown 图片与 Obsidian ![[图]] 转为占位 img 标签。 */
export function renderRichText(raw: string): string {
  const text = String(raw || "");
  if (!text) return "";
  let output = "";
  let last = 0;
  for (const match of text.matchAll(IMAGE_TOKEN)) {
    const index = match.index ?? 0;
    output += escapeHtml(text.slice(last, index));
    const wikiTarget = match[1]?.trim();
    const wikiAlt = match[2]?.trim();
    const mdAlt = match[3]?.trim();
    const mdTarget = match[4]?.trim();
    const target = wikiTarget || mdTarget || "";
    const alt = wikiAlt && !/^\d+(?:x\d+)?$/i.test(wikiAlt) ? wikiAlt : mdAlt || target;
    if (target) {
      output += `<img class="mn-inline-image" data-mn-img-src="${escapeHtml(target)}" alt="${escapeHtml(alt)}" loading="lazy">`;
    } else {
      output += escapeHtml(match[0]);
    }
    last = index + match[0].length;
  }
  output += escapeHtml(text.slice(last));
  return output.replace(/\r?\n/g, "<br>");
}

/** 在 Obsidian 宿主打通 Vault 内图片路径与远程 HTTPS 图片，避免原样暴露裸链接。 */
export function hydrateRichImages(root: ParentNode | null | undefined, app: App | null | undefined): void {
  if (!root || !app) return;
  root.querySelectorAll<HTMLImageElement>("img[data-mn-img-src]").forEach((img) => {
    const raw = img.dataset.mnImgSrc?.trim() || "";
    if (!raw) return;
    if (/^https?:\/\//i.test(raw)) {
      img.src = raw;
      return;
    }
    const clean = raw.replace(/^\/+/, "");
    const found = app.metadataCache?.getFirstLinkpathDest?.(clean, "")
      ?? app.vault?.getAbstractFileByPath?.(clean);
    if (found && "extension" in found && typeof app.vault?.getResourcePath === "function") {
      img.src = app.vault.getResourcePath(found as TFile);
      img.classList.remove("is-missing");
    } else {
      img.classList.add("is-missing");
    }
  });
}
