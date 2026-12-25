import { App, Notice, TFile, WorkspaceLeaf } from "obsidian";
import { VIEW_TYPE } from "../settings";

/**
 * 与 Obsidian Vault / Workspace 交互的文件工具。
 * 对应反编译包中的 hi / ys / Ir / Le / Br / xs / oe / $t。
 */

/** 逐级创建文件夹（已存在则跳过，任何异常都吞掉，与旧版一致） */
export async function ensureFolder(app: App, folderPath: string): Promise<void> {
  const segments = folderPath.split("/").filter((s) => s.length > 0);
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    if (!app.vault.getAbstractFileByPath(current)) {
      try {
        await app.vault.createFolder(current);
      } catch (e) {
        // 创建失败保持静默：后续创建文件时会给出明确提示
      }
    }
  }
}

/** 读取文件内容；不存在或读取失败时返回 fallback */
export async function readFileOr(app: App, path: string, fallback: string): Promise<string> {
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile) {
    try {
      return await app.vault.read(file);
    } catch (e) {
      // ignore
    }
  }
  return fallback;
}

/** 取一个可用来打开文件的叶子：如果当前叶子已经是仪表盘，则另开标签页 */
function getEditorLeaf(app: App): WorkspaceLeaf {
  const leaf = app.workspace.getLeaf(false);
  return leaf.view.getViewType() !== VIEW_TYPE ? leaf : app.workspace.getLeaf("tab");
}

/** 在编辑器叶子中打开文件；给了 line（>0）则定位到对应行 */
export async function openFileAtLine(app: App, path: string, line?: number): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return;
  const leaf = getEditorLeaf(app);
  if (line !== undefined && line > 0) {
    await leaf.openFile(file, { eState: { line, start: { line, col: 0, offset: 0 } } });
  } else {
    await leaf.openFile(file);
  }
}

/** 在新标签页中打开文件 */
export async function openFileInNewLeaf(app: App, path: string): Promise<void> {
  const file = app.vault.getAbstractFileByPath(path);
  if (file instanceof TFile) {
    await app.workspace.getLeaf(true).openFile(file);
  }
}

/** 查找已经打开了指定文件的叶子（按视图状态里的 file 判断） */
export function findLeafWithFile(app: App, path: string): WorkspaceLeaf | null {
  let found: WorkspaceLeaf | null = null;
  app.workspace.iterateAllLeaves((leaf) => {
    if (found) return;
    if ((leaf.getViewState().state as any)?.file === path) {
      found = leaf;
    }
  });
  return found;
}

/** 打开或激活已打开的文件标签 */
export async function openOrRevealFile(app: App, path: string): Promise<void> {
  const leaf = findLeafWithFile(app, path);
  if (leaf) {
    app.workspace.setActiveLeaf(leaf, { focus: true });
    return;
  }
  await openFileInNewLeaf(app, path);
}

/** 文件存在则直接返回；不存在则创建父目录并写入 content */
export async function ensureFile(app: App, path: string, content: string): Promise<TFile | null> {
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const parent = path.substring(0, path.lastIndexOf("/"));
  if (parent) await ensureFolder(app, parent);
  try {
    return await app.vault.create(path, content);
  } catch (e) {
    new Notice(`创建文件失败：${path}`);
    return null;
  }
}