export class PracticeDraft {
  values: Map<string, string>;
  current: string;
  conflicts = new Map<string, string>();
  private history: { qid: string; value: string; conflict?: string }[] = [];

  constructor(public base: Map<string, string>, firstQid = "", private changes = { version: 0 }) {
    this.values = new Map(this.base);
    this.current = firstQid;
  }

  get version() { return this.changes.version; }

  get dirty() {
    let count = 0;
    for (const [qid, value] of this.values) {
      if (this.base.get(qid) !== value) count++;
    }
    return count;
  }

  get canUndo() {
    return this.history.length > 0;
  }

  edit(qid: string, value: string, group = false) {
    if (!group || this.history[this.history.length - 1]?.qid !== qid) {
      this.history.push({ qid, value: this.values.get(qid)!, conflict: this.conflicts.get(qid) });
    }
    this.changes.version++;
    this.values.set(qid, value);
    this.conflicts.delete(qid);
  }

  undo() {
    const last = this.history.pop();
    if (!last) return;
    this.changes.version++;
    this.current = last.qid;
    this.values.set(last.qid, last.value);
    if (last.conflict !== undefined) this.conflicts.set(last.qid, last.conflict);
  }

  discard() {
    this.changes.version++;
    this.values = new Map(this.base);
    this.conflicts.clear();
    this.history = [];
  }

  merge(next: Map<string, string>, recorded: Set<string>) {
    const baseline = new Map(next);
    for (const qid of recorded) {
      this.values.delete(qid);
      this.conflicts.delete(qid);
      baseline.delete(qid);
    }
    for (const [qid, value] of this.values) {
      const baseline = this.base.get(qid);
      const file = next.get(qid) ?? baseline ?? "";
      if (value === baseline || value === file) {
        this.values.set(qid, file);
        this.conflicts.delete(qid);
      } else if (file !== baseline) this.conflicts.set(qid, file);
    }
    this.history = this.history.filter(item => !recorded.has(item.qid) && this.base.get(item.qid) === next.get(item.qid));
    this.base = baseline;
  }
}
