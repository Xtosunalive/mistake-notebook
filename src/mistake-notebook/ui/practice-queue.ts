import type { PaperMark, practiceRows } from "../domain/practice-package";
import { PRACTICE_LABELS } from "./practice-labels";

export type MarkChoice = keyof typeof PRACTICE_LABELS.choices;
export type MarkFilter = keyof typeof PRACTICE_LABELS.filters;
type PracticeRow = ReturnType<typeof practiceRows>[number];
export type QueueRow = PracticeRow & {
  status: Exclude<MarkFilter, "all">;
  choice?: MarkChoice;
};

export class PracticeDraft {
  private choices = new Map<string, MarkChoice>();
  private history: { qid: string; previous?: MarkChoice }[] = [];

  get size() { return this.choices.size; }
  get canUndo() { return this.history.length > 0; }

  change(qid: string, choice?: MarkChoice): void {
    const previous = this.choices.get(qid);
    if (previous === choice) return;
    this.history.push({ qid, previous });
    if (choice) this.choices.set(qid, choice);
    else this.choices.delete(qid);
  }

  undo(): string | undefined {
    const entry = this.history.pop();
    if (!entry) return;
    if (entry.previous) this.choices.set(entry.qid, entry.previous);
    else this.choices.delete(entry.qid);
    return entry.qid;
  }

  queue(source: PracticeRow[]) {
    const counts = { all: source.length, pending: 0, marked: 0, recorded: 0, invalid: 0, right: 0, wrong: 0, skip: 0 };
    const recorded = { right: 0, wrong: 0 };
    const batch: PaperMark[] = [];
    const rows = source.map((row): QueueRow => {
      const qid = row.item.qid;
      if (row.problem) {
        counts.invalid++;
        return { ...row, status: "invalid" };
      }
      if (row.attempt) {
        const choice = row.attempt.is_correct ? "right" : "wrong";
        counts.recorded++;
        recorded[choice]++;
        return { ...row, status: "recorded", choice };
      }
      const choice = this.choices.get(qid);
      if (!choice) {
        counts.pending++;
        return { ...row, status: "pending" };
      }
      counts.marked++;
      counts[choice]++;
      if (choice !== "skip") batch.push({ qid, correct: choice === "right" });
      return { ...row, status: "marked", choice };
    });
    return { rows, counts, recorded, batch };
  }
}

export function nextPending(rows: QueueRow[], currentQid: string): QueueRow | undefined {
  const index = rows.findIndex(row => row.item.qid === currentQid);
  for (let step = 1; step < rows.length; step++) {
    const next = rows[(index + step) % rows.length];
    if (next.status === "pending") return next;
  }
}
