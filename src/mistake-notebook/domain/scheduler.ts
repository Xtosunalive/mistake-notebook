import type { Attempt, Card, ReviewConfig, RoundLog } from "../types";
import { t } from "../i18n";
import { addDays, diffDays, nowIso } from "../utils";

export interface JudgeTransition {
  dueAfter: string | null;
  actionTaken: string;
}

/**
 * 艾宾浩斯式扩张间隔：首次巩固用配置的基准天数，之后每答对一次按 2 倍拉长，封顶 60 天。
 * 间隔变宽本身就是「记忆在巩固」的可观测证据，学习分析页的泳道按真实日期画点来体现它。
 */
export function consolidationIntervalDays(config: ReviewConfig, streak: number): number {
  const base = Math.max(0, config.right_delay_days);
  const step = Math.max(0, streak - 1);
  return Math.min(base * 2 ** step, 60);
}

/** 当前策略下第 1..6 次巩固的计划间隔，用于学习分析页展示遗忘曲线与阶梯。 */
export function consolidationLadder(config: ReviewConfig, steps = 6): number[] {
  return Array.from({ length: steps }, (_, index) => consolidationIntervalDays(config, index + 1));
}

export function applyWrong(
  card: Card,
  studentAnswer: string,
  config: ReviewConfig,
  date: string,
  timestamp = nowIso(),
): JudgeTransition {
  const dueAfter = addDays(date, config.wrong_delay_days);
  card.in_notebook = true;
  card.status = "due";
  card.last_student_answer = studentAnswer;
  card.cleared_at = null;
  card.mastered_at = null;
  card.archived_at = null;
  card.schedule.streak = 0;
  card.schedule.lapses += 1;
  card.schedule.phase = "wrong_review";
  card.schedule.interval_days = config.wrong_delay_days;
  card.schedule.remaining_appearances = config.wrong_repeat_count;
  card.schedule.total_planned_appearances = config.wrong_repeat_count;
  card.schedule.due_date = dueAfter;
  card.schedule.last_attempt_at = timestamp;
  card.schedule.last_result = false;
  card.is_leech = card.schedule.lapses >= config.leech_threshold;
  return {
    dueAfter,
    actionTaken: t("答错保留；{days} 天后进入 {count} 次重做周期", {
      days: config.wrong_delay_days,
      count: config.wrong_repeat_count,
    }),
  };
}

export function applyCorrect(
  card: Card,
  studentAnswer: string,
  config: ReviewConfig,
  date: string,
  timestamp = nowIso(),
): JudgeTransition {
  card.in_notebook = false;
  card.last_student_answer = studentAnswer;
  card.cleared_at = timestamp;
  card.schedule.streak += 1;
  card.schedule.last_attempt_at = timestamp;
  card.schedule.last_result = true;
  let dueAfter: string | null = null;

  if (card.schedule.phase === "wrong_review") {
    if (config.right_repeat_count > 0) {
      card.schedule.phase = "right_consolidate";
      card.schedule.interval_days = consolidationIntervalDays(config, card.schedule.streak);
      card.schedule.remaining_appearances = config.right_repeat_count;
      card.schedule.total_planned_appearances = config.right_repeat_count;
      dueAfter = addDays(date, card.schedule.interval_days);
      card.schedule.due_date = dueAfter;
      card.status = "scheduled";
    } else {
      card.schedule.remaining_appearances = 0;
      card.schedule.total_planned_appearances = 0;
      card.status = "mastered";
      card.mastered_at = timestamp;
    }
  } else {
    card.schedule.remaining_appearances = Math.max(0, card.schedule.remaining_appearances - 1);
    if (card.schedule.remaining_appearances === 0) {
      card.status = "mastered";
      card.mastered_at = timestamp;
    } else {
      card.schedule.interval_days = consolidationIntervalDays(config, card.schedule.streak);
      dueAfter = addDays(date, card.schedule.interval_days);
      card.schedule.due_date = dueAfter;
      card.status = "scheduled";
    }
  }

  return {
    dueAfter,
    actionTaken:
      card.status === "mastered"
        ? t("答对消除；巩固次数已完成，转为已掌握")
        : t("答对消除；{days} 天后巩固，剩余 {remaining} 次", {
          days: card.schedule.interval_days,
          remaining: card.schedule.remaining_appearances,
        }),
  };
}

/** 手动标记已掌握：只把卡片移出待复习并停排，不伪造作答记录与判分流水。 */
export function applyManualMastered(card: Card, timestamp = nowIso()): JudgeTransition {
  card.in_notebook = false;
  card.status = "mastered";
  card.cleared_at = card.cleared_at || timestamp;
  card.mastered_at = timestamp;
  card.archived_at = null;
  card.schedule.remaining_appearances = 0;
  return {
    dueAfter: null,
    actionTaken: t("手动标记已掌握；移出待复习，不再安排复习"),
  };
}

/** 归档是可恢复的移出视线：保留计划字段，不伪造作答，也不改动题目与历史记录。 */
export function applyArchived(card: Card, timestamp = nowIso()): void {
  card.in_notebook = false;
  card.status = "archived";
  card.archived_at = timestamp;
}

/** 恢复按归档前留下的计划现算：到期回待复习，未到期回巩固，无剩余次数回已掌握。 */
export function restoreArchived(card: Card, date: string, timestamp = nowIso()): void {
  if (card.status !== "archived") return;
  card.archived_at = null;
  if (card.schedule.remaining_appearances > 0) {
    const due = diffDays(date, card.schedule.due_date) >= 0;
    card.status = due ? "due" : "scheduled";
    card.in_notebook = due;
    return;
  }
  card.status = "mastered";
  card.in_notebook = false;
  card.mastered_at = card.mastered_at || timestamp;
}

export function createWrongCard(
  qid: string,
  studentAnswer: string,
  config: ReviewConfig,
  date: string,
  timestamp = nowIso(),
): { card: Card; transition: JudgeTransition } {
  const card: Card = {
    qid,
    status: "due",
    in_notebook: true,
    is_leech: false,
    last_student_answer: studentAnswer,
    schedule: {
      phase: "wrong_review",
      due_date: date,
      interval_days: config.wrong_delay_days,
      remaining_appearances: config.wrong_repeat_count,
      total_planned_appearances: config.wrong_repeat_count,
      streak: 0,
      lapses: 0,
      last_attempt_at: null,
      last_result: null,
    },
    cleared_at: null,
    mastered_at: null,
    archived_at: null,
  };
  const transition = applyWrong(card, studentAnswer, config, date, timestamp);
  return { card, transition };
}

/** 未进错题本的题只在答错时建卡。主动加练答对时保留手动掌握状态。 */
export function schedulePractice(cards: Card[], qid: string, correct: boolean, answer: string,
  config: ReviewConfig, date: string, timestamp: string): JudgeTransition {
  const card = cards.find(entry => entry.qid === qid);
  if (correct) {
    if (!card) return { dueAfter: null, actionTaken: t("练习答对，已记录作答") };
    if (card.status === "mastered") {
      card.last_student_answer = answer;
      card.schedule.last_attempt_at = timestamp;
      card.schedule.last_result = true;
      return { dueAfter: null, actionTaken: t("练习答对，保持已掌握") };
    }
    if (card.status === "archived") {
      restoreArchived(card, date, timestamp);
    }
    return applyCorrect(card, answer, config, date, timestamp);
  }
  if (card) return applyWrong(card, answer, config, date, timestamp);
  const created = createWrongCard(qid, answer, config, date, timestamp);
  cards.push(created.card);
  return created.transition;
}

export function scanDueCards(cards: Card[], date: string): Card[] {
  const changed: Card[] = [];
  for (const card of cards) {
    if (card.status !== "scheduled" || card.schedule.remaining_appearances <= 0) continue;
    if (diffDays(date, card.schedule.due_date) < 0) continue;
    card.in_notebook = true;
    card.status = "due";
    changed.push(card);
  }
  return changed;
}

export function liveStatus(card: Card, date: string): string {
  if (card.status === "mastered" || card.status === "archived") return card.status;
  if (card.in_notebook) return "due";
  if (card.schedule.remaining_appearances > 0 && diffDays(date, card.schedule.due_date) >= 0) return "due";
  return "scheduled";
}

export function currentRoundStats(attempts: Attempt[], rounds: RoundLog[]): {
  answered: number;
  correct: number;
  wrong: number;
} {
  const lastRound = rounds.length ? rounds[rounds.length - 1].timestamp : "";
  const current = attempts.filter((attempt) => attempt.scene === "notebook_review" && attempt.timestamp > lastRound);
  return {
    answered: current.length,
    correct: current.filter((attempt) => attempt.is_correct).length,
    wrong: current.filter((attempt) => !attempt.is_correct).length,
  };
}
