import type { NotebookState, Question } from "../types";

export function topicPaperRows(state: Pick<NotebookState, "papers" | "paper_links">, questions: Question[]) {
  const papers = new Map(state.papers.map(paper => [paper.id, paper]));
  const remaining = new Map(questions.map(question => [question.qid, question]));
  const groups = new Map<string, Array<{ question: Question; order: number }>>();
  for (const link of state.paper_links) {
    const question = remaining.get(link.qid);
    if (!question || !papers.has(link.paper_id)) continue;
    if (!groups.has(link.paper_id)) groups.set(link.paper_id, []);
    groups.get(link.paper_id).push({ question, order: link.order });
    remaining.delete(link.qid);
  }
  const rows = [...groups].flatMap(([id, group]) => group
    .sort((left, right) => left.order - right.order)
    .map(row => ({ ...row, paper: papers.get(id) })));
  for (const question of remaining.values()) rows.push({ question, order: question.question_no, paper: null });
  return rows;
}
