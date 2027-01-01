import { practiceSources } from "../domain/practice-package";
import { t } from "../i18n";
import type { NotebookState, PracticePackage } from "../types";
import { escapeHtml } from "../utils";
import { actionButton } from "./components";

export function sourceSummary(state: NotebookState, pack: PracticePackage) {
  const sources = practiceSources(state, pack);
  return (paperId: string) => {
    const source = sources.find(item => item.paperId === paperId);
    if (!source?.paper) return "";
    const { paper, selected, total, missing } = source;
    const repeated = state.papers.some(other => other.id !== paperId && other.title === paper.title);
    const label = escapeHtml(repeated ? paper.path : paper.title);
    const id = escapeHtml(paperId);
    const warning = missing ? t("，{missing} 题关联已失效", { missing }) : "";
    return `<details class="mn-topic-reveal" data-sources>
      <summary>${escapeHtml(t("本题原卷"))}</summary>
      <div class="mn-annotation"><strong>${label}</strong><span>${escapeHtml(t("选入 {selected} 题，共 {total} 题{warning}", { selected, total, warning }))}</span></div>
      <div class="mn-button-row">
        ${actionButton({ label: "题库查看原卷", size: "sm", attrs: `data-source-paper="${id}"` })}
        ${actionButton({ label: "打开原卷文件", size: "sm", attrs: `data-source-file="${id}"` })}
      </div></details>`;
  };
}
