/**
 * PRAC2 样稿合成数据（G1 黄金剧本占位数据，非真实题库）。
 * 只用于 preview 分支的静态样稿，不进入产品代码。
 */

export interface FixtureQuestion {
  qid: string;
  type: "single_choice" | "fill_blank" | "spelling";
  stem: string;
  options?: string[];
  answer: string;
  explain: string;
}

export interface FixturePaper {
  id: string;
  title: string;
  count: number;
  selected: number;
}

/** G1：卷甲 20 题、乙 3 题；乙 Q3 与甲 Q7 完全一致（共享题）。 */
export const papers: FixturePaper[] = [
  { id: "paper_jia", title: "示例卷一", count: 20, selected: 2 },
  { id: "paper_yi", title: "乙卷", count: 3, selected: 1 },
];

export const questions: Record<string, FixtureQuestion> = {
  "q-jia-007": {
    qid: "q-jia-007",
    type: "single_choice",
    stem: "There ___ two books on the desk.",
    options: ["is", "are", "was"],
    answer: "are",
    explain: "主语 two books 是复数，一般现在时的 be 动词用 are。",
  },
  "q-jia-015": {
    qid: "q-jia-015",
    type: "fill_blank",
    stem: "I am interested ___ history and usually get up ___ six.",
    answer: "in，at",
    explain: "be interested in 为固定搭配；具体到某时刻用 at。",
  },
  "q-yi-003": {
    qid: "q-yi-003",
    type: "spelling",
    stem: "根据中文提示写出英文单词：必不可少的（形容词）",
    answer: "necessary",
    explain: "necessary：必不可少的，注意中间的 c 和双 s。",
  },
};

export interface FixturePack {
  id: string;
  generatedAt: string;
  studentPath: string;
  answerPath: string;
  /** 包内题号 P（order）→ 来源卷与来源 Q 号。 */
  items: Array<{ order: number; qid: string; paperId: string; sourceOrder: number }>;
}

export const packA: FixturePack = {
  id: "practice_fixture_A",
  generatedAt: "2026-01-02T10:00:00.000Z",
  studentPath: "重练包/英语重练-2026-01-02-A-学生卷.md",
  answerPath: "重练包/英语重练-2026-01-02-A-答案解析卷.md",
  items: [
    { order: 1, qid: "q-jia-007", paperId: "paper_jia", sourceOrder: 7 },
    { order: 2, qid: "q-jia-015", paperId: "paper_jia", sourceOrder: 15 },
    { order: 3, qid: "q-yi-003", paperId: "paper_yi", sourceOrder: 3 },
  ],
};

/** G2：同名重建后的新包 B，登记与 A 曾共用同一对路径。 */
export const packB: FixturePack = {
  id: "practice_fixture_B",
  generatedAt: "2026-01-05T09:12:00.000Z",
  studentPath: packA.studentPath,
  answerPath: packA.answerPath,
  items: [
    { order: 1, qid: "q-yi-003", paperId: "paper_yi", sourceOrder: 3 },
    { order: 2, qid: "q-jia-007", paperId: "paper_jia", sourceOrder: 7 },
  ],
};

/** S2 场景里 pack A 已有 3 次历史（G1 走完后的状态），只读展示。 */
export const packAHistory = [
  { order: 1, type: "单选", responded: "are", result: "答对" },
  { order: 2, type: "填空", responded: "at", result: "答对" },
  { order: 3, type: "拼写", responded: "necesary", result: "答错" },
];

export const folderLabel = "重练包/";
