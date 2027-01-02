import { Keymap, MarkdownView, Menu, Notice, type PaneType, type TFile, type Plugin } from "obsidian";
import { readVerifiedFile } from "../adapters/practice-source";
import type { MistakeNotebookStore } from "../adapters/store";
import { practiceRows } from "../domain/practice-package";
import { questionHeading } from "../adapters/markdown";
import { frontmatter, linkedQuestions, resolveOriginal } from "../adapters/paper-source";
import { t } from "../i18n";

async function openPracticeLink(
  view: MarkdownView,
  store: MistakeNotebookStore,
  target: { heading: string; qid: string; questions: { heading: string; qid: string }[] } | null,
  practiceId: string,
  pane: PaneType | boolean,
): Promise<void> {
  const entryPath = view.file?.path;
  const entryContent = view.getViewData();
  const dataFolder = store.dataFolder;
  const state = await store.load();
  const source = (await store.inspectPracticePackages()).find(item => item.pack.id === practiceId);
  if (!source || source.status !== "available" || source.pack.answerPath !== entryPath) {
    throw new Error(source?.reason || t("重练解析卷身份不符，请核对文件"));
  }

  if (!target) {
    const file = await readVerifiedFile(view.app, source.pack.studentPath, source.student);
    assertUnchanged(file);
    const leaf = pane ? view.app.workspace.getLeaf(pane) : view.leaf;
    await leaf.openFile(file);
    return;
  }

  const rows = practiceRows(state, source.pack);
  if (rows.length !== target.questions.length || rows.some(({ heading, item }, index) =>
    target.questions[index].heading !== heading || target.questions[index].qid !== item.qid)) {
    throw new Error(t("重练解析卷的题号或题库 ID 与登记不符"));
  }
  const row = rows.find(
    item => item.heading === target.heading && item.item.qid === target.qid,
  );
  if (!row || !row.entry || row.problem) {
    throw new Error(t("题目已失效或发生变更：{heading}", { heading: target.heading }));
  }

  const { file: original, content: paperText } = await resolveOriginal(
    view.app, row.entry.paper, linkedQuestions(row.entry.paper.id, state.paper_links, state.questions));
  const lines = paperText.split(/\r\n?|\n/);
  const headingText = questionHeading(row.entry.link.order, row.entry.question);
  const candidates = new Set((["zh", "en", "ko"] as const).map(locale => questionHeading(row.entry.link.order, row.entry.question, locale)));
  const headings = lines.filter(line => /^#{1,6}\s+/.test(line) && candidates.has(line.replace(/^#{1,6}\s+/, "")));
  const headingAnchor = `#${headings[0]?.replace(/^#{1,6}\s+/, "") ?? headingText}`;
  const blockId = row.entry.link.local_block_id;
  let anchor = headingAnchor;
  if (blockId && row.entry.paper.markdown_contract !== "heading") {
    const blocks = lines.filter(line => line.trim() === `^${blockId}`);
    if (blocks.length !== 1) throw new Error(t("原题标识缺失或重复，请核对原卷"));
    const end = lines.indexOf(blocks[0]);
    const open = lines.lastIndexOf("<!-- mistake-notebook-question", end);
    const close = open < 0 ? -1 : lines.indexOf("-->", open);
    if (open < 0 || close < 0 || close !== end - 1) throw new Error(t("原题结构块残缺，请核对原卷"));
    const meta = new Map(lines.slice(open + 1, close).map(entryLine => {
      const sep = entryLine.indexOf(": ");
      return [entryLine.slice(0, sep), entryLine.slice(sep + 2)] as const;
    }));
    if (meta.get("local_block_id") !== blockId ||
        meta.get("paper_id") !== row.entry.paper.id ||
        meta.get("qid") !== row.item.qid) {
      throw new Error(t("原题结构块与题号不符，请核对原卷"));
    }
    if (headings.length === 0) {
      anchor = `#^${blockId}`;
    } else {
      const start = lines.indexOf(headings[0]);
      if (headings.length !== 1 || start >= open || lines.slice(start + 1, open).some(line => /^#{1,6}\s+Q\d/.test(line))) {
        throw new Error(t("原题标识和题号不符，请核对原卷"));
      }
    }
  } else if (headings.length !== 1) {
    throw new Error(t("原卷锚点不唯一或不存在：{anchor}", { anchor }));
  }

  assertUnchanged(original);
  const leaf = pane ? view.app.workspace.getLeaf(pane) : view.leaf;
  await leaf.openFile(original, { eState: { subpath: anchor } });
  function assertUnchanged(file: TFile): void {
    if (view.file?.path !== entryPath || view.getViewData() !== entryContent ||
        store.dataFolder !== dataFolder || view.app.vault.getAbstractFileByPath(file.path) !== file) {
      throw new Error(t("文件或题库已变化，请重新打开"));
    }
  }
}

export function parseTarget(content: string, line: string, href: string, alias: string) {
  const text = content.replace(/\r\n?/g, "\n");
  const INVALID = { heading: "", qid: "", questions: [] };

  const scopeMatches = [...text.matchAll(/^(?:范围：|Scope: |범위: ).*\[\[([^|\]]+)\|(?:重练卷|Practice sheet|재연습지)\]\]\s*$/gm)];
  const scope = scopeMatches.length === 1 ? scopeMatches[0] : null;
  if (/^(?:范围\s*[:：]|Scope\s*:|범위\s*:)/.test(line)) {
    if (scope && scope[1] === "#^mn-student" && (href === "" || href === "#^mn-student")) return null;
    return INVALID;
  }

  if (!href.startsWith("#^mn-source-") &&
      !(/^[-•\s]*(?:来源|Source|출처)\s*[:：]/.test(line) && / Q\d+$/.test(alias))) return undefined;
  const re = /^### (P\d+) [^\n]*\n\n- (?:题库ID：|Question ID: |문제 ID: )`([^`]+)`\n- (?:来源：|Source: |출처: )\[\[([^|\]]+)\|([^\]]+ Q\d+)\]\]$/gm;
  const all = Array.from(text.matchAll(re));
  // 另计残缺题块，避免副本缺行时把点击归给原来的题块。
  for (const marker of [/^#{1,6} P\d+/gm, /^- (?:题库ID：|Question ID: |문제 ID: )/gm, /^- (?:来源：|Source: |출처: )\[\[[^|\]]+\|[^\]]+ Q\d+\]\]$/gm]) {
    if (text.match(marker)?.length !== all.length) return INVALID;
  }
  const matches = all.filter(m => href ? m[3] === href : m[4] === alias);
  if (matches.length !== 1) return INVALID;
  const [, heading, qid, destination] = matches[0];
  if (destination.startsWith("#^mn-") && destination !== `#^mn-source-${heading}`) return INVALID;
  const questions = all.map(match => ({ heading: match[1], qid: match[2] }));
  return { heading, qid, questions };
}

function cursorLink(view: MarkdownView) {
  if (view.getMode() !== "source" || view.editor.somethingSelected()) return;
  const cursor = view.editor.getCursor();
  const line = view.editor.getLine(cursor.line);
  const link = line.match(/\[\[([^|\]]+)\|([^\]]+)\]\]/);
  if (!link || cursor.ch < link.index || cursor.ch > link.index + link[0].length) return;
  return { line: line.trim(), href: link[1], alias: link[2] };
}

export function registerPracticeLinks(plugin: Plugin, store: MistakeNotebookStore): void {
  const handle = (event: MouseEvent | KeyboardEvent): void => {
    if ("button" in event && (event.type === "mousedown" || event.type === "auxclick") && event.button !== 1) return;
    const keyboard = "key" in event;
    if (keyboard && (event.key !== "Enter" || event.isComposing ||
        !(Keymap.isModifier(event, "Mod") || event.altKey))) return;
    const node = event.target as HTMLElement | null;
    const anchor = node?.closest<HTMLElement>("a.internal-link, .cm-hmd-internal-link");
    if (!node || (!anchor && !(keyboard && node.closest(".cm-content")))) return;

    const view = plugin.app.workspace.getLeavesOfType("markdown")
      .map(leaf => leaf.view)
      .find((candidate): candidate is MarkdownView =>
        candidate instanceof MarkdownView &&
        candidate.containerEl.contains(node) &&
        candidate.file !== null);
    if (!view || !view.file) return;

    const link = keyboard ? cursorLink(view) : {
      line: anchor.closest(".cm-line, p, li")?.textContent?.trim() ?? "",
      href: anchor.getAttribute("data-href") ?? "",
      alias: anchor.textContent?.trim() ?? "",
    };
    if (!link) return;
    const content = view.getViewData();
    const meta = frontmatter(content);
    if (meta?.schema !== "mistake-notebook-practice-v2" || meta.kind !== "answer_key") return;
    const target = parseTarget(content, link.line, link.href, link.alias);
    if (target === undefined) return;

    event.preventDefault();
    event.stopPropagation();
    // 实时预览会在中键按下时跟随原路径。只在随后一次 auxclick 打开。
    if (event.type === "mousedown") return;
    if (target && !target.qid) {
      new Notice(t("重练解析卷的链接与题目不符，请核对题号和来源"));
      return;
    }

    const practiceId = String(meta.practice_id ?? "");
    const open = (pane: PaneType | boolean) => {
      if (view.getViewData() !== content) {
        new Notice(t("重练解析卷已变化，请重新打开"));
        return;
      }
      openPracticeLink(view, store, target, practiceId, pane).catch(error => {
        new Notice(t("无法打开重练卷链接：{error}", { error: error instanceof Error ? error.message : String(error) }));
      });
    };
    if (!keyboard && event.type === "contextmenu") {
      const menu = new Menu().setUseNativeMenu(false);
      menu.addItem(item => item.setTitle(target ? t("定位原题") : t("打开重练卷")).setIcon("file-text").onClick(() => open(false)));
      menu.addItem(item => item.setTitle(t("在新标签页打开")).setIcon("file-plus").onClick(() => open("tab")));
      menu.showAtMouseEvent(event);
    } else {
      open(Keymap.isModEvent(event));
    }
  };

  const listen = (win: Window) => {
    for (const type of ["click", "mousedown", "auxclick", "contextmenu"] as const) {
      plugin.registerDomEvent(win, type, handle, true);
    }
  };
  listen(window);
  plugin.registerEvent(plugin.app.workspace.on("window-open", (_, win) => listen(win)));

  // 宿主会在 DOM 监听之前执行打开链接命令，只在当前编辑器的快捷键范围内接管。
  const workspace = plugin.app.workspace;
  let detach: (() => void) | undefined;
  const attach = () => {
    detach?.();
    detach = undefined;
    const scope = workspace.getActiveViewOfType(MarkdownView)?.scope;
    if (!scope) return;
    // 指定 Enter 会屏蔽宿主的同键命令。通配监听仅在命中生成链接时消费事件。
    const binding = scope.register(null, null, event => {
      if (event.key !== "Enter" || event.defaultPrevented) return;
      handle(event);
      if (event.defaultPrevented) return false;
    });
    detach = () => scope.unregister(binding);
  };
  plugin.registerEvent(workspace.on("active-leaf-change", attach));
  plugin.registerEvent(workspace.on("file-open", attach));
  plugin.register(() => detach?.());
  attach();
}
