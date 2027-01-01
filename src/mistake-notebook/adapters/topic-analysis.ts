import type { App } from "obsidian";
import { catalog, topics } from "../domain/knowledge";
import type { Suggestion } from "../domain/topic-suggestions";
import { t } from "../i18n";
import type { Question } from "../types";
import type { MistakeNotebookStore } from "./store";
import { analyzeTopics, askModel, readConnection } from "./topic-model";

interface AnalysisJob {
  running: boolean;
  cancelled: boolean;
  saved: number;
  suggestions: Suggestion[];
  error?: string;
}

/** 导入已提交后才发请求。等模型时释放保存队列，核对快照后再提交分类。 */
export class TopicAnalysis {
  private jobs = new Map<string, AnalysisJob>();

  constructor(private app: App, private store: MistakeNotebookStore,
    private notify: (paperId: string, message: string) => void) {}

  clear(): void { this.jobs.clear(); }

  status(paperId: string, pending: Question[]) {
    const job = this.jobs.get(paperId);
    if (!job) return null;
    const current = new Map(pending.map(q => [q.qid, q]));
    const suggestions = job.suggestions.filter(({ question }) => JSON.stringify(current.get(question.qid)) === JSON.stringify(question));
    return { ...job, suggestions };
  }

  async start(paperId: string, retry = false): Promise<void> {
    const connection = readConnection(this.app);
    if (this.jobs.get(paperId)?.running) return;
    if (!connection.automatic) {
      if (retry) this.notify(paperId, t("请在「模型设置」中开启自动整理，或手动开始分析"));
      return;
    }
    const state = this.store.snapshot;
    const ids = new Set(state.paper_links.filter(link => link.paper_id === paperId).map(link => link.qid));
    const pending = state.questions.filter(q => ids.has(q.qid) && !topics(q.tags).length);
    if (!pending.length) return;
    const folder = this.store.dataFolder;
    const job: AnalysisJob = { running: true, cancelled: false, saved: 0, suggestions: [] };
    this.jobs.set(paperId, job);
    const active = () => this.jobs.get(paperId) === job && !job.cancelled && this.store.dataFolder === folder
      && JSON.stringify(readConnection(this.app)) === JSON.stringify(connection)
      && this.store.snapshot.papers.some(paper => paper.id === paperId);
    try {
      const entries = await analyzeTopics(pending, catalog(state), "missing",
        prompt => askModel(this.app, connection, prompt), active);
      if (!active()) return;
      const current = new Map(this.store.snapshot.questions.map(q => [q.qid, q]));
      const ready = entries.filter(entry => entry.confident &&
        JSON.stringify(entry.question) === JSON.stringify(current.get(entry.question.qid)));
      job.suggestions = entries.filter(entry => !entry.confident);
      if (ready.length) {
        await this.store.updateKnowledge({ kind: "suggest", entries: ready }, active);
        job.saved = ready.length;
      }
    } catch (error) {
      job.error = error.message || t("自动整理失败，请重试");
    } finally {
      job.running = false;
      if (job.cancelled) return;
      if (this.jobs.get(paperId) === job && this.store.dataFolder === folder) {
        const pending = this.store.snapshot.questions.filter(q => ids.has(q.qid) && !topics(q.tags).length);
        const review = this.status(paperId, pending).suggestions.length;
        const missing = pending.length - review;
        const result = [
          job.saved && t("AI 已补全 {count} 题", { count: job.saved }),
          review && t("{count} 题待核对", { count: review }),
          missing && t("{count} 题需手动标注", { count: missing }),
        ].filter(Boolean);
        this.notify(paperId, job.error || result.join(t("，")) || t("本卷已全部分类"));
      }
    }
  }

  cancel(paperId: string): void {
    const job = this.jobs.get(paperId);
    if (!job?.running || job.cancelled) return;
    job.cancelled = true;
    job.running = false;
    this.jobs.delete(paperId);
  }
}
