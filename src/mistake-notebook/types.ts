export type QuestionType = "single_choice" | "fill_blank" | "spelling" | "subjective";
export type CardStatus = "due" | "scheduled" | "mastered" | "archived";
export type ReviewPhase = "wrong_review" | "right_consolidate";
export type AttemptScene = "first_attempt" | "notebook_review";
export type JudgeMode = "auto" | "manual_mark";
export type MainTab = "home" | "import" | "notebook" | "review" | "vault";
export type Locale = "zh" | "en" | "ko";
export type LanguageSetting = "auto" | Locale;

export interface MistakeNotebookSettings {
  dataFolder: string;
  paperFolder: string;
  /** 原卷 / 随卷错题本 Markdown 模板目录；留空只用内置模板 */
  templateFolder: string;
  openOnStartup: boolean;
  /** Mose-Isolate 外观主题预设编号 "00"–"09"，缺省或非法值按 "00" 处理 */
  themePreset: string;
  /** 界面语言：auto 跟随 Obsidian，或手动指定 zh / en / ko */
  language?: LanguageSetting;
}

export interface Question {
  qid: string;
  /** 题目首次入库时生成的稳定题号，不随卷内顺序或列表筛选变化 */
  question_no: number;
  title: string;
  type: QuestionType;
  stem: string;
  stem_key: string;
  options: string[];
  answer: string;
  explain: string;
  tags: string[];
}

/** 主观题导入时的原题依据，评定和历史按它展示。 */
export interface QuestionSnapshot extends Pick<Question, "type" | "stem" | "options" | "answer" | "explain" | "tags"> {
  version: 1;
  order: number;
}

export interface ParsedQuestion {
  order: number;
  type: QuestionType;
  stem: string;
  options: string[];
  answer: string;
  student_answer: string;
  explain: string;
  tags: string[];
  type_unresolved?: boolean;
}

export interface Paper {
  id: string;
  title: string;
  path: string;
  nb_path: string;
  created_at: string;
  /** 原卷是否由结构化模板生成，用于选择稳定 Block ID 或兼容标题链接 */
  markdown_contract?: "structured" | "heading";
  /** 标题 + 题目指纹，用于阻止同一批内容被重复导入 */
  import_key?: string;
  /** 导入来源的问题行（含重复行），用于按行指纹核对原卷 */
  source_basis?: { version: 1; rows: { order: number; key: string }[] };
}

export interface PaperLink {
  paper_id: string;
  qid: string;
  order: number;
  local_block_id: string;
}

export interface Schedule {
  phase: ReviewPhase;
  due_date: string;
  interval_days: number;
  remaining_appearances: number;
  total_planned_appearances: number;
  streak: number;
  lapses: number;
  last_attempt_at: string | null;
  last_result: boolean | null;
}

export interface Card {
  qid: string;
  status: CardStatus;
  in_notebook: boolean;
  is_leech: boolean;
  last_student_answer: string;
  schedule: Schedule;
  cleared_at: string | null;
  mastered_at: string | null;
  archived_at: string | null;
}

export interface Attempt {
  attempt_id: string;
  practice_id?: string;
  qid: string;
  timestamp: string;
  scene: AttemptScene;
  judge_mode: JudgeMode;
  paper_id: string;
  source_ref: string;
  student_answer: string;
  is_correct: boolean;
  action_taken: string;
  due_after: string | null;
  /** 作答时的题目标签快照：题目删除后仍按最后已知标签计入历史统计。 */
  tags: string[];
  basis?: QuestionSnapshot;
}

/** 主观题带原答导入时暂存的待评作答，人工评定后才计入作答记录。 */
export interface PendingReview {
  attempt_id: string;
  qid: string;
  paper_id: string;
  timestamp: string;
  student_answer: string;
  causes: string[];
  basis?: QuestionSnapshot;
}

export interface PracticePackage {
  id: string;
  studentPath: string;
  answerPath: string;
  generatedAt: string;
  items: { qid: string; paperId: string; order: number; fingerprint: string }[];
}

export interface DailyRecord {
  attempts: number;
  correct: number;
  wrong: number;
}

export interface ReviewConfig {
  wrong_delay_days: number;
  wrong_repeat_count: number;
  right_delay_days: number;
  right_repeat_count: number;
  leech_threshold: number;
}

export interface RoundLog {
  round_id: string;
  timestamp: string;
  answered: number;
  correct: number;
  wrong: number;
}

export interface Knowledge {
  /** 用户显式建立的目录，包含尚未关联题目的路径。 */
  paths: string[];
  /** 以 attempt_id 关联的可编辑错因，独立于只追加的作答流水。 */
  causes: Record<string, string[]>;
  /** 知识点语义实体；path 只是当前人类可读地址，topic_id 才是稳定身份。 */
  topics?: KnowledgeTopic[];
  /** 实体笔记登记表；last_seen_path 是扫描缓存，实际关联以笔记 frontmatter 为准。 */
  notes?: KnowledgeNote[];
}

export type KnowledgeTopicStatus = "active" | "archived";

export interface KnowledgeTopic {
  id: string;
  path: string;
  created_at: string;
  status: KnowledgeTopicStatus;
  merged_into?: string;
}

export interface KnowledgeNote {
  id: string;
  topic_id: string;
  preferred_path: string;
  /** 最近一次扫描到的实际路径；缺失时保留旧值，便于人工找回。 */
  last_seen_path: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export interface NotebookState {
  knowledge: Knowledge;
  papers: Paper[];
  questions: Question[];
  paper_links: PaperLink[];
  cards: Card[];
  attempts: Attempt[];
  pending_reviews: PendingReview[];
  daily_log: Record<string, DailyRecord>;
  config: ReviewConfig;
  rounds: RoundLog[];
}

export interface ParseResult {
  items: ParsedQuestion[];
  format: "empty" | "PIPE" | "JSON" | "MARKDOWN";
  error: string | null;
  warnings: string[];
}

export interface GradeResult {
  ok: boolean;
  skipped: boolean;
}

export interface ImportResult {
  paper: Paper;
  added: number;
  reused: number;
  wrong: number;
  attempts: number;
  /** 本次导入暂存为主观题待评的行数 */
  pending: number;
  /** 同一批输入中因 stem_key 重复而被跳过的行数 */
  skipped: number;
}
