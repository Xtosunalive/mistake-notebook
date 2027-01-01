import type { App } from "obsidian";
import type { DeletedPaperRecord, DeletedPaperRestorePlan, RestoreChoice, RestoreDifference } from "../domain/deletion-recovery";
import { t, type MessageKey } from "../i18n";
import type { Card, Paper, PaperLink, Question } from "../types";
import { escapeHtml, formatTime, typeLabel } from "../utils";
import { TABLE_LABELS, dataTable, statusLabel } from "./components";
import { ConfirmActionModal } from "./modals";

type Field<T> = [label: MessageKey, value: (row: T) => string];

const PAPER_FIELDS: Field<Paper>[] = [
  ["标题", row => row.title],
  ["原卷路径", row => row.path],
  ["错题本路径", row => row.nb_path],
  ["创建日期", row => row.created_at],
];

const QUESTION_FIELDS: Field<Question>[] = [
  ["题号", row => `#${row.question_no}`],
  ["标题", row => row.title],
  ["题型", row => typeLabel(row.type)],
  ["题干", row => row.stem],
  ["选项", row => row.options.join(t("、"))],
  ["标准答案", row => row.answer],
  ["解析", row => row.explain],
  ["知识点", row => row.tags.join(t("、"))],
];

const LINK_FIELDS: Field<PaperLink>[] = [["卷内顺序", row => String(row.order)]];

const CARD_FIELDS: Field<Card>[] = [
  ["状态", row => statusLabel(row.status)],
  ["下次复习", row => row.schedule.due_date],
  ["连续答对", row => String(row.schedule.streak)],
  ["错误次数", row => String(row.schedule.lapses)],
  ["上次作答", row => row.last_student_answer],
  ["上次练习", row => row.schedule.last_attempt_at ? formatTime(row.schedule.last_attempt_at) : ""],
];

function changedFields<T>(fields: Field<T>[], current: T, deleted: T) {
  const rows = fields.flatMap(([label, value]) => value(current) === value(deleted)
    ? []
    : [{ field: t(label), current: value(current), deleted: value(deleted) }]);
  return rows.length ? rows : [{ field: t("其他登记信息"), current: t("与删除前不同"), deleted: "" }];
}

function describe(difference: RestoreDifference, questions: Question[]) {
  const number = (qid: string) => questions.find(question => question.qid === qid)?.question_no ?? "?";
  switch (difference.kind) {
    case "paper":
      return { item: t("卷子"), rows: changedFields(PAPER_FIELDS, difference.current, difference.deleted) };
    case "question":
      return {
        item: t("题目 #{number}", { number: difference.deleted.question_no }),
        rows: changedFields(QUESTION_FIELDS, difference.current, difference.deleted),
      };
    case "paper_link":
      return {
        item: t("题目 #{number} 关联", { number: number(difference.deleted.qid) }),
        rows: changedFields(LINK_FIELDS, difference.current, difference.deleted),
      };
    case "card":
      return {
        item: t("题目 #{number} 复习卡", { number: number(difference.deleted.qid) }),
        rows: changedFields(CARD_FIELDS, difference.current, difference.deleted),
      };
  }
}

function differenceTable(differences: RestoreDifference[], questions: Question[]): string {
  if (!differences.length) return "";
  const rows = differences.flatMap(difference => {
    const { item, rows } = describe(difference, questions);
    return rows.map(row => ({
      item: escapeHtml(item),
      field: escapeHtml(row.field),
      current: escapeHtml(row.current || "—"),
      deleted: escapeHtml(row.deleted || "—"),
    }));
  });
  return dataTable({
    columns: [
      { key: "item", label: TABLE_LABELS.item, width: "22%" },
      { key: "field", label: TABLE_LABELS.field, width: "16%" },
      { key: "current", label: TABLE_LABELS.current, width: "31%" },
      { key: "deleted", label: TABLE_LABELS.deleted, width: "31%" },
    ],
    rows,
    empty: "",
  });
}

/** 有差异或原卷需要确认时，先让用户看清再选择怎么恢复。 */
export function openRestoreReview(
  app: App,
  record: DeletedPaperRecord & { plan: DeletedPaperRestorePlan },
  questions: Question[],
  onRestore: (choice: RestoreChoice) => Promise<void>,
): void {
  const { plan } = record;
  const detail = [
    plan.sourceMatch ? t("无法自动确认 {path} 就是原卷，里面能找到 {matched}/{total} 道题的题干。恢复即确认它是原卷，文件不会被修改。", {
      path: record.paper.path, matched: plan.sourceMatch.matched, total: plan.sourceMatch.total,
    }) : "",
    plan.differences.length ? t("下列内容与删除前不同。恢复时保留当前版本，删除前版本留在删除登记里。") : "",
    t("将新增 {paper} 份卷子、{questions} 道题、{links} 条关联、{cards} 张复习卡。", {
      paper: plan.paper.added, questions: plan.questions.added, links: plan.paper_links.added, cards: plan.cards.added,
    }),
  ].filter(Boolean).join("\n");
  const progressOption = plan.cards.conflicts.length
    ? `<label class="mn-confirm-option"><input type="checkbox" data-use-deleted-progress><span>${escapeHtml(t("用删除前的复习进度（覆盖当前复习卡，换下的卡片留在删除登记里）"))}</span></label>`
    : "";
  const modal: ConfirmActionModal = new ConfirmActionModal(
    app,
    t("恢复「{title}」？", { title: record.paper.title }),
    detail,
    plan.differences.length ? t("保留当前版本并恢复") : t("确认是原卷并恢复"),
    () => onRestore({
      version: plan.version,
      useDeletedProgress: Boolean(modal.contentEl.querySelector<HTMLInputElement>("[data-use-deleted-progress]")?.checked),
    }),
    false,
    { size: plan.differences.length ? "lg" : "sm", extraHtml: differenceTable(plan.differences, questions) + progressOption },
  );
  modal.open();
}
