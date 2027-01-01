import type { NotebookState, Question } from "../types";
import { topics } from "./knowledge";

export interface QuestionSearchContext {
  paperTitles?: string[];
  numbers?: string[];
}

export function questionSearchFields(
  state: NotebookState, question: Question, context: QuestionSearchContext = {},
): string[] {
  const causes = state.attempts
    .filter(attempt => attempt.qid === question.qid)
    .flatMap(attempt => state.knowledge.causes[attempt.attempt_id] ?? []);
  return [
    question.title,
    question.stem,
    ...question.options,
    question.answer,
    question.explain,
    ...topics(question.tags),
    ...causes,
    ...(context.paperTitles ?? []),
    String(question.question_no),
    `#${question.question_no}`,
    ...(context.numbers ?? []),
  ];
}

export function matchesQuestionSearch(
  state: NotebookState, question: Question, query: string, context: QuestionSearchContext = {},
): boolean {
  const key = query.trim().toLowerCase();
  if (!key) return true;
  return questionSearchFields(state, question, context)
    .some(text => text.toLowerCase().includes(key));
}
