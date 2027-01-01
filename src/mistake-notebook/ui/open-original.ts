import { TFile, type App } from "obsidian";
import { matchesOriginal, resolveOriginal } from "../adapters/paper-source";
import { t } from "../i18n";
import type { NotebookState, Paper } from "../types";

/** 手写原卷改过题干后导入指纹对不上。这里只打开查看，登记路径上的文件没有别卷身份就认它。 */
async function originalFile(app: App, paper: Paper): Promise<TFile> {
  const registered = app.vault.getAbstractFileByPath(paper.path);
  if (paper.markdown_contract !== "structured" && registered instanceof TFile
    && matchesOriginal(paper, await app.vault.read(registered))) return registered;
  return (await resolveOriginal(app, paper)).file;
}

/** 在新标签页打开原卷并滚到本题。手写原卷的标题文字由用户决定，所以只按 Q 题号定位。 */
export async function openOriginalQuestion(app: App, state: NotebookState, paperId: string, qid: string): Promise<void> {
  const paper = state.papers.find(item => item.id === paperId);
  const link = state.paper_links.find(item => item.paper_id === paperId && item.qid === qid);
  if (!paper || !link) throw new Error(t("原题关联已失效，请重新核对"));
  const file = await originalFile(app, paper);
  const questionNumber = new RegExp(`^Q0*${link.order}(?!\\d)`, "i");
  const heading = app.metadataCache.getFileCache(file)?.headings?.find(item => questionNumber.test(item.heading));
  await app.workspace.getLeaf("tab").openFile(file, heading && { eState: { line: heading.position.start.line } });
}
