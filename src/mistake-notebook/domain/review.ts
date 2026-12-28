import { topicBranches, topics } from "./knowledge";
import { dayKey } from "./analysis";
import type { Attempt, NotebookState, Question } from "../types";

export function reviewMetrics(state: NotebookState): {
  total: number;
  correct: number;
  accuracy: number;
  auto: number;
  manual: number;
  mastered: number;
  leeches: number;
} {
  const total = state.attempts.length;
  const correct = state.attempts.filter((attempt) => attempt.is_correct).length;
  const manual = state.attempts.filter((attempt) => attempt.judge_mode === "manual_mark").length;
  return {
    total,
    correct,
    accuracy: total ? Math.round((correct / total) * 100) : 0,
    auto: total - manual,
    manual,
    mastered: state.cards.filter((card) => card.status === "mastered").length,
    leeches: state.cards.filter((card) => card.is_leech && card.status !== "mastered" && card.status !== "archived").length,
  };
}

/** 题目标签以现存题目为准；题目删除后回退到该次作答保存的标签快照。 */
function attemptTags(attempt: Attempt, question: Question | undefined): string[] {
  return question ? question.tags : (attempt.tags || []);
}

export function errorDistribution(state: NotebookState): Array<{ tag: string; count: number }> {
  const questionMap = new Map(state.questions.map((question) => [question.qid, question]));
  const counts = new Map<string, number>();
  for (const attempt of state.attempts) {
    if (attempt.is_correct) continue;
    for (const tag of attemptTags(attempt, questionMap.get(attempt.qid))) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag, "zh-CN"));
}

export interface TagStat {
  tag: string;
  attempts: number;
  wrong: number;
  questions: number;
  rate: number;
}

export type TagMetric = "wrong" | "rate";

export function tagStats(state: NotebookState, start: string, end: string, metric: TagMetric = "rate"): TagStat[] {
  const questionMap = new Map(state.questions.map(question => [question.qid, question]));
  const stats = new Map<string, { attempts: number; wrong: number; questions: Set<string> }>();
  for (const attempt of state.attempts) {
    const date = dayKey(attempt.timestamp);
    if (date < start || date > end) continue;
    const tags = new Set(topics(attemptTags(attempt, questionMap.get(attempt.qid))).flatMap(topicBranches));
    for (const tag of tags) {
      const current = stats.get(tag) || { attempts: 0, wrong: 0, questions: new Set<string>() };
      current.attempts += 1;
      if (!attempt.is_correct) current.wrong += 1;
      current.questions.add(attempt.qid);
      stats.set(tag, current);
    }
  }
  return [...stats.entries()]
    .map(([tag, value]) => ({
      tag,
      attempts: value.attempts,
      wrong: value.wrong,
      questions: value.questions.size,
      rate: value.attempts ? Math.round((value.wrong / value.attempts) * 100) : 0,
    }))
    .filter((item) => item.wrong > 0)
    .sort(compareTagStats(metric));
}

export function compareTagStats(metric: TagMetric) {
  return (left: TagStat, right: TagStat) => {
    // 先按原始分数比较，避免显示百分比四舍五入后把不同错误率排成并列。
    if (metric === "rate") {
      const delta = right.wrong * left.attempts - left.wrong * right.attempts;
      if (delta) return delta;
    }
    return right.wrong - left.wrong || right.attempts - left.attempts || left.tag.localeCompare(right.tag, "zh-CN");
  };
}

export function attemptsForQuestion(attempts: Attempt[], qid: string): Attempt[] {
  return attempts
    .filter((attempt) => attempt.qid === qid)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

export function questionMap(state: NotebookState): Map<string, Question> {
  return new Map(state.questions.map((question) => [question.qid, question]));
}
