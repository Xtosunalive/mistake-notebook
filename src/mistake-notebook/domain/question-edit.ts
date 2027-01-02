import type { NotebookState, ParsedQuestion, Question } from "../types";
import { t, uncategorizedTag } from "../i18n";
import { stemKey } from "../utils";
import { choiceKey, choiceOptions } from "./grading";
import { questionKey } from "./question-identity";
import { isCause, topicPath, topics } from "./knowledge";
import { inferType } from "./parser";

export type QuestionInput = Pick<Question, "stem" | "answer" | "options" | "explain" | "tags"> & {
  type?: Question["type"];
};

export function prepareQuestion(input: QuestionInput, previous?: Question): ParsedQuestion {
  const stem = input.stem.trim();
  const answer = input.answer.trim();
  if (!stem || !answer) throw new Error(t("请填写题干和标准答案"));
  const options = input.options.map(text => text.trim()).filter(Boolean);
  if (options.length === 1 || options.length > 26) throw new Error(t("选择题需填写 2 到 26 个选项"));
  if (options.length && !choiceOptions(options).some(option => option.key === choiceKey(options, answer))) {
    throw new Error(t("请填写与选项匹配的标准答案"));
  }
  const current = topics(previous?.tags ?? []);
  const tags = new Set(input.tags.map(tag => current.includes(tag) ? tag : topicPath(tag)));
  for (const legacy of previous?.tags.filter(isCause) ?? []) tags.add(legacy);
  if (!tags.size) tags.add(uncategorizedTag());
  const type = options.length
    ? "single_choice"
    : input.type === "subjective" || input.type === "fill_blank"
      ? input.type
      : previous && previous.stem === stem && previous.answer === answer && JSON.stringify(previous.options) === JSON.stringify(options)
        ? previous.type
        : inferType(stem, options, answer);
  return { order: 1, stem, options, type, answer, student_answer: "", explain: input.explain.trim(), tags: [...tags] };
}

export function editQuestion(state: NotebookState, previous: Question, input: QuestionInput): NotebookState {
  const current = state.questions.find(q => q.qid === previous.qid);
  if (!current || JSON.stringify(current) !== JSON.stringify(previous)) throw new Error(t("题目已更新，请重新打开后编辑"));
  const { stem, options, type, answer, explain, tags } = prepareQuestion(input, current);
  const key = stemKey(stem);
  const qkey = questionKey(stem, options);
  if (qkey !== questionKey(previous.stem, previous.options) &&
    state.questions.some(q => q !== current && questionKey(q.stem, q.options) === qkey)) throw new Error(t("题库已存在相同题干"));
  // title 是已生成原卷中的标题锚点，展示和判题使用更新后的 stem。
  const updated = { ...current, stem, stem_key: key, options, type, answer, explain, tags };
  return { ...state, questions: state.questions.map(q => q === current ? updated : q) };
}
