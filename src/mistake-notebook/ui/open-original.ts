import { type App } from "obsidian";
import { linkedQuestions, locateOriginal } from "../adapters/paper-source";
import { t } from "../i18n";
import type { NotebookState } from "../types";

/** 在新标签页打开原卷并滚到本题。手写原卷的标题文字由用户决定，所以只按 Q 题号定位。 */
export async function openOriginalQuestion(
  app: App, state: NotebookState, paperId: string, qid: string,
  confirm?: (message: string) => Promise<boolean>,
): Promise<void> {
  const paper = state.papers.find(item => item.id === paperId);
  const link = state.paper_links.find(item => item.paper_id === paperId && item.qid === qid);
  if (!paper || !link) throw new Error(t("原题关联已失效，请重新核对"));
  const linked = linkedQuestions(paperId, state.paper_links, state.questions);
  let match = await locateOriginal(app, paper, linked);
  if (!match.verified) {
    const approved = await confirm?.(t("{path} 与导入时不一致。确认它就是这份原卷后再打开。", { path: match.file.path }));
    if (!approved) throw new Error(t("原卷身份无法确认，内容与导入时不一致，请核对后再打开"));
    const latest = await locateOriginal(app, paper, linked);
    if (latest.file.path !== match.file.path || latest.content !== match.content) {
      throw new Error(t("原卷已变化，请重新打开"));
    }
    match = latest;
  }
  const file = match.file;
  const questionNumber = new RegExp(`^Q0*${link.order}(?!\\d)`, "i");
  const heading = app.metadataCache.getFileCache(file)?.headings?.find(item => questionNumber.test(item.heading));
  await app.workspace.getLeaf("tab").openFile(file, heading && { eState: { line: heading.position.start.line } });
}
