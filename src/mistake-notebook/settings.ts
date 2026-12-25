import type { MistakeNotebookSettings, ReviewConfig } from "./types";

export const VIEW_TYPE_MISTAKE_NOTEBOOK = "mistake-notebook";
export const DEFAULT_DATA_FOLDER = ".mistake-notebook/english-srs";
export const LEGACY_DATA_FOLDER = ".j-dashboard/english-srs";

export const DEFAULT_SETTINGS: MistakeNotebookSettings = {
  dataFolder: DEFAULT_DATA_FOLDER,
  paperFolder: "04-项目/英语/试卷",
  templateFolder: "07-模板/错题本",
  openOnStartup: false,
};

export const DEFAULT_REVIEW_CONFIG: ReviewConfig = {
  wrong_delay_days: 2,
  wrong_repeat_count: 2,
  right_delay_days: 5,
  right_repeat_count: 1,
  leech_threshold: 3,
};

export const SAMPLE_PIPE = `1. He ___ in Beijing since 2020. | A. lives; B. lived; C. has lived; D. is living | C | b. | since 加过去时间点，用现在完成时 | 英语/语法/现在完成时,错因/时态混淆
The book ___ I bought yesterday is interesting. | A. who; B. which; C. where; D. what | B | A | 先行词指物作宾语，用 which | 英语/语法/定语从句,错因/关系词
She is looking forward ___ you. | | to | at | look forward to doing sth. | 英语/词汇/介词搭配
必要的 (adj.) | | necessary | necesary | ne-ces-sa-ry | 英语/词汇/拼写`;

export const SAMPLE_JSON = JSON.stringify(
  [
    {
      stem: "The bridge ___ in 1998.",
      options: ["A. built", "B. was built", "C. is built", "D. has built"],
      answer: "B",
      student_answer: "A",
      explain: "过去时间 + 被动语态。",
      tags: ["英语/语法/被动语态"],
    },
    {
      stem: "机会 (n.)",
      options: [],
      answer: "opportunity",
      student_answer: "oppertunity",
      explain: "op-por-tu-ni-ty",
      tags: ["英语/词汇/拼写"],
    },
  ],
  null,
  2,
);
