import type { App, TFile } from "obsidian";
import { t } from "../i18n";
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
    const sizeMatch = wikiAlt?.match(/^(\d+)(?:x(\d+))?$/i);
    let dimensions = "";
    let alt: string;
    if (sizeMatch) {
      const w = Number(sizeMatch[1]);
      const hasH = sizeMatch[2] !== undefined;
      const h = hasH ? Number(sizeMatch[2]) : w;
      if (Number.isSafeInteger(w) && w > 0 && (!hasH || (Number.isSafeInteger(h) && h > 0))) {
        dimensions = hasH ? ` width="${w}" height="${h}"` : ` width="${w}"`;
      }
      alt = mdAlt || target;
    } else {
      alt = wikiAlt || mdAlt || target;
    }
    if (target) {
      output += `<img class="mn-inline-image" data-mn-img-src="${escapeHtml(target)}"${dimensions} alt="${escapeHtml(alt)}" loading="lazy">`;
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
    if (/^https:\/\//i.test(raw)) {
      try {
        const url = new URL(raw);
        if (url.username || url.password) {
          img.classList.add("is-missing");
          return;
        }
        if (img.dataset.mnRemoteBtn === "1") return;
        img.dataset.mnRemoteBtn = "1";
        img.hidden = true;
        const button = img.ownerDocument.createElement("button");
        button.type = "button";
        button.className = "mn-button mn-subtle mn-button-sm mn-image-load";
        button.textContent = t("加载远程图片 {host}", { host: url.host });
        button.addEventListener("click", () => {
          img.referrerPolicy = "no-referrer";
          img.src = raw;
          img.hidden = false;
          button.remove();
        });
        img.before(button);
      } catch {
        img.classList.add("is-missing");
      }
      return;
    }
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) {
      img.classList.add("is-missing");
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
