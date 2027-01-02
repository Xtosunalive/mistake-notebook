import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

// Obsidian 的 npm 包只有类型声明。运行真实 Store，宿主文件操作只接入内存。
const bundle = await build({
  stdin: {
    contents: `
      export { MistakeNotebookStore } from "./src/mistake-notebook/adapters/store";
      export { MESSAGES, setLocaleForTest, t } from "./src/mistake-notebook/i18n";
      export { parseBatchInput } from "./src/mistake-notebook/domain/parser";
      export { filterQueueRows, priorityQueueItems } from "./src/mistake-notebook/domain/review-queue";
      export { matchesQuestionSearch } from "./src/mistake-notebook/domain/question-search";
      export { DEFAULT_PAGE_SIZE, pageTokens, pagerHtml, paginate } from "./src/mistake-notebook/ui/paging";
      export { renderRichText } from "./src/mistake-notebook/ui/rich-text";
      export { appendGuideToNote } from "./src/mistake-notebook/domain/topic-guide";
      export { buildTopicGuidePrompt } from "./src/mistake-notebook/domain/topic-guide";
      export { practiceRevision, practiceRows, questionFingerprint, checkedAnswers, practiceAnswerKeyReady } from "./src/mistake-notebook/domain/practice-package";
      export { readPracticeAnswers, generatePracticePackageMarkdown } from "./src/mistake-notebook/adapters/markdown";
      export { matchesOriginal, resolveOriginal } from "./src/mistake-notebook/adapters/paper-source";
      export { todayString } from "./src/mistake-notebook/utils";
      export { reconcileNotebookState } from "./src/mistake-notebook/domain/reconciliation";
      export { planKnowledgeChangeNotes } from "./src/mistake-notebook/domain/knowledge-learning";
      export { TopicAnalysis } from "./src/mistake-notebook/adapters/topic-analysis";
      export { completionUrl, saveConnection } from "./src/mistake-notebook/adapters/topic-model";
      export { parseTarget } from "./src/mistake-notebook/ui/practice-links";
      export { openOriginalQuestion } from "./src/mistake-notebook/ui/open-original";
      export { PracticeSession } from "./src/mistake-notebook/ui/practice-session";
      export { openPendingReviews } from "./src/mistake-notebook/domain/pending-review";
      export { hash16 } from "./src/mistake-notebook/utils";
      export { TFile, setResponder } from "obsidian";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  plugins: [{
    name: "memory-vault",
    setup(builder) {
      builder.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "memory" }));
      builder.onLoad({ filter: /.*/, namespace: "memory" }, () => ({
        contents: `
          let respond;
          export const setResponder = fn => { respond = fn; };
          export const requestUrl = request => respond(request);
          export class TFile {
            constructor(path) { this.path = path; this.extension = path.split(".").pop(); }
          }
          export const normalizePath = path => path;
          export class Menu { addSeparator() {} addItem(fn) { fn({ setTitle: () => {}, setIcon: () => {}, onClick: () => {} }); } }
          export class Keymap { static isModEvent() { return false; } }
          export class MarkdownView {}
          export class Modal { constructor() {} open() {} close() {} }
          export class SuggestModal { constructor() {} open() {} close() {} }
          export class FuzzySuggestModal { constructor() {} open() {} close() {} }
          export class AbstractInputSuggest {}
          export class Setting { constructor() {} }
          export class Scope { constructor() {} register() {} }
          export const setIcon = () => {};
          export const debounce = fn => fn;
          export class Notice { constructor() {} hide() {} }
          export const getFrontMatterInfo = undefined;
          export const parseYaml = yaml => Object.fromEntries(yaml.split("\\n").map(line => {
            const i = line.indexOf(":");
            const value = line.slice(i + 1).trim();
            try { return [line.slice(0, i), JSON.parse(value)]; }
            catch { return [line.slice(0, i), value]; }
          }));
        `,
      }));
    },
  }],
});

const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
const { MESSAGES, setLocaleForTest, t, parseBatchInput, filterQueueRows, priorityQueueItems, matchesQuestionSearch, DEFAULT_PAGE_SIZE, pageTokens, pagerHtml, paginate, renderRichText, appendGuideToNote, buildTopicGuidePrompt, readPracticeAnswers, practiceRevision, generatePracticePackageMarkdown, practiceRows, questionFingerprint, checkedAnswers, practiceAnswerKeyReady, matchesOriginal, resolveOriginal, openPendingReviews, MistakeNotebookStore, PracticeSession, TFile, TopicAnalysis, completionUrl, saveConnection, setResponder, planKnowledgeChangeNotes, todayString, parseTarget, openOriginalQuestion, hash16 } = await import("data:text/javascript;base64," + source);

const question = {
  order: 1, type: "fill_blank", stem: "I ___ here.", answer: "am", student_answer: "is",
  options: [], tags: ["语法"], explain: "",
};

async function memoryVault() {
  const files = new Map();
  const notices = [];
  const markdown = new Map();
  const adapter = {
    exists: async path => files.has(path),
    list: async folder => {
      const children = [...files.keys()].filter(path => path.startsWith(folder + "/"));
      const paths = new Set(children.map(path => folder + "/" + path.slice(folder.length + 1).split("/")[0]));
      return {
        files: [...paths].filter(path => typeof files.get(path) === "string"),
        folders: [...paths].filter(path => typeof files.get(path) !== "string"),
      };
    },
    mkdir: async path => files.set(path, null),
    write: async (path, text) => files.set(path, text),
    process: async (path, fn) => {
      const next = fn(await adapter.read(path));
      await adapter.write(path, next);
      return next;
    },
    read: async path => {
      assert.ok(files.has(path), path);
      return files.get(path);
    },
    remove: async path => {
      markdown.delete(path);
      return files.delete(path);
    },
    append: async (path, text) => files.set(path, (files.get(path) ?? "") + text),
    rename: async (from, to) => {
      files.set(to, await adapter.read(from));
      markdown.delete(from);
      markdown.delete(to);
      files.delete(from);
    },
  };
  // 同一份文件在索引和按路径查询时共享宿主对象。
  const fileAt = path => {
    if (!markdown.has(path)) markdown.set(path, new TFile(path));
    return markdown.get(path);
  };
  const events = new Set();
  const vault = {
    on(event, handler) {
      const ref = { event, handler };
      events.add(ref);
      return ref;
    },
    offref: ref => events.delete(ref),
    adapter,
    getMarkdownFiles: () => [...files.keys()].filter(path => path.endsWith(".md")).map(fileAt),
    getAbstractFileByPath: path => {
      if (typeof files.get(path) === "string") return fileAt(path);
      const roots = new Map();
      const node = (name, isFile) => {
        if (isFile) return new TFile(name);
        const folder = { path: name, children: [] };
        roots.set(name, folder);
        return folder;
      };
      for (const filePath of [...files.keys()].filter(key => typeof files.get(key) === "string")) {
        const segments = filePath.split("/");
        let parent = null;
        let currentPath = "";
        for (const [index, segment] of segments.entries()) {
          currentPath = currentPath ? `${currentPath}/${segment}` : segment;
          const isFile = index === segments.length - 1;
          if (roots.has(currentPath) && !isFile) {
            parent = roots.get(currentPath);
            continue;
          }
          const child = node(currentPath, isFile);
          if (parent) parent.children.push(child);
          parent = isFile ? null : child;
        }
      }
      return roots.get(path) ?? null;
    },
    read: file => adapter.read(file.path),
    cachedRead: file => adapter.read(file.path),
    create: async (path, text) => {
      assert.ok(!files.has(path), path);
      await adapter.write(path, text);
      return new TFile(path);
    },
    modify: (file, text) => adapter.write(file.path, text),
    delete: file => adapter.remove(file.path),
    process: async (file, fn) => adapter.write(file.path, fn(await adapter.read(file.path))),
  };
  const metadataCache = {
    getFileCache(file) {
      const text = files.get(file.path);
      const block = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
      const frontmatter = Object.fromEntries(block.split("\n").map(line => {
        const index = line.indexOf(":");
        if (index < 1) return [];
        const key = line.slice(0, index).trim();
        const value = line.slice(index + 1).trim().replace(/^"|"$/g, "");
        return value ? [key, value] : [];
      }).filter(entry => entry.length === 2));
      return { frontmatter };
    },
  };
  const settings = { dataFolder: "data", paperFolder: "papers", templateFolder: "" };
  const createStore = () => new MistakeNotebookStore({ vault, metadataCache }, () => settings, text => notices.push(text));
  const open = async () => {
    const store = createStore();
    await store.load();
    return store;
  };
  return { adapter, files, open, createStore, notices, settings, events, app: { vault, metadataCache }, store: await open() };
}

async function withOneMistake() {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question]);
  const qid = vault.store.snapshot.questions[0].qid;
  const judge = store => store.judge(qid, paper.id, false, "are", "auto");
  return { ...vault, paper, judge };
}

test("重练包生成学生卷和答案解析，且不登记进题库状态", async () => {
  const { files, paper, store } = await withOneMistake();
  const before = structuredClone(store.snapshot);
  const result = await store.createPracticePackage("卷一", [{ qid: store.snapshot.questions[0].qid, paperId: paper.id }], store.dataFolder);
  assert.equal(result.items.length, 1);
  const student = files.get(result.studentPath);
  const answers = files.get(result.answerPath);
  assert.ok(student.includes("kind: \"student_paper\""));
  assert.ok(student.includes("题库ID："));
  assert.ok(!student.includes("**答案：** am"));
  assert.ok(answers.includes("kind: \"answer_key\""));
  assert.ok(answers.includes("**答案：** am"));
  assert.deepEqual(store.snapshot, before);
  assert.deepEqual(await store.listPracticePackages(), [result]);
});

test("重练单题立即提交后回调未交草稿保留", async () => {
  const { store, files, app } = await memoryVault();
  const { paper } = await store.importPaper("两题卷", [
    { ...question, stem: "One ___ here.", student_answer: "" },
    { ...question, stem: "Two ___ there.", order: 2, student_answer: "" },
  ]);
  const items = store.snapshot.questions.map(item => ({ qid: item.qid, paperId: paper.id }));
  const pack = await store.createPracticePackage("两题卷", items, store.dataFolder);
  const student = files.get(pack.studentPath).replace("______", "am");
  files.set(pack.studentPath, student);
  const order = [];
  const session = new PracticeSession(app, store, () => order.push("redraw"), () => order.push("select"),
    async () => order.push("saved"));
  await session.activate(pack, true);
  session.draft.edit(items[1].qid, "C", true);
  order.length = 0;
  let settled = false;
  session.submit([{ qid: items[0].qid, answer: "am" }], "", {
    immediate: true,
    onSettled: () => { settled = true; },
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(settled, true, "onSettled must run after the final redraw");
  assert.deepEqual(order, ["redraw", "saved", "redraw"]);
  const attempt = store.snapshot.attempts.find(item => item.qid === items[0].qid);
  assert.equal(attempt.practice_id, pack.id);
  assert.equal(attempt.is_correct, true);
  assert.equal(session.draft.values.get(items[1].qid), "C");
  session.dispose();
});

test("跨卷共用题保留本次所选原卷，连点不生成两份，同名重练不覆盖", async () => {
  const { store, files } = await withOneMistake();
  const { paper } = await store.importPaper("另一卷", [{ ...question, order: 9 }]);
  const item = { qid: store.snapshot.questions[0].qid, paperId: paper.id };
  const create = () => store.createPracticePackage("另一卷", [item], store.dataFolder);
  const [first, duplicate] = await Promise.allSettled([create(), create()]);
  assert.equal(first.status, "fulfilled");
  assert.equal(duplicate.status, "rejected");
  assert.equal((await store.listPracticePackages()).length, 1);
  const pack = first.value;
  assert.match(files.get(pack.studentPath), /### P01/);
  assert.match(files.get(pack.answerPath), /\[\[#\^mn-source-P01\|另一卷 Q9\]\]/);
  assert.equal(pack.items[0].paperId, paper.id);
  assert.equal(pack.items[0].order, 9);
  const original = files.get(pack.studentPath);
  files.set(pack.studentPath, "人工修改");
  assert.notEqual((await create()).studentPath, pack.studentPath);
  assert.equal(files.get(pack.studentPath), "人工修改");
  await assert.rejects(store.createPracticePackage("另一卷", [item, item], store.dataFolder), /重复/);
  await assert.rejects(store.createPracticePackage("另一卷", [{ ...item, paperId: "missing" }], store.dataFolder), /失效/);
  const submit = () => submitPractice(store, pack, [{ qid: item.qid, answer: "am" }], store.dataFolder);
  await assert.rejects(submit(), /文件不可用/);
  files.set(pack.studentPath, original);
  await submit();
  assert.equal(store.snapshot.attempts.at(-1).paper_id, paper.id);
});

test("生成清单或答案卷失败时只回滚新建且未被编辑的文件", async () => {
  for (const edited of [true, false]) {
    const { store, adapter, files, paper } = await withOneMistake();
    const write = adapter.write;
    adapter.write = async (path, text) => {
      if (path.endsWith(edited ? "-答案解析.md" : "practice_packages.json.tmp")) {
        if (edited) files.set([...files.keys()].find(key => key.includes("/重练包/")), "改动");
        throw new Error("模拟写失败");
      }
      await write(path, text);
    };
    const items = [{ qid: store.snapshot.questions[0].qid, paperId: paper.id }];
    await assert.rejects(store.createPracticePackage("卷一", items, store.dataFolder), edited ? /已保留/ : /模拟写失败/);
    assert.deepEqual(await store.listPracticePackages(), []);
    assert.deepEqual([...files].filter(([path]) => path.includes("/重练包/")).map(([, text]) => text), edited ? ["改动"] : []);
  }
});

async function submitPractice(store, pack, answers, folder) {
  const source = (await store.inspectPracticePackages()).find(item => item.pack.id === pack.id);
  return store.submitPracticeAnswers(pack, answers, folder, source ? practiceRevision(source) : "");
}

async function goldenPractice(store) {
  const choice = { ...question, type: "single_choice", student_answer: "", stem: "There ___ two books on the desk.",
    options: ["A. is", "B. are", "C. was"], answer: "B", explain: "主语 two books 是复数，be 动词用 are。" };
  const blank = { ...question, student_answer: "", stem: "She works ___ a hospital.", answer: "in，at",
    explain: "at 强调工作地点，in 强调在医院里。两种说法都可以。" };
  const spelling = { ...question, student_answer: "", type: "spelling", stem: "写出英文单词：必不可少的",
    answer: "necessary", explain: "necessary 中间只有一个 c，后面有两个 s。" };
  const paper = (name, rows) => store.importPaper(name, rows.map((row, i) => ({ ...row, order: i + 1 })));
  const other = name => ({ ...question, student_answer: "", stem: "I ___ " + name + "." });
  const first = Array.from({ length: 20 }, (_, i) => other(["a student", "in the garden", "my father's son", "at school",
    "happy today", "eleven years old", "", "a good swimmer", "a teacher", "reading a book", "hungry", "from China",
    "on my way", "tired", "", "late for class", "ready", "in the kitchen", "wearing a coat", "a little nervous"][i]));
  first[6] = choice;
  first[14] = blank;
  const { paper: a } = await paper("英语周测 · 甲", first);
  const { paper: b } = await paper("英语周测 · 乙", [other("in the classroom"), choice, spelling]);
  const item = (source, order) => ({
    paperId: source.id, qid: store.snapshot.paper_links.find(link => link.paper_id === source.id && link.order === order).qid,
  });
  return { a, b, items: [item(a, 7), item(a, 15), item(b, 3)], shared: item(b, 2) };
}

function fillPractice(text) {
  const answers = ["are", "______", "necesary"];
  return text.replace(/______$/gm, () => answers.shift());
}

test("重练卷跨原卷读真实输入，按题共享历史，按卷补录，原卷内容不变", async () => {
  const { store, files, open } = await memoryVault();
  const { a, b, items, shared } = await goldenPractice(store);
  assert.equal(items[0].qid, shared.qid);
  const originals = [files.get(a.path), files.get(b.path)];
  const pack = await store.createPracticePackage("全部卷子", items, "data");
  const student = fillPractice(files.get(pack.studentPath));
  const rows = practiceRows(store.snapshot, pack);
  for (const newline of ["\n", "\r", "\r\n"]) {
    const text = "\uFEFF" + student.replaceAll("\n", newline);
    assert.deepEqual([...readPracticeAnswers(text, rows).values()], ["are", "", "necesary"]);
  }
  for (const broken of [files.get(pack.answerPath), student.replace("P02", "P01"), student.replace("甲 Q7", "乙 Q90"),
    student.replace("**作答：** are", "**作答：** are **作答：** B"), student.replace("\n\n- 题库ID", "\n## P99 fake\n- 题库ID"), student.replace(items[1].qid, items[0].qid),
    student.replace("B. are", "B. was"), student + "### P04 多余", student.replace("______", "\n**作答：** is"),
    student.replace("### P02", "### P03 假标题\n### P02"), student.replaceAll("a hospital", "a bank")]) {
    assert.throws(() => readPracticeAnswers(broken, rows));
  }
  files.set(pack.studentPath, student);
  const batch = [...readPracticeAnswers(student, rows)].filter(([, value]) => value).map(([qid, answer]) => ({ qid, answer }));
  await assert.rejects(submitPractice(store, pack, [{ ...batch[0], answer: "B. wrong" }], "data"), /单选/);
  const revision = practiceRevision((await store.inspectPracticePackages())[0]);
  files.set(pack.studentPath, student.replace("necesary", "necessary"));
  await assert.rejects(store.submitPracticeAnswers(pack, batch, "data", revision), /变化/);
  assert.equal(store.snapshot.attempts.length, 0);
  files.set(pack.studentPath, student);
  await submitPractice(store, pack, batch, "data");
  assert.deepEqual(store.snapshot.attempts.map(t => [t.paper_id, t.student_answer, t.is_correct, t.judge_mode]),
    [[a.id, "are", true, "auto"], [b.id, "necesary", false, "auto"]]);
  assert.deepEqual(store.snapshot.cards.map(c => c.qid), [items[2].qid]);
  assert.deepEqual(Object.values(store.snapshot.daily_log), [{ attempts: 2, correct: 1, wrong: 1 }]);
  await submitPractice(store, pack, [{ qid: items[1].qid, answer: "at" }], "data");
  const second = await store.createPracticePackage("乙", [shared], "data");
  const state = (await open()).snapshot;
  assert.equal(practiceRows(state, second)[0].attempt, undefined);
  assert.equal(practiceRows(state, pack).filter(row => row.attempt).length, 3);
  assert.deepEqual(Object.values(state.daily_log), [{ attempts: 3, correct: 2, wrong: 1 }]);
  assert.deepEqual([state.papers.length, state.questions.length, state.paper_links.length, state.rounds.length], [2, 22, 23, 0]);
  assert.deepEqual([files.get(a.path), files.get(b.path)], originals);
});

test("题干包含 Markdown 标题，单选唯一全文为 I 时保留原文并判对", async () => {
  for (const answer of ["B", "I"]) {
    const { store, files } = await memoryVault();
    const { paper } = await store.importPaper("字母卷", [{ ...question, type: "single_choice", student_answer: "",
      stem: "### P99 Who am ___?", options: ["A. he", "B. I"], answer }]);
    const qid = store.snapshot.questions[0].qid;
    const pack = await store.createPracticePackage("字母卷", [{ qid, paperId: paper.id }], "data");
    const text = files.get(pack.studentPath).replace("______", "I");
    files.set(pack.studentPath, text);
    assert.equal(readPracticeAnswers(text, practiceRows(store.snapshot, pack)).get(qid), "I");
    await submitPractice(store, pack, [{ qid, answer: "I" }], "data");
    assert.equal(store.snapshot.attempts[0].student_answer, "I");
    assert.ok(store.snapshot.attempts[0].is_correct);
  }
});

async function practiceFixture() {
  const vault = await memoryVault();
  const { store } = vault;
  const { paper } = await store.importPaper("模拟卷", ["First", "Second", "Third"].map((stem, index) => ({
    ...question, stem, order: index + 1, student_answer: "",
  })));
  const items = store.snapshot.questions.map(({ qid }) => ({ qid, paperId: paper.id }));
  const pack = await store.createPracticePackage("模拟卷", items, store.dataFolder);
  const marks = items.map(({ qid }, index) => ({ qid, answer: index === 0 ? "am" : "is" }));
  return { ...vault, marks, pack };
}
test("主观题整卷只读且拒绝登记，历史错题在重练包中可见", async () => {
  const { store, pack, marks } = await practiceFixture();
  const state = structuredClone(store.snapshot);
  const first = pack.items[0];
  const q = state.questions.find(x => x.qid === first.qid);
  q.type = "subjective";
  first.fingerprint = questionFingerprint(q);
  assert.equal(practiceRows(state, pack)[0].readOnly, true);
  assert.throws(() => checkedAnswers(state, pack, [marks[0]]));
  assert.equal(checkedAnswers(state, pack, [marks[1]]).length, 1);
  state.attempts.push({ practice_id: pack.id, qid: first.qid, is_correct: false });
  assert.equal(practiceRows(state, pack)[0].readOnly, true);
  assert.equal(practiceRows(state, pack)[0].attempt.is_correct, false);
});
test("打开原卷核对登记身份，兼容手写和自定义模板，拒绝损坏卷头、错卷和重练双卷", async () => {
  const { files, paper, store } = await withOneMistake();
  const original = files.get(paper.path);
  assert.ok(matchesOriginal(paper, original));
  assert.ok(matchesOriginal(paper, `---\npaper_id: "${paper.id}"\n---\n# 自定义原卷`));
  assert.ok(matchesOriginal(paper, original.slice(original.indexOf("<!-- mistake-notebook-question"))));
  assert.equal(matchesOriginal(paper, original.replace(paper.import_key, "another")), false);
  assert.equal(matchesOriginal(paper, original.replace(paper.id, "another")), false);
  const handwritten = { ...paper, markdown_contract: "heading" };
  assert.ok(matchesOriginal(handwritten, "# 手写原卷"));
  assert.equal(matchesOriginal(handwritten, "\uFEFF---\r\nkind: student_paper\r\n"), false);
  const pack = await store.createPracticePackage("复习", [{ qid: store.snapshot.questions[0].qid, paperId: paper.id }], store.dataFolder);
  for (const path of [pack.studentPath, pack.answerPath]) {
    assert.equal(matchesOriginal(handwritten, files.get(path)), false);
  }
});

test("外部副本索引未就绪时判 unknown，就绪后判 conflict", async () => {
  const { store, pack, app, adapter } = await practiceFixture();
  const copyPath = "归档/副本.md";
  await adapter.write(copyPath, await adapter.read(pack.studentPath));
  const originalGetFileCache = app.metadataCache.getFileCache.bind(app.metadataCache);
  app.metadataCache.getFileCache = file =>
    file.path === copyPath ? null : originalGetFileCache(file);
  const [inspection] = await store.inspectPracticePackages();
  assert.equal(inspection.status, "unknown");
  app.metadataCache.getFileCache = originalGetFileCache;
  const [ready] = await store.inspectPracticePackages();
  assert.equal(ready.status, "conflict");
});

test("P01 开头的卷名和标题形题干不干扰失效题后的补录", async () => {
  const { store, files, open } = await memoryVault();
  const { paper } = await store.importPaper("P01 英语", ["### P99 Who am ___?", "I ___ here."].map((stem, index) =>
    ({ ...question, stem, order: index + 1, student_answer: "" })));
  const items = store.snapshot.questions.map(({ qid }) => ({ qid, paperId: paper.id }));
  const pack = await store.createPracticePackage("P01 英语", items, store.dataFolder);
  const student = files.get(pack.studentPath).replaceAll("______", "am");
  files.set(pack.studentPath, student);
  const answers = state => [...readPracticeAnswers(student, practiceRows(state, pack)).values()];
  assert.deepEqual(answers(store.snapshot), ["am", "am"]);
  const questions = structuredClone(store.snapshot.questions);
  questions[0].answer = "is";
  files.set(store.path("questions.json"), JSON.stringify(questions));
  const reopened = await open();
  assert.deepEqual(answers(reopened.snapshot), ["", "am"]);
  await submitPractice(reopened, pack, [{ qid: items[1].qid, answer: "am" }], "data");
  assert.deepEqual(reopened.snapshot.attempts.map(row => row.qid), [items[1].qid]);
});

test("旧手动标记的重练卷成绩重开后保留，整批拒绝同卷重复提交", async () => {
  const { store, marks, pack, files, open } = await practiceFixture();
  await submitPractice(store, pack, marks.slice(0, 1), "data");
  const path = store.path("attempts.jsonl");
  const legacy = { ...store.snapshot.attempts[0], judge_mode: "manual_mark", student_answer: "[独立勾对]" };
  const line = JSON.stringify(legacy) + "\n";
  files.set(path, line);
  const reopened = await open();
  assert.equal(practiceRows(reopened.snapshot, pack)[0].attempt.judge_mode, "manual_mark");
  await assert.rejects(submitPractice(reopened, pack, marks, "data"), /已提交/);
  assert.equal(files.get(path), line);
});

test("历史单选标答无法映射时拒绝批量判分", async () => {
  const { store, files, open } = await memoryVault();
  const { a, items } = await goldenPractice(store);
  const questions = structuredClone(store.snapshot.questions);
  questions.find(item => item.qid === items[0].qid).answer = "Z";
  files.set(store.path("questions.json"), JSON.stringify(questions));
  const reopened = await open();
  const pack = await reopened.createPracticePackage(a.title, items, "data");
  await assert.rejects(submitPractice(reopened, pack, [
    { qid: items[0].qid, answer: "B" }, { qid: items[1].qid, answer: "at" },
  ], "data"), /标答/);
  assert.equal(reopened.snapshot.attempts.length, 0);
});

test("两个窗口同时提交同卷同题只写入一条作答", async () => {
  const { store, pack, marks, open } = await practiceFixture();
  const other = await open();
  const submit = current => submitPractice(current, pack, marks.slice(0, 1), current.dataFolder);
  const results = await Promise.allSettled([submit(store), submit(other)]);
  assert.deepEqual(results.map(result => result.status).sort(), ["fulfilled", "rejected"]);
  assert.match(results.find(result => result.status === "rejected").reason.message, /已提交/);
  assert.equal((await open()).snapshot.attempts.length, 1);
});

test("重练提交核验期间外部已追加同题作答，保留原记录并拒绝重复入账", async () => {
  const { store, pack, marks, open, adapter, files } = await practiceFixture();
  const path = store.path("attempts.jsonl");
  const write = adapter.write;
  adapter.write = async (name, text) => {
    await write(name, text);
    if (name === store.path("pending-save.json.tmp")) {
      const row = JSON.parse(JSON.parse(text).appends[0].text);
      await adapter.append(path, JSON.stringify({ ...row, attempt_id: "external" }) + "\n");
    }
  };
  await assert.rejects(submitPractice(store, pack, marks.slice(0, 1), "data"), /变化/);
  assert.equal(files.has(store.path("pending-save.json")), false);
  assert.deepEqual((await open()).snapshot.attempts.map(row => row.attempt_id), ["external"]);
});

test("重练双文件改名后直接导出并导回本库，旧路径不重建", async () => {
  const { store, pack, adapter } = await practiceFixture();
  for (const role of ["studentPath", "answerPath"]) {
    await adapter.rename(pack[role], "papers/重练包/改名-" + role + ".md");
  }
  const raw = JSON.stringify(await store.createBackup());
  assert.equal((await store.previewBackupImport(raw)).valid, true);
  const result = await store.importBackup(raw);
  assert.equal(result.added, 0);
  assert.equal(result.assetsCreated, 0);
  assert.equal(await adapter.exists(pack.studentPath), false);
  assert.equal(await adapter.exists(pack.answerPath), false);
});

test("清理原卷后重练卷双文件和作答历史仍能幂等导回", async () => {
  const { store, pack, marks, adapter, files } = await practiceFixture();
  const paper = store.snapshot.papers[0];
  await store.judge(marks[0].qid, paper.id, false, "are", "auto");
  await submitPractice(store, pack, marks, "data");
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id);
  const raw = JSON.stringify(await store.createBackup());
  const target = await memoryVault();
  assert.equal((await target.store.previewBackupImport(raw)).valid, true);
  await target.store.importBackup(raw);
  const again = await target.store.importBackup(raw);
  assert.equal(again.added, 0);
  assert.equal(again.assetsCreated, 0);
  assert.equal(target.store.snapshot.papers.length, 0);
  assert.equal(target.store.snapshot.questions.length, 0);
  assert.deepEqual(target.store.snapshot.attempts, store.snapshot.attempts);
  assert.equal(target.store.snapshot.attempts.length, 4);
  assert.deepEqual(target.store.snapshot.daily_log, store.snapshot.daily_log);
  for (const path of [pack.studentPath, pack.answerPath]) {
    assert.equal(target.files.get(path), files.get(path));
  }
});

test("其他重练卷卷头损坏时也保护已登记路径", async () => {
  const { store, pack, marks, files } = await practiceFixture();
  const blocked = await store.createPracticePackage("另卷", pack.items, "data");
  const old = store.snapshot.papers[0].nb_path;
  files.delete(blocked.studentPath);
  await store.renamePaperPath(old, blocked.studentPath);
  files.set(blocked.studentPath, "---\npractice_id: [\n---\n我的答案");
  await assert.rejects(submitPractice(store, pack, marks, "data"), /随卷/);
  assert.equal(files.get(blocked.studentPath), "---\npractice_id: [\n---\n我的答案");
  assert.equal(store.snapshot.attempts.length, 0);
});

test("离线移位且文首损坏的重练卷也不能被随卷同步覆盖", async () => {
  const { store, adapter, files, pack, marks, open } = await practiceFixture();
  const other = await store.createPracticePackage("另卷", pack.items, "data");
  const old = store.snapshot.papers[0].nb_path;
  const path = "papers/重练包/旧随卷.md";
  await adapter.rename(old, path);
  await store.renamePaperPath(old, path);
  await adapter.remove(path);
  await adapter.rename(other.studentPath, path);
  const damaged = files.get(path).slice(1).replace("______", "is");
  files.set(path, damaged);
  const active = await open();
  await assert.rejects(submitPractice(active, pack, marks, "data"), /随卷/);
  assert.equal(files.get(path), damaged);
  assert.equal(active.snapshot.attempts.length, 0);
});

test("随卷错题本旧路径被重练卷占用时拒绝提交", async () => {
  for (const role of ["studentPath", "answerPath"]) {
    const { store, adapter, files, pack, marks, open } = await practiceFixture();
    const old = store.snapshot.papers[0].nb_path;
    const path = "papers/重练包/搬动.md";
    await adapter.rename(old, path);
    await store.renamePaperPath(old, path);
    await adapter.remove(path);
    await adapter.rename(pack[role], path);
    const before = files.get(path);
    const other = await open();
    const [current] = await other.listPracticePackages();
    await assert.rejects(submitPractice(other, current, marks, "data"), /随卷/);
    assert.equal(files.get(path), before);
    assert.equal(other.snapshot.attempts.length, 0);
  }
});

test("备份导入刚写入的重练卷正文被外部修改：保留用户改动，其余新文件回滚", async () => {
  const source = await practiceFixture();
  const raw = JSON.stringify(await source.store.createBackup());
  const target = await memoryVault();
  const write = target.adapter.write;
  target.adapter.write = async (path, text) => {
    await write(path, text);
    if (path === source.pack.studentPath) target.files.set(source.pack.studentPath, "用户改动");
  };
  await assert.rejects(target.store.importBackup(raw), /核验失败/);
  assert.equal(target.files.get(source.pack.studentPath), "用户改动");
  assert.equal(target.files.get(source.pack.answerPath), undefined);
  assert.deepEqual(target.store.snapshot.papers, []);
});

test("备份导入空库新建文件全部未索引时应可成功", async () => {
  const source = await practiceFixture();
  const raw = JSON.stringify(await source.store.createBackup());
  const target = await memoryVault();
  const originalGetFileCache = target.app.metadataCache.getFileCache;
  target.app.metadataCache.getFileCache = () => null;
  await target.store.importBackup(raw);
  target.app.metadataCache.getFileCache = originalGetFileCache;
  assert.equal(target.store.snapshot.papers.length, 1);
  assert.equal(await target.adapter.read(source.pack.studentPath), source.files.get(source.pack.studentPath));
});

test("导入过程中额外出现目录外未索引副本时拒绝导入，回滚本批并保留副本", async () => {
  const source = await practiceFixture();
  const raw = JSON.stringify(await source.store.createBackup());
  const target = await memoryVault();
  const copyPath = "归档/副本.md";
  const copy = source.files.get(source.pack.studentPath);
  const write = target.adapter.write;
  target.adapter.write = async (path, text) => {
    await write(path, text);
    if (path === source.pack.answerPath) target.files.set(copyPath, copy);
  };
  const originalGetFileCache = target.app.metadataCache.getFileCache;
  target.app.metadataCache.getFileCache = file =>
    file.path === copyPath ? null : originalGetFileCache.call(target.app.metadataCache, file);
  await assert.rejects(() => target.store.importBackup(raw));
  assert.equal(target.files.get(copyPath), copy);
  assert.equal(target.files.get(source.pack.studentPath), undefined);
  assert.deepEqual(target.store.snapshot.papers, []);
});

test("重连随卷笔记时不得覆盖旧位置的普通文本笔记", async () => {
  const { adapter, open, paper, judge } = await withOneMistake();
  await adapter.rename(paper.nb_path, "new/随卷.md");
  await adapter.rename(paper.path, "new/原卷.md");
  await adapter.write(paper.nb_path, "普通文本笔记");
  const reopened = await open();
  assert.equal(reopened.snapshot.papers[0].path, "new/原卷.md");
  assert.equal(reopened.snapshot.papers[0].nb_path, "new/随卷.md");
  await judge(reopened);
  assert.equal(await adapter.exists("new/随卷.md"), true);
  assert.equal(await adapter.read(paper.nb_path), "普通文本笔记");
  assert.equal(reopened.snapshot.attempts.length, 2);
});

test("自定义随卷模板保留正文和已有属性，连续同步和重开均可识别", async () => {
  for (const header of ["", '---\r\nsubject: English\r\npaper_id: "{{paper_id}}"\r\n---\r\n']) {
    const { adapter, store, settings, open } = await memoryVault();
    settings.templateFolder = "templates";
    const template = header + "# 我的笔记\n{{active_entries}}";
    const path = "templates/随卷错题本模板.md";
    await adapter.write(path, template);
    const { paper } = await store.importPaper("卷一", [question]);
    await store.judge(store.snapshot.questions[0].qid, paper.id, false, "are", "auto");
    const content = await adapter.read(paper.nb_path);
    assert.equal((await open()).snapshot.attempts.length, 2);
    const properties = content.split("\n---", 1)[0];
    assert.equal((properties.match(/^paper_id:/gm) ?? []).length, 1);
    assert.ok(content.includes(paper.id) && content.includes("# 我的笔记"));
    if (header) assert.ok(content.includes("subject: English"));
    assert.equal(await adapter.read(path), template);
  }
});

test("无归属的旧随卷笔记只提示核对，保留原文且不阻断下次打开", async () => {
  const { adapter, store, paper, judge, notices, open } = await withOneMistake();
  await adapter.write(paper.nb_path, "旧模板正文");
  await judge(store);
  assert.equal((await open()).snapshot.attempts.length, 2);
  assert.equal(await adapter.read(paper.nb_path), "旧模板正文");
  assert.ok(notices.some(text => text.includes("拒绝覆盖")));
  assert.equal(await adapter.exists(store.path("pending-save.json")), false);
});

test("自定义模板缺少身份字段时也不能覆盖旧位置的普通笔记", async () => {
  const { adapter, store, paper, settings } = await withOneMistake();
  settings.templateFolder = "templates";
  await adapter.write("templates/随卷错题本模板.md", "# 自定义错题本");
  await adapter.write(paper.nb_path, "普通笔记");
  await assert.rejects(store.syncNotebook(paper.id), /拒绝覆盖/);
  assert.equal(await adapter.read(paper.nb_path), "普通笔记");
});

test("重练卷正文不能伪装成随卷笔记导回空库", async () => {
  const { store } = await practiceFixture();
  const backup = await store.createBackup();
  backup.assets.find(asset => asset.role === "notebook").content =
    backup.assets.find(asset => asset.role === "practice_student").content;
  const target = await memoryVault();
  await assert.rejects(target.store.importBackup(JSON.stringify(backup)), /角色冲突/);
  assert.equal(target.store.snapshot.papers.length, 0);
});

test("createBackup 拒绝将 studentPath 移动到 nb_path 的跨角色操作", async () => {
  const { store, adapter, pack } = await practiceFixture();
  const nbPath = store.snapshot.papers[0].nb_path;
  await adapter.remove(nbPath);
  await adapter.rename(pack.studentPath, nbPath);
  await assert.rejects(store.createBackup(), /角色冲突/);
});

test("学生卷移到随卷笔记旧路径且另一半缺失时 createBackup 拒绝", async () => {
  const { store, adapter, pack } = await practiceFixture();
  const nbPath = store.snapshot.papers[0].nb_path;
  await adapter.remove(nbPath);
  await adapter.remove(pack.answerPath);
  await adapter.rename(pack.studentPath, nbPath);
  await assert.rejects(store.createBackup(), /角色冲突/);
});

test("解析卷不能按相同标题跳到占用手写原卷旧地址的普通笔记", async () => {
  const { adapter, app, paper } = await withOneMistake();
  const original = { ...paper, markdown_contract: "heading" };
  const text = "# 卷一\n## Q1 Test\n其他内容";
  await adapter.write(paper.path, text);
  await assert.rejects(resolveOriginal(app, original), /身份/);
  await adapter.write(paper.path, '---\nsource_hash: "' + paper.import_key + '"\n---\n' + text);
  assert.equal((await resolveOriginal(app, original)).file.path, paper.path);
});

test("普通 Markdown 导入的 heading 原卷在登记路径按内容指纹放行，改内容或移走仍拦截", async () => {
  const { adapter, app, store } = await memoryVault();
  const sourcePath = "papers/甲.md";
  const markdown = [
    "# 甲",
    "",
    "## Q1 动词填空",
    "She ___ to school every day.",
    "- A. go",
    "- B. goes",
    "> **答案：** B",
    "> **解析：** 第三人称单数。",
    "#英语/语法/一般现在时",
  ].join("\n");
  await adapter.write(sourcePath, markdown);
  const { paper } = await store.importPaper("甲", [{
    order: 1,
    stem: "She ___ to school every day.",
    options: ["A. go", "B. goes"],
    type: "single_choice",
    answer: "B",
    student_answer: "",
    explain: "第三人称单数。",
    tags: ["英语/语法/一般现在时"],
  }], sourcePath);
  assert.equal(paper.markdown_contract, "heading");
  assert.equal((await resolveOriginal(app, paper)).file.path, sourcePath);

  // 同路径改为不同题干或普通笔记时拒绝
  await adapter.write(sourcePath, markdown.replace("She ___ to school every day.", "He ___ home."));
  await assert.rejects(resolveOriginal(app, paper), /身份/);
  await adapter.write(sourcePath, "# 甲\n## Q1 动词填空\n普通笔记");
  await assert.rejects(resolveOriginal(app, paper), /身份/);

  // 移到非登记路径且无 frontmatter 身份字段时不盲认
  await adapter.remove(sourcePath);
  await adapter.write("papers/归档/甲.md", markdown);
  await assert.rejects(resolveOriginal(app, paper), /身份/);
});

test("原卷离线移动到新目录后重连，副本重复时 resolveOriginal 拒绝", async () => {
  const { adapter, open, paper, app } = await withOneMistake();
  await adapter.rename(paper.path, "新目录/原卷.md");
  await adapter.write(paper.path, "# 普通笔记\n");
  const reopened = await open();
  assert.equal(reopened.snapshot.papers[0].path, "新目录/原卷.md");
  assert.equal(reopened.snapshot.papers[0].id, paper.id);
  assert.equal((await resolveOriginal(app, paper)).file.path, "新目录/原卷.md");
  await adapter.write("备份目录/原卷.md", await adapter.read("新目录/原卷.md"));
  await assert.rejects(resolveOriginal(app, paper), /多个/);
});

test("自定义模板共用卷号与指纹时，按原题结构区分缺失来源字段的随卷笔记", async () => {
  const { adapter, app, store, settings } = await memoryVault();
  settings.templateFolder = "templates";
  const identity = '---\npaper_id: "{{paper_id}}"\nsource_hash: "{{source_hash}}"\nmistake_notebook_source: true\n---\n';
  await adapter.write("templates/原卷模板.md", identity + "# 自定义原卷\n{{questions}}");
  await adapter.write("templates/随卷错题本模板.md", "# 我的笔记\n{{active_entries}}");
  const { paper } = await store.importPaper("卷一", [question]);
  assert.equal((await resolveOriginal(app, paper)).file.path, paper.path);
  await adapter.rename(paper.path, "归档/自定义原卷.md");
  assert.equal((await resolveOriginal(app, paper)).file.path, "归档/自定义原卷.md");
  await adapter.remove("归档/自定义原卷.md");
  const note = await adapter.read(paper.nb_path);
  await adapter.write(paper.path, note.replace(/^source_paper:.*$/m, ""));
  await assert.rejects(resolveOriginal(app, paper), /身份/);
});

test("随卷错题本缺少来源字段时，原位、移走或占用原卷路径均不可打开为原卷", async () => {
  const { adapter, app, paper } = await withOneMistake();
  await adapter.remove(paper.path);
  const note = await adapter.read(paper.nb_path);
  await adapter.write(paper.nb_path, note.replace(/^source_paper:.*$/m, ""));
  await assert.rejects(resolveOriginal(app, paper), /身份/);
  await adapter.rename(paper.nb_path, "归档/错题本.md");
  await assert.rejects(resolveOriginal(app, paper), /身份/);
  await adapter.rename("归档/错题本.md", paper.path);
  await assert.rejects(resolveOriginal(app, paper), /身份/);
});

test("打开原卷时拒绝核验途中被原地修改或同路径替换的文件", async () => {
  for (const replace of [false, true]) {
    const { adapter, paper, app } = await withOneMistake();
    const read = app.vault.read;
    let changed = false;
    app.vault.read = async file => {
      const content = await read(file);
      if (!changed && file.path === paper.path) {
        changed = true;
        if (replace) await adapter.remove(file.path);
        await adapter.write(file.path, replace ? content : "普通笔记");
      }
      return content;
    };
    await assert.rejects(resolveOriginal(app, paper), /原卷已变化/);
  }
});

test("原卷移走后同身份多副本且其中一份索引未就绪时重载保留原登记", async () => {
  const { adapter, open, paper, app } = await withOneMistake();
  await adapter.rename(paper.path, "新目录/原卷.md");
  const content = await adapter.read("新目录/原卷.md");
  await adapter.write("备份目录/原卷.md", content);
  const originalGetFileCache = app.metadataCache.getFileCache.bind(app.metadataCache);
  app.metadataCache.getFileCache = file =>
    file.path === "备份目录/原卷.md" ? null : originalGetFileCache(file);
  const reopened = await open();
  assert.equal(reopened.snapshot.papers[0].path, paper.path);
  assert.equal(reopened.snapshot.papers[0].id, paper.id);
  app.metadataCache.getFileCache = originalGetFileCache;
  const ready = await open();
  assert.equal(ready.snapshot.papers[0].path, paper.path);
  assert.equal(ready.snapshot.papers[0].id, paper.id);
});

test("重练双文件不能被当作原卷导入，母卷删除后占用原路径时恢复失败", async () => {
  const { pack, adapter, files, store } = await practiceFixture();
  const paper = store.snapshot.papers[0];
  const studentMarkdown = files.get(pack.studentPath);
  assert.equal(matchesOriginal(paper, studentMarkdown), false);
  assert.equal(matchesOriginal(paper, files.get(pack.answerPath)), false);
  for (const path of [pack.studentPath, pack.answerPath]) {
    await assert.rejects(store.importPaper("误导入", [question], path), /重练/);
  }
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id);
  await adapter.write(paper.path, studentMarkdown);
  const [entry] = await store.listDeletedPapers();
  assert.equal(entry.plan.valid, false);
  await assert.rejects(store.restoreDeletedPaper(entry), /原卷/);
});

test("重练卷双角色迁移至外部文件夹后重复副本冲突可清理并正常导回", async () => {
  const { store, pack, marks, adapter, files } = await practiceFixture();
  const prior = JSON.stringify(await store.createBackup());
  const studentPath = `知识点/重练卷-迁移.md`;
  const answerPath = `归档/解析卷-迁移.md`;
  for (const [role, newPath] of [["studentPath", studentPath], ["answerPath", answerPath]]) {
    const oldPath = pack[role];
    await adapter.rename(oldPath, newPath);
    await adapter.write(oldPath, "# 普通文档\n\n这里已经不再是重练卷文件。\n");
  }
  const listed = await store.listPracticePackages();
  assert.equal(listed.length, 1);
  assert.deepEqual(listed, [{ ...pack, studentPath, answerPath }]);
  await store.importBackup(prior);
  assert.match(files.get(pack.studentPath), /普通文档/);
  await assert.rejects(store.adoptTopicNote("重练卷-迁移", studentPath), /重练/);
  const duplicatePath = `副本.md`;
  await adapter.write(duplicatePath, files.get(studentPath));
  assert.equal((await store.inspectPracticePackages())[0].status, "conflict");
  await adapter.remove(duplicatePath);
  const before = store.snapshot.attempts.length;
  await submitPractice(store, listed[0], marks, "data");
  assert.equal(store.snapshot.attempts.length, before + 3);
  const raw = JSON.stringify(await store.createBackup());
  const target = await memoryVault();
  assert.equal((await target.store.previewBackupImport(raw)).valid, true);
  await target.store.importBackup(raw);
  const imported = await target.store.listPracticePackages();
  assert.deepEqual(imported, listed);
  assert.equal(target.store.snapshot.attempts.length, 3);
});

test("核验拒绝时清理准备文件失败：提交拒绝，恢复移除后重开无入账", async () => {
  const { store, pack, marks, adapter, files, events, open } = await practiceFixture();
  const write = adapter.write;
  adapter.write = async (path, text) => {
    await write(path, text);
    if (path.endsWith("pending-save.json.tmp")) {
      files.delete(pack.studentPath);
      for (const ref of events) if (ref.event === "delete") ref.handler({ path: pack.studentPath });
    }
  };
  const remove = adapter.remove;
  adapter.remove = async path => {
    if (path.includes("pending-save.json")) throw new Error("清理失败");
    return remove(path);
  };
  await assert.rejects(submitPractice(store, pack, marks, "data"), /变化/);
  adapter.remove = remove;
  assert.equal(files.has(store.path("pending-save.json")), false);
  assert.deepEqual((await open()).snapshot.attempts, []);
});

test("临时卷落盘后 questions.json 标答被目录扫描改动：本轮提交拒绝且流水为空", async () => {
  const { store, pack, marks, adapter, files, open } = await practiceFixture();
  const questionsPath = store.path("questions.json");
  const list = adapter.list;
  adapter.list = async path => {
    const result = await list(path);
    if (files.has(store.path("pending-save.json.tmp"))) {
      const doc = JSON.parse(files.get(questionsPath));
      for (const item of doc) {
        if (item.qid === marks[0].qid) item.answer = "C";
      }
      files.set(questionsPath, JSON.stringify(doc));
    }
    return result;
  };
  await assert.rejects(submitPractice(store, pack, marks, "data"), /变化|标答/);
  assert.equal(files.has(store.path("pending-save.json")), false);
  const reopened = await open();
  assert.deepEqual(reopened.snapshot.attempts, []);
});

test("备份导回在写第二个重练附件时失败：第一份未编辑则回滚，人为修改则保留", async () => {
  const { store, pack } = await practiceFixture();
  const raw = JSON.stringify(await store.createBackup());
  for (const edited of [false, true]) {
    const target = await memoryVault();
    const write = target.adapter.write;
    target.adapter.write = async (path, text) => {
      if (path === pack.answerPath) {
        if (edited) target.files.set(pack.studentPath, "人为修改");
        throw new Error("模拟写第二个重练附件失败");
      }
      await write(path, text);
    };
    await assert.rejects(target.store.importBackup(raw), /模拟写第二个/);
    assert.equal(target.files.get(pack.studentPath), edited ? "人为修改" : undefined);
    assert.deepEqual(target.store.snapshot.papers, []);
  }
});

test("预检成功后受管目录已有同ID学生卷副本，执行应拒且未写", async () => {
  const source = await practiceFixture();
  const raw = JSON.stringify(await source.store.createBackup("2.5.0"));
  const destination = await memoryVault();
  const plan = await destination.store.previewBackupImport(raw);
  assert.equal(plan.valid, true);
  const conflict = "papers/重练包/副本.md";
  await destination.adapter.mkdir("papers/重练包");
  const copy = source.files.get(source.pack.studentPath);
  await destination.adapter.write(conflict, copy);
  await assert.rejects(() => destination.store.importBackup(raw));
  assert.equal(await destination.adapter.read(conflict), copy);
  assert.deepEqual([...destination.files.keys()].filter(path => path.endsWith(".md")), [conflict]);
});

test("重练卷按包按题只记一次，未做保留，跨次补录可重读", async () => {
  const { store, open, marks, pack, files } = await practiceFixture();
  const path = store.path("practice_packages.json");
  files.set(path, "\uFEFF" + files.get(path).replaceAll("\n", "\r\n"));
  const submit = () => submitPractice(store, pack, marks.slice(0, 2), store.dataFolder);
  const results = await Promise.allSettled([submit(), submit()]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
  const reopened = await open();
  const [saved] = await reopened.listPracticePackages();
  assert.deepEqual(saved, pack);
  assert.deepEqual(reopened.snapshot.attempts.map(attempt => [attempt.practice_id, attempt.judge_mode, attempt.is_correct]),
    [[pack.id, "auto", true], [pack.id, "auto", false]]);
  assert.deepEqual(Object.values(reopened.snapshot.daily_log), [{ attempts: 2, correct: 1, wrong: 1 }]);
  assert.deepEqual(reopened.snapshot.cards.map(card => card.qid), [marks[1].qid]);
  await assert.rejects(submitPractice(reopened, saved, marks, "data"), /已提交/);
  await submitPractice(reopened, saved, marks.slice(2), "data");
  assert.equal((await open()).snapshot.attempts.length, 3);
  assert.equal(reopened.snapshot.rounds.length, 0);
});

test("重练卷拒绝伪造、越界、切库、重复和过期标答，整批零计分", async () => {
  const { store, pack, marks, files } = await practiceFixture();
  const submit = batch => submitPractice(store, pack, batch, store.dataFolder);
  await assert.rejects(submit([]), /至少/);
  for (const forged of [{ correct: true }, { judge_mode: "auto" }, { answer: "  " }, { answer: "______" }]) {
    await assert.rejects(submit([marks[0], { ...marks[1], ...forged }]), /无效/);
  }
  await assert.rejects(submit([marks[0], marks[0]]), /重复/);
  await assert.rejects(submit([{ ...marks[0], correct: "false" }]), /无效/);
  await assert.rejects(submit([...marks, { qid: "unknown", answer: "is" }]), /不属于/);
  await assert.rejects(submitPractice(store, { ...pack, items: [] }, marks, "data"), /清单/);
  await assert.rejects(submitPractice(store, pack, marks, "other"), /切换/);
  const questions = structuredClone(store.snapshot.questions);
  questions[1].answer = "changed";
  files.set(store.path("questions.json"), JSON.stringify(questions));
  await assert.rejects(submit(marks), /P02.*变更/);
  files.set(store.path("paper_links.json"), "[]");
  await assert.rejects(submit(marks), /失效/);
  assert.equal(files.get(store.path("attempts.jsonl")), "");
  assert.deepEqual(store.snapshot.cards, []);
});

test("重练批次追加失败可重试，卡片同步中断后恢复不重复追加", async () => {
  const { store, open, marks, pack, adapter } = await practiceFixture();
  const append = adapter.append;
  adapter.append = async () => { throw new Error("追加失败"); };
  await assert.rejects(submitPractice(store, pack, marks, "data"), /追加失败/);
  assert.equal(store.snapshot.attempts.length, 0);
  adapter.append = append;
  const write = adapter.write;
  adapter.write = async (path, text) => {
    if (path.endsWith("cards.json.tmp")) throw new Error("卡片写入失败");
    await write(path, text);
  };
  await submitPractice(store, pack, marks, "data");
  assert.ok(await adapter.exists(store.path("pending-save.json")));
  adapter.write = write;
  const recovered = await open();
  await assert.rejects(submitPractice(recovered, pack, marks, "data"), /已提交/);
  assert.equal(recovered.snapshot.attempts.length, 3);
  assert.deepEqual(recovered.snapshot.cards.map(card => card.schedule.lapses), [1, 1]);
});

test("原卷移动后旧路径暂时失联，重载保留卷、题和卡片", async () => {
  const { adapter, open, paper, store } = await withOneMistake();
  const before = structuredClone(store.snapshot);
  await adapter.rename(paper.path, "papers/改名.md");
  const { snapshot } = await open();
  assert.deepEqual(snapshot.papers.map(item => item.id), [paper.id]);
  assert.equal(snapshot.papers[0].path, "papers/改名.md");
  assert.deepEqual(snapshot.questions, before.questions);
  assert.deepEqual(snapshot.cards, before.cards);
  assert.deepEqual(snapshot.paper_links, before.paper_links);
  assert.deepEqual(snapshot.attempts, before.attempts);
});

for (const example of ["", "~~~yaml\npaper_id: example\nmistake_notebook_source: true\n~~~"]) {
  test(example ? "正文中的 YAML 示例不能授权改写手写卷" : "手写卷预览与磁盘原文逐字一致", async () => {
    const { adapter, store } = await memoryVault();
    const path = "papers/我的卷.md";
    const original = ["手写备注", example, "## Q1 Test", question.stem, "> **答案：** am"].join("\r\n");
    await adapter.write(path, original);
    const { paper } = await store.importPaper("我的卷", [question], path);
    assert.equal(await adapter.read(path), original);
    assert.deepEqual(await store.previewMarkdown(paper.id, "paper"), { path, body: original });
  });
}

test("追加失败后重新打开并重试，卡片和每日记录各只增加一次", async () => {
  const { adapter, open, store, judge } = await withOneMistake();
  const append = adapter.append;
  adapter.append = async () => { throw new Error("模拟追加失败"); };
  await assert.rejects(judge(store), /模拟追加失败/);
  adapter.append = append;
  const reopened = await open();
  await judge(reopened);
  const { snapshot } = await open();
  assert.equal(snapshot.attempts.length, 2);
  assert.equal(snapshot.cards[0].schedule.lapses, 2);
  assert.equal(Object.values(snapshot.daily_log).reduce((sum, day) => sum + day.wrong, 0), 2);
});

test("判分过程中请求刷新，完成后内存与磁盘保持一致", async () => {
  const { adapter, open, store, judge } = await withOneMistake();
  const write = adapter.write;
  let refresh;
  adapter.write = async (path, text) => {
    if (!refresh) refresh = store.load();
    await write(path, text);
    await new Promise(resolve => setImmediate(resolve));
  };
  await judge(store);
  await refresh;
  assert.ok(refresh, "已在写入中触发刷新");
  const reopened = await open();
  assert.equal(reopened.snapshot.attempts.length, 2);
  assert.deepEqual(store.snapshot, reopened.snapshot);
});

for (const [label, ending] of [["CR", "\r"], ["CRLF", "\r\n"], ["LF", "\n"], ["末行缺换行", ""]]) {
  test(`流水兼容 BOM 和 ${label}，追加后保留历史字节`, async () => {
    const { adapter, open, store, judge } = await withOneMistake();
    const path = store.path("attempts.jsonl");
    const line = (await adapter.read(path)).trimEnd();
    const original = "\uFEFF" + line + ending;
    await adapter.write(path, original);
    const reopened = await open();
    await judge(reopened);
    const saved = await adapter.read(path);
    assert.ok(saved.startsWith(original));
    assert.equal((await open()).snapshot.attempts.length, 2);
  });
}


test("改名和整目录移动后按新地址写随卷笔记，确认删除时保留跨卷共用题", async () => {
  const { adapter, open, store, paper, judge } = await withOneMistake();
  const moved = "papers/重命名.md";
  await adapter.rename(paper.nb_path, moved);
  await store.renamePaperPath(paper.nb_path, moved);
  await adapter.rename(moved, "new/重命名.md");
  await adapter.rename(paper.path, "new/卷一.md");
  await store.renamePaperPath("papers", "new");
  const reopened = await open();
  await judge(reopened);
  assert.equal(reopened.snapshot.papers[0].path, "new/卷一.md");
  assert.equal(reopened.snapshot.papers[0].nb_path, "new/重命名.md");
  assert.equal(await adapter.exists(moved), false);
  assert.equal(await adapter.exists(paper.nb_path), false);
  assert.match(await adapter.read("new/重命名.md"), /new\/卷一/);
  await reopened.importPaper("卷二", [question]);
  await reopened.removeDeletedPaper("new/卷一.md", paper.id);
  assert.equal(reopened.snapshot.papers.length, 2);
  await adapter.remove("new/卷一.md");
  await reopened.removeDeletedPaper("new/卷一.md", "已过期的确认");
  assert.equal(reopened.snapshot.papers.length, 2);
  await reopened.removeDeletedPaper("new/卷一.md", paper.id);
  const { snapshot } = await open();
  assert.equal(snapshot.papers.length, 1);
  assert.equal(snapshot.cards.length, 1);
  assert.equal(snapshot.attempts.length, 3);
});

test("删除原卷保留带标签快照的作答，孤儿清理保留流水与每日统计", async () => {
  const { adapter, open, store, paper, judge } = await withOneMistake();
  await judge(store);
  assert.deepEqual(store.snapshot.attempts.map((attempt) => attempt.tags), [["语法"], ["语法"]]);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id);
  const afterDelete = (await open()).snapshot;
  assert.equal(afterDelete.papers.length, 0);
  assert.equal(afterDelete.questions.length, 0);
  assert.equal(afterDelete.attempts.length, 2, "作答流水不随卷子清理");
  assert.deepEqual(
    Object.values(afterDelete.daily_log).reduce((sum, day) => ({
      attempts: sum.attempts + day.attempts, correct: sum.correct + day.correct, wrong: sum.wrong + day.wrong,
    }), { attempts: 0, correct: 0, wrong: 0 }),
    { attempts: 2, correct: 0, wrong: 2 },
  );
  assert.equal(store.snapshot.attempts.length, 2);
  assert.equal(await adapter.read(store.path("attempts.jsonl")).then((text) => text.trim().split("\n").length), 2);
});

test("共享题删卷，标签语法保留且原文件字节不变", async () => {
  const { adapter, files, open, store, paper } = await withOneMistake();
  const { paper: b } = await store.importPaper("卷二", [question]);
  const path = store.path("attempts.jsonl");
  const before = await adapter.read(path);
  const rows = before.split("\n").filter(Boolean).map((line) => {
    const row = JSON.parse(line);
    delete row.tags;
    return row;
  });
  const legacy = "\uFEFF" + rows.map((row) => JSON.stringify(row)).join("\r\n") + "\r\n";
  files.set(path, legacy);
  const bodyA = await adapter.read(paper.path);
  const bodyB = await adapter.read(b.path);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  await adapter.remove(b.path);
  await store.removeDeletedPaper(b.path, b.id, "2.11.0");
  files.set(paper.path, bodyA);
  files.set(b.path, bodyB);
  const re = await open();
  assert.equal(re.snapshot.attempts.length, 2);
  assert.deepEqual(re.snapshot.attempts.map((a) => a.tags), [["语法"], ["语法"]]);
  assert.equal(await adapter.read(path), legacy);
  const listed = await re.listDeletedPapers();
  const A = listed.find((r) => r.paper.id === paper.id);
  const B = listed.find((r) => r.paper.id === b.id);
  assert.equal(A.plan.valid, false);
  assert.equal(B.plan.valid, true);
  await assert.rejects(re.restoreDeletedPaper(A));
  await assert.rejects(re.restoreDeletedPaper(B, "wrong-folder"));
  await re.restoreDeletedPaper(B);
  await re.restoreDeletedPaper(A);
  assert.equal(re.snapshot.questions.length, 1);
  assert.equal(re.snapshot.paper_links.length, 2);
  assert.equal(await adapter.read(path), legacy);
});

test("删除登记记录快照，原卷恢复后按条回填且冲突不覆盖", async () => {
  const { adapter, files, open, store, paper, judge } = await withOneMistake();
  const source = files.get(paper.path);
  await judge(store);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.7.1");

  const afterDelete = (await open()).snapshot;
  const records = JSON.parse(await adapter.read(store.path("deletion_registry.json"))).records;
  assert.equal(afterDelete.papers.length, 0);
  assert.equal(afterDelete.questions.length, 0);
  assert.equal(afterDelete.cards.length, 0);
  assert.equal(afterDelete.attempts.length, 2);
  assert.equal(records.length, 1);
  assert.equal(records[0].paper.id, paper.id);
  assert.equal(records[0].source_version, "2.7.1");

  const listed = await store.listDeletedPapers();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].plan.valid, false);
  await assert.rejects(store.restoreDeletedPaper(listed[0]), /原卷/);
  await adapter.write(paper.path, "无关文本，不再是有效试卷。\n");
  const unrelated = await store.listDeletedPapers();
  assert.equal(unrelated[0].plan.valid, false);
  await assert.rejects(store.restoreDeletedPaper(unrelated[0]), /原卷/);
  await adapter.write(paper.path, source);

  const ready = await store.listDeletedPapers();
  assert.equal(ready[0].plan.valid, true);
  const result = await store.restoreDeletedPaper(ready[0]);
  assert.deepEqual([result.paper, result.questions, result.paper_links, result.cards], [1, 1, 1, 1]);
  const restored = await open();
  assert.equal(restored.snapshot.papers.length, 1);
  assert.equal(restored.snapshot.questions.length, 1);
  assert.equal(restored.snapshot.cards.length, 1);
  assert.equal(restored.snapshot.attempts.length, 2);
  assert.equal(restored.snapshot.attempts[0].attempt_id, afterDelete.attempts[0].attempt_id);
  assert.deepEqual(JSON.parse(await adapter.read(store.path("deletion_registry.json"))).records, []);
  assert.equal(files.get(paper.path), source);
  await assert.rejects(store.restoreDeletedPaper(ready[0]), /登记已变化/);

  await adapter.write(store.path("deletion_registry.json"), "{broken");
  const { paper: second } = await restored.importPaper("另一卷", [question]);
  await adapter.remove(second.path);
  await assert.rejects(restored.removeDeletedPaper(second.path, second.id), /删除恢复登记无法更新/);
  assert.equal(restored.snapshot.papers.length, 2);
  assert.equal(await adapter.exists(second.path), false);
});

test("手写原卷改过题干后须确认才恢复，重练卷和过期预览仍阻断", async () => {
  const { store, adapter } = await memoryVault();
  const path = "papers/手写卷.md";
  await adapter.write(path, "## Q1 Test\nI ___ here.\n> **答案：** am\n");
  const { paper } = await store.importPaper("手写卷", [{ ...question, student_answer: "" }], path);
  const edited = "## Q1 Test\nI ___ here now.\n> **答案：** am\n";
  await adapter.write(path, edited);
  await adapter.remove(path);
  await store.removeDeletedPaper(path, paper.id);
  const listed = async () => (await store.listDeletedPapers())[0];
  const confirm = entry => store.restoreDeletedPaper(entry, store.dataFolder,
    { version: entry.plan.version, useDeletedProgress: false });

  await adapter.write(path, '---\nkind: "student_paper"\n---\n' + edited);
  await assert.rejects(confirm(await listed()), /原卷还没有恢复/);

  await adapter.write(path, edited);
  const preview = await listed();
  assert.deepEqual(preview.plan.sourceMatch, { matched: 0, total: 1 });
  await assert.rejects(store.restoreDeletedPaper(preview), /请核对后恢复/);
  await adapter.write(path, edited + "补一行备注\n");
  await assert.rejects(confirm(preview), /恢复内容已变化/);
  await confirm(await listed());
  assert.equal(store.snapshot.papers[0].id, paper.id);
  assert.deepEqual(await store.listDeletedPapers(), []);
});

test("删卷后重新导入同一道题，恢复时可换回删除前的复习进度且不丢任何一版", async () => {
  const { store, adapter } = await memoryVault();
  const source = "## Q1 Test\nI ___ here.\n> **答案：** am\n";
  await adapter.write("papers/a.md", source);
  const { paper } = await store.importPaper("卷A", [{ ...question, student_answer: "is" }], "papers/a.md");
  const oldCard = structuredClone(store.snapshot.cards[0]);
  await adapter.remove("papers/a.md");
  await store.removeDeletedPaper("papers/a.md", paper.id);
  assert.deepEqual((await store.pendingDeletions()).map(record => record.paper.title), ["卷A"]);
  await adapter.write("papers/b.md", source);
  await store.importPaper("卷B", [{ ...question, student_answer: "are" }], "papers/b.md");
  const newCard = structuredClone(store.snapshot.cards[0]);
  await adapter.write("papers/a.md", source);

  const [entry] = await store.listDeletedPapers();
  assert.deepEqual(entry.plan.cards.conflicts, [oldCard.qid]);
  await assert.rejects(store.restoreDeletedPaper(entry), /查看差异/);
  assert.deepEqual(store.snapshot.cards, [newCard]);

  const result = await store.restoreDeletedPaper(entry, store.dataFolder,
    { version: entry.plan.version, useDeletedProgress: true });
  assert.equal(result.replacedCards, 1);
  assert.deepEqual(store.snapshot.cards, [oldCard]);
  const [restored] = await store.listDeletedPapers();
  assert.ok(restored.restored_at);
  assert.deepEqual(await store.pendingDeletions(), []);
  assert.deepEqual(restored.cards, [newCard]);
  await assert.rejects(store.restoreDeletedPaper(restored), /登记已变化/);

  await adapter.remove("papers/a.md");
  await store.removeDeletedPaper("papers/a.md", paper.id);
  const records = JSON.parse(await adapter.read(store.path("deletion_registry.json"))).records;
  assert.equal(records.length, 2, "再次删除同一卷子不能丢掉保留的旧版本");
});

test("旧作答流水加载时按题目回填标签快照，并修正与流水不一致的每日统计", async () => {
  const { adapter, open, store } = await withOneMistake();
  const path = store.path("attempts.jsonl");
  const rows = (await adapter.read(path)).trim().split("\n").map((line) => {
    const row = JSON.parse(line);
    delete row.tags;
    return JSON.stringify(row);
  });
  await adapter.write(path, rows.join("\n") + "\n");
  await adapter.write(store.path("daily_log.json"), "{}\n");
  const reopened = await open();
  assert.deepEqual(reopened.snapshot.attempts[0].tags, ["语法"]);
  assert.equal(await adapter.read(path), rows.join("\n") + "\n");
  assert.equal(Object.values(reopened.snapshot.daily_log).reduce((sum, day) => sum + day.attempts, 0), 1);
  const dailySaved = JSON.parse(await adapter.read(store.path("daily_log.json")));
  assert.equal(Object.values(dailySaved).reduce((sum, day) => sum + day.attempts, 0), 1);
});

test("仅补全自己的草稿，导入前检查原文版本", async () => {
  const { adapter, store } = await memoryVault();
  const { path } = await store.createPaperDraft("手填");
  const raw = await adapter.read(path);
  const edited = "\uFEFF" + raw.replaceAll("\n", "\r\n") + "\r\n## Q1 Test\r\nI ___ here.\r\n> **答案：** am";
  await adapter.write(path, edited);
  await assert.rejects(store.importPaper("手填", [question], path, raw), /已修改/);
  assert.equal(store.snapshot.papers.length, 0);
  const { paper } = await store.importPaper("手填", [question], path, edited);
  assert.equal(paper.markdown_contract, "structured");
  assert.ok((await adapter.read(path)).includes(paper.import_key));
});

for (const failure of ["部分追加", "追加后报错", "卡片写入", "笔记同步", "清理恢复记录"]) {
  test(failure + "中断后恢复，流水只入账一次", async () => {
    const { store, judge, adapter, open, paper, notices } = await withOneMistake();
    const { append, write, remove } = adapter;
    if (failure.includes("追加")) {
      adapter.append = async (path, text) => {
        adapter.append = append;
        await append(path, failure === "部分追加" ? text.slice(0, 12) : text);
        throw new Error(failure);
      };
    } else if (failure === "清理恢复记录") {
      adapter.remove = async () => { throw new Error(failure); };
    } else {
      adapter.write = async (path, text) => {
        if (path === (failure === "卡片写入" ? "data/cards.json.tmp" : paper.nb_path)) throw new Error(failure);
        await write(path, text);
      };
    }
    const result = await judge(store);
    if (!failure.includes("追加")) assert.equal(notices.length, 1);
    Object.assign(adapter, { append, write, remove });
    const { snapshot } = await open();
    assert.equal(snapshot.attempts.length, 2);
    assert.equal(snapshot.attempts[1].attempt_id, result.attempt_id);
    assert.equal(snapshot.cards[0].schedule.lapses, 2);
    assert.equal(await adapter.exists("data/pending-save.json"), false);
    assert.deepEqual((await open()).snapshot, snapshot);
  });
}


test("逐次错因、同题复用和并发标注仅修改题目与标注表，旧库启动补齐稳定 ID 表", async () => {
  const { store, adapter, open, judge, paper } = await withOneMistake();
  assert.equal(await adapter.exists("data/knowledge.json"), true);
  const original = await adapter.read(paper.path);
  const first = store.snapshot.attempts[0];
  const second = await judge(store);
  const raw = await adapter.read("data/attempts.jsonl");
  const edit = { kind: "edit", qid: first.qid, previous: ["语法"], tags: ["语法/时态"], attemptId: first.attempt_id, causes: ["不会"] };
  await Promise.all([store.updateKnowledge(edit), store.updateKnowledge({ kind: "create", path: "空目录" })]);
  await assert.rejects(store.updateKnowledge(edit), /已更新/);
  const next = { ...edit, previous: edit.tags, attemptId: second.attempt_id, causes: ["粗心", "粗心"] };
  await store.updateKnowledge(next);
  await assert.rejects(store.updateKnowledge({ ...next, causes: [] }), /错因已更新/);
  await store.updateKnowledge({ ...next, previousCauses: ["粗心"], causes: ["时态混淆"] });
  await assert.rejects(store.updateKnowledge({ ...next, attemptId: "invalid" }), /找不到/);
  assert.equal(await adapter.read("data/attempts.jsonl"), raw);
  assert.equal(await adapter.read(paper.path), original);
  await store.importPaper("卷二", [{ ...question, tags: ["另一分类", "错因/审题"] }]);
  const { snapshot } = await open();
  assert.equal(snapshot.questions.length, 1);
  assert.deepEqual(snapshot.questions[0].tags, ["语法/时态"]);
  assert.deepEqual(snapshot.knowledge.paths, ["空目录"]);
  assert.deepEqual(snapshot.attempts.map(a => snapshot.knowledge.causes[a.attempt_id]), [["不会"], ["时态混淆"], ["审题"]]);
  assert.ok((await adapter.read("data/attempts.jsonl")).startsWith(raw));
});

test("首次导入错因绑定首做，知识点和错因跨表保存中断可恢复", async () => {
  const { store, adapter, open, notices } = await memoryVault();
  await store.importPaper("测试", [{ ...question, tags: ["介词", "错因/粗心"] }]);
  const { qid, attempt_id } = store.snapshot.attempts[0];
  assert.deepEqual(store.snapshot.questions[0].tags, ["介词"]);
  const original = await adapter.read("data/attempts.jsonl");
  const write = adapter.write;
  adapter.write = async (path, text) => {
    if (path === "data/knowledge.json.tmp") throw new Error("模拟错因保存中断");
    return write(path, text);
  };
  await store.updateKnowledge({ kind: "edit", qid, tags: ["词汇/介词"], previous: ["介词"], attemptId: attempt_id,
    previousCauses: ["粗心"], causes: ["不会"] });
  assert.equal(notices.length, 1);
  adapter.write = write;
  const recovered = await open();
  assert.deepEqual(recovered.snapshot.questions[0].tags, ["词汇/介词"]);
  assert.deepEqual(recovered.snapshot.knowledge.causes[attempt_id], ["不会"]);
  assert.equal(await adapter.read("data/attempts.jsonl"), original);
  assert.equal(await adapter.exists("data/pending-save.json"), false);
  await adapter.write("data/knowledge.json", '\uFEFF{\r\n"paths":["目录"],"causes":{}\r}');
  assert.deepEqual((await open()).snapshot.knowledge.paths, ["目录"]);
  await adapter.write("data/knowledge.json", '{"paths":[],"causes":{"id":1}}');
  await assert.rejects(open(), /knowledge.json/);
});

test("导入按题库标答判分，本批重复错题只记一次", async () => {
  const { store } = await withOneMistake();
  const conflicting = { ...question, answer: "is" };
  const result = await store.importPaper("卷二", [conflicting, { ...conflicting, order: 2 }]);
  assert.equal(result.wrong, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.reused, 1);
  assert.equal(result.attempts, 1);
  assert.equal(store.snapshot.attempts.at(-1).is_correct, false);
});

test("导入撤销保留作答，回滚派生状态并保护修改文件", async () => {
  const { adapter, files, open, store, paper } = await withOneMistake();
  const qid = store.snapshot.questions[0].qid;
  const cardBefore = structuredClone(store.snapshot.cards[0]);
  const attemptsBefore = store.snapshot.attempts.length;
  const second = await store.importPaper("撤销卷", [{
    ...question, order: 2, tags: ["语法", "错因/粗心"],
  }]);
  assert.equal(second.reused, 1);
  const listed = await store.listImportUndos();
  assert.equal(listed.length, 2);
  const record = listed.at(-1);
  assert.equal(record.plan.valid, true, record.plan.error);
  assert.equal(record.plan.source.action, "remove");
  assert.equal(record.plan.notebook.action, "remove");
  assert.equal(record.plan.questions, 0);
  assert.equal(record.plan.attempts_kept, 1);

  const changedCards = [structuredClone(store.snapshot.cards[0])];
  changedCards[0].status = "mastered";
  await adapter.write(store.path("cards.json"), JSON.stringify(changedCards, null, 2) + "\n");
  const conflicted = (await open());
  const conflictedList = await conflicted.listImportUndos();
  assert.equal(conflictedList.at(-1).plan.valid, false);
  await assert.rejects(conflicted.undoImport(conflictedList.at(-1)), /复习计划/);
  assert.equal(await adapter.exists(record.source_path), true);
  assert.equal(await adapter.exists(record.notebook_path), true);

  const importedCard = conflictedList.at(-1).after_cards.find(card => card.qid === qid);
  await adapter.write(store.path("cards.json"), JSON.stringify([importedCard], null, 2) + "\n");
  const ready = await open();
  const readyList = await ready.listImportUndos();
  assert.equal(readyList.at(-1).plan.valid, true, readyList.at(-1).plan.error);
  const undoPathFlags = [];
  const originalRename = adapter.rename;
  adapter.rename = async (from, to) => {
    if (from === record.source_path || from === record.notebook_path) undoPathFlags.push(ready.isUndoingImportPath(from));
    return originalRename(from, to);
  };
  const result = await ready.undoImport(readyList.at(-1));
  adapter.rename = originalRename;
  assert.equal(undoPathFlags.length, 2);
  assert.deepEqual(undoPathFlags, [true, true]);
  assert.equal(ready.isUndoingImportPath(record.source_path), false);
  assert.equal(ready.isUndoingImportPath(record.notebook_path), false);
  assert.equal(result.papers, 1);
  assert.equal(result.questions, 0);
  assert.equal(result.paper_links, 1);
  assert.equal(result.attempts_kept, 1);
  const undone = await open();
  assert.equal(undone.snapshot.papers.some(item => item.id === second.paper.id), false);
  assert.equal(undone.snapshot.paper_links.some(link => link.paper_id === second.paper.id), false);
  assert.deepEqual(undone.snapshot.questions.map(item => item.qid), [qid], "共用题不能被撤销删除");
  assert.deepEqual(undone.snapshot.cards, [cardBefore]);
  assert.equal(undone.snapshot.attempts.length, attemptsBefore + 1);
  assert.equal(undone.snapshot.attempts.at(-1).paper_id, second.paper.id);
  const remainingImports = JSON.parse(await adapter.read(store.path("import_registry.json"))).records;
  assert.equal(remainingImports.some(item => item.import_id === record.import_id), false);
  assert.equal(await adapter.exists(record.source_path), false);
  assert.equal(await adapter.exists(record.notebook_path), false);
  assert.ok(await adapter.exists(paper.path));

  await adapter.write(store.path("import_registry.json"), "{broken");
  await assert.rejects(undone.importPaper("再导入", [question]), /导入撤销登记无法更新/);
});

test("复习卡归档可恢复，恢复集合按日期现算且不同步覆盖作答", async () => {
  const { store, paper, adapter } = await withOneMistake();
  const qid = store.snapshot.questions[0].qid;
  const attemptsBefore = store.snapshot.attempts.length;
  const revision = store.stateRevision;

  await store.setCardArchived(qid, true, revision);
  assert.equal(store.snapshot.cards[0].status, "archived");
  assert.equal(store.snapshot.cards[0].in_notebook, false);
  assert.notEqual(store.snapshot.cards[0].archived_at, null);
  assert.equal(store.lastSaveReceipt?.status, "saved");
  assert.match(store.lastSaveMessage || "", /写入 复习卡；同步 1 篇随卷错题本/);
  assert.match(await adapter.read(paper.nb_path), /已归档/);
  assert.equal(store.snapshot.attempts.length, attemptsBefore);

  await assert.rejects(store.setCardArchived(qid, false, revision), /刚被其他操作更新/);
  await store.setCardArchived(qid, false);
  const restored = store.snapshot.cards[0];
  const dueToday = restored.schedule.due_date <= todayString();
  assert.equal(restored.status, dueToday ? "due" : "scheduled");
  assert.equal(restored.in_notebook, dueToday);
  assert.equal(store.snapshot.cards[0].archived_at, null);
  assert.equal(store.snapshot.attempts.length, attemptsBefore);
  assert.equal(store.snapshot.daily_log[Object.keys(store.snapshot.daily_log)[0]].attempts, attemptsBefore);
});

test("知识点笔记外部移动后快照仍解析新址且追加防重放", async () => {
  const { store, adapter } = await withOneMistake();
  const file = await store.createTopicNote("语法", "# 原文");
  const snapshot = await store.readTopicNote("语法");
  await adapter.rename(file.path, "moved.md");
  await adapter.write(file.path, "无关");

  const resolved = await store.resolveTopicNote(snapshot);
  assert.equal(resolved.path, "moved.md");

  await store.appendTopicGuide(snapshot, "唯一讲解", "2027-01-01");
  const moved = await adapter.read("moved.md");
  assert.match(moved, /唯一讲解/);
  assert.equal(await adapter.read(file.path), "无关");

  await store.appendTopicGuide(snapshot, "唯一讲解", "2027-01-01");
  const afterRetry = await adapter.read("moved.md");
  assert.equal(afterRetry.split("唯一讲解").length - 1, 1);

  await adapter.write("moved.md", "# 被改动\n");
  await assert.rejects(store.appendTopicGuide(snapshot, "不同讲解", "2027-01-02"));
});

test("知识点移动遇 process 注入人工修改后仍拒绝且人工内容保留", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("语法", "# 语法\n\n正文。\n");
  const target = "知识点/新语法.md";
  const processFile = adapter.process;
  let injected = false;
  adapter.process = async (path, fn) => {
    if (!injected && path === target) {
      injected = true;
      await adapter.write(target, (await adapter.read(target)) + "人工修改");
    }
    return processFile(path, fn);
  };
  await assert.rejects(store.updateKnowledge({ kind: "move", from: "语法", to: "新语法" }));
  assert.ok(injected);
  assert.ok((await adapter.read(target)).endsWith("人工修改"));
});
test("知识点移动遇 pending-save 首写注入失败后可重试且人工编辑按参数保留", async () => {
  for (const edit of [false, true]) {
    const { store, adapter } = await withOneMistake();
    const file = await store.createTopicNote("语法", "# 语法\n\n正文。\n");
    const before = await adapter.read(file.path);
    const target = "知识点/新语法.md";
    const originalWrite = adapter.write.bind(adapter);
    let failed = false;
    adapter.write = async (path, ...rest) => {
      if (!failed && path.endsWith("pending-save.json.tmp") && await adapter.exists(target)) {
        failed = true;
        if (edit) await originalWrite(target, (await adapter.read(target)) + "人工编辑");
        throw new Error("模拟首写失败");
      }
      return originalWrite(path, ...rest);
    };
    await assert.rejects(store.updateKnowledge({ kind: "move", from: "语法", to: "新语法" }), /模拟首写失败/);
    adapter.write = originalWrite;
    assert.equal(failed, true);
    if (edit) {
      assert.match(await adapter.read(target), /人工编辑/, "新址保留人工编辑");
    } else {
      assert.equal(await adapter.exists(target), false, "新址消失");
      assert.equal(await adapter.read(file.path), before, "原址内容等于 before");
      await store.updateKnowledge({ kind: "move", from: "语法", to: "新语法" });
      assert.match(await adapter.read(target), /正文/, "新址含正文");
    }
  }
});
test("知识点笔记物理移动后强退重开仍按稳定 ID 完成语义移动", async () => {
  const { store, adapter, open } = await withOneMistake();
  await store.createTopicNote("语法", "# 语法\n\n原正文。\n");
  const old = await store.readTopicNote("语法");
  const target = "知识点/新语法.md";
  await adapter.rename(old.path, target);
  const re = await open();
  const relocated = await re.readTopicNote("语法");
  assert.equal(relocated.path, target, "强退重开后按稳定 ID 定位到移动后的路径");
  assert.equal(relocated.note_id, old.note_id);
  assert.equal(relocated.topic_id, old.topic_id);
  const practice = "---\npractice_id: p-test\nkind: student_paper\n---\n";
  await adapter.write(old.path, practice);
  assert.ok((await re.knowledgeNotePaths()).includes(old.path), "外部练习笔记应出现在知识笔记路径中");
  assert.ok(!(await re.knowledgeNoteScan()).some((n) => n.file_path === old.path), "外部练习笔记不应出现在扫描结果中");
  await assert.rejects(re.updateKnowledge({ kind: "move", from: "语法", to: "新语法" }));
  assert.equal(await adapter.read(old.path), practice, "拒绝后外部笔记内容未改动");
  await adapter.remove(old.path);
  await re.updateKnowledge({ kind: "move", from: "语法", to: "新语法" });
  const fresh = await re.readTopicNote("新语法");
  assert.equal(fresh.path, target, "语义移动后仍指向移动后的文件");
  assert.equal(fresh.note_id, old.note_id);
  assert.equal(fresh.topic_id, old.topic_id);
  assert.match(await adapter.read(fresh.path), /原正文/, "新址知识点笔记原文保留");
});
test("外部知识点笔记在语义移动后保持外部文件不动且新址内容保留", async () => {
  const { store, adapter } = await withOneMistake();
  const file = await store.createTopicNote("语法", "# 语法\n\n原文。\n");
  await adapter.rename(file.path, "outside.md");
  const outside = await store.readTopicNote("语法");
  assert.equal(outside.state, "external", "目录外仍按 frontmatter 稳定 ID 找回");
  assert.equal(outside.path, "outside.md");
  await adapter.rename("outside.md", file.path);
  await adapter.write("outside.md", "无关文本\n");
  await store.updateKnowledge({ kind: "move", from: "语法", to: "新语法" });
  assert.equal(await adapter.read("outside.md"), "无关文本\n", "语义移动不影响目录外文件");
  const moved = await store.readTopicNote("新语法");
  assert.equal(moved.state, "ready");
  assert.equal(moved.path, "知识点/新语法.md");
  assert.match(await adapter.read(moved.path), /原文。/, "新址知识点笔记原文保留");
});

test("创建隐式知识点遇 pending-save 首写注入失败重开零重复且可重试", async () => {
  const { adapter, store, open } = await withOneMistake();
  const originalWrite = adapter.write.bind(adapter);
  let failed = false;
  adapter.write = async (path, ...rest) => {
    if (!failed && path.endsWith("pending-save.json.tmp")) {
      failed = true;
      throw new Error("write failed");
    }
    return originalWrite(path, ...rest);
  };
  await assert.rejects(store.createTopicNote("英语/虚拟语气", "# 虚拟语气\n\n首写。\n"));
  adapter.write = originalWrite;
  const re = await open();
  const note = await re.createTopicNote("英语/虚拟语气", "# 虚拟语气\n\n重试。\n");
  const topics = re.snapshot.knowledge.topics ?? [];
  assert.equal(topics.filter(t => t.path === "英语/虚拟语气").length, 1);
  assert.equal(await adapter.exists("知识点/英语/虚拟语气.md"), true);
});
test("知识点笔记正文被改动后拒绝追加且原路径无关文本不影响认领", async () => {
  const { store, adapter } = await withOneMistake();
  const content = "# 语法\n\n原始正文。\n";
  const file = await store.createTopicNote("语法", content);
  const snapshot = await store.readTopicNote("语法");
  const changed = "# 被改动\n\n别的正文。\n";
  await adapter.write(file.path, changed);

  await assert.rejects(store.appendTopicGuide(snapshot, "讲解", "2027-01-01"));
  assert.equal(await adapter.read(file.path), changed);

  const switched = { ...snapshot, dataFolder: "elsewhere" };
  await assert.rejects(store.appendTopicGuide(switched, "讲解", "2027-01-01"));

  await adapter.rename(file.path, "moved.md");
  await adapter.write(file.path, "无关文本");
  await assert.rejects(store.resolveTopicNote(snapshot));
  await assert.rejects(store.appendTopicGuide(snapshot, "讲解", "2027-01-01"));
  assert.equal(await adapter.read("moved.md"), changed);
  assert.equal(await adapter.read(file.path), "无关文本");
});
test("知识点笔记用稳定 ID 新建、跟随外部移动并支持显式认领", async () => {
  const { store, adapter } = await withOneMistake();
  const content = "# 语法\n\n自定义正文必须保留。\n";
  const file = await store.createTopicNote("语法", content);
  const created = await adapter.read(file.path);
  assert.match(created, /note_id: "(kn|n)_/);
  assert.match(created, /topic_id: "top_/);
  assert.match(created, /自定义正文必须保留。/);
  assert.equal(store.snapshot.knowledge.notes?.length, 1);

  const movedPath = "知识点/手工目录/语法笔记.md";
  await adapter.mkdir("知识点/手工目录");
  await adapter.rename(file.path, movedPath);
  const external = await store.readTopicNote("语法");
  assert.equal(external.state, "external");
  assert.equal(external.path, movedPath);
  assert.equal(store.snapshot.knowledge.notes?.[0].last_seen_path, movedPath);

  const outsidePath = "英语学习手记.md";
  await adapter.rename(movedPath, outsidePath);
  const outside = await store.readTopicNote("语法");
  assert.equal(outside.state, "external", "目录外仍按 frontmatter 稳定 ID 找回");
  assert.equal(outside.path, outsidePath);
  assert.equal(store.snapshot.knowledge.notes?.[0].last_seen_path, outsidePath);

  await store.updateKnowledge({ kind: "create", path: "英语/介词" });
  await adapter.mkdir("知识点/英语");
  const legacyPath = "知识点/英语/介词.md";
  const legacy = "---\ntopic_path: 英语/介词\n---\n\n# 旧笔记\n\n这篇是用户已有内容。\n";
  await adapter.write(legacyPath, legacy);
  const before = await store.readTopicNote("英语/介词");
  assert.equal(before.state, "unclaimed");
  assert.deepEqual(before.unclaimed.map(note => note.file_path), [legacyPath]);
  const rewritten = legacy.replace("旧笔记", "认领期间被改写");
  await adapter.write(legacyPath, rewritten);
  await assert.rejects(store.adoptTopicNote("英语/介词", legacyPath, before));
  assert.equal(await adapter.read(legacyPath), rewritten, "认领被拒后新文保持无损");
  await adapter.write(legacyPath, legacy);
  const adopted = await store.adoptTopicNote("英语/介词", legacyPath);
  const afterRaw = await adapter.read(adopted.path);
  assert.match(afterRaw, /topic_id: "top_/);
  assert.match(afterRaw, /这篇是用户已有内容。/);
  const after = await store.readTopicNote("英语/介词");
  assert.equal(after.state, "ready");
  assert.equal(after.path, legacyPath);
});

test("父级语义改名会迁移标准笔记并保留稳定 ID", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("英语/语法", "# 语法\n\n父级\n");
  await store.createTopicNote("英语/语法/现在完成时", "# 现在完成时\n\n子级\n");
  const beforeTopics = store.snapshot.knowledge.topics ?? [];
  const parentId = beforeTopics.find(topic => topic.path === "英语/语法")?.id;
  const childId = beforeTopics.find(topic => topic.path === "英语/语法/现在完成时")?.id;

  await store.updateKnowledge({ kind: "move", from: "英语/语法", to: "英语/语法-新" });
  assert.equal(await adapter.exists("知识点/英语/语法.md"), false, "旧父级笔记仍存在");
  assert.equal(await adapter.exists("知识点/英语/语法-新.md"), true);
  assert.equal(await adapter.exists("知识点/英语/语法/现在完成时.md"), false);
  assert.equal(await adapter.exists("知识点/英语/语法-新/现在完成时.md"), true);
  const childRaw = await adapter.read("知识点/英语/语法-新/现在完成时.md");
  assert.match(childRaw, /topic_path: "英语\/语法-新\/现在完成时"/);
  const child = await store.readTopicNote("英语/语法-新/现在完成时");
  assert.equal(child.state, "ready");
  assert.equal(child.path, "知识点/英语/语法-新/现在完成时.md");
  const afterTopics = store.snapshot.knowledge.topics ?? [];
  assert.equal(afterTopics.find(topic => topic.id === parentId)?.path, "英语/语法-新");
  assert.equal(afterTopics.find(topic => topic.id === childId)?.path, "英语/语法-新/现在完成时");
});

test("管理页预检放行标准位置父子笔记改名，外部笔记与重复 ID 阻断", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("英语/语法", "# 语法\n\n父级\n");
  await store.createTopicNote("英语/语法/现在完成时", "# 现在完成时\n\n子级\n");
  const parentId = store.snapshot.knowledge.topics?.find(topic => topic.path === "英语/语法")?.id;
  const childId = store.snapshot.knowledge.topics?.find(topic => topic.path === "英语/语法/现在完成时")?.id;
  const before = structuredClone(store.snapshot);

  const scanned = await store.knowledgeNoteScan();
  const conflicts = planKnowledgeChangeNotes(
    store.snapshot,
    { kind: "move", from: "英语/语法", to: "英语/语法-新" },
    new Set(await store.knowledgeNotePaths()),
    { scanned },
  );
  assert.deepEqual(conflicts, [], "标准位置且身份匹配的父子笔记应放行");
  assert.equal(parentId, before.knowledge.topics?.find(topic => topic.path === "英语/语法")?.id);
  assert.equal(childId, before.knowledge.topics?.find(topic => topic.path === "英语/语法/现在完成时")?.id);
  assert.equal(await adapter.exists("知识点/英语/语法.md"), true);

  await store.updateKnowledge({ kind: "move", from: "英语/语法", to: "英语/语法-新" });
  assert.equal(await adapter.exists("知识点/英语/语法-新/现在完成时.md"), true);
});

test("合并双方都有笔记时写前阻断并列出双方路径，零写盘", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("英语/语法/现在完成时", "# 甲\n\n正文甲\n");
  await store.createTopicNote("英语/语法/一般过去时", "# 乙\n\n正文乙\n");
  const before = structuredClone(store.snapshot);
  const beforeRaw = await adapter.read("知识点/英语/语法/现在完成时.md");
  const beforeRaw2 = await adapter.read("知识点/英语/语法/一般过去时.md");

  await assert.rejects(
    () => store.updateKnowledge({ kind: "merge", from: "英语/语法/现在完成时", to: "英语/语法/一般过去时" }),
    error => {
      const message = error instanceof Error ? error.message : String(error);
      assert.match(message, /知识点\/英语\/语法\/一般过去时\.md/);
      assert.match(message, /知识点\/英语\/语法\/现在完成时\.md/);
      return true;
    },
  );
  assert.deepEqual(store.snapshot, before);
  assert.equal(await adapter.read("知识点/英语/语法/现在完成时.md"), beforeRaw);
  assert.equal(await adapter.read("知识点/英语/语法/一般过去时.md"), beforeRaw2);
});

test("合并到没有笔记的目标时预检阻断，来源笔记不被遗弃", async () => {
  const { store, adapter } = await withOneMistake();
  await store.updateKnowledge({ kind: "create", path: "英语/语法/一般过去时" });
  await store.createTopicNote("英语/语法/现在完成时", "# 甲\n\n正文甲\n");
  const before = structuredClone(store.snapshot);
  const beforeRaw = await adapter.read("知识点/英语/语法/现在完成时.md");

  await assert.rejects(
    () => store.updateKnowledge({ kind: "merge", from: "英语/语法/现在完成时", to: "英语/语法/一般过去时" }),
    /目标知识点没有笔记；合并会让来源笔记不可达/,
  );
  assert.deepEqual(store.snapshot, before);
  assert.equal(await adapter.read("知识点/英语/语法/现在完成时.md"), beforeRaw);
});

test("标准位置存在未认领笔记时，来源分支变更预检阻断", async () => {
  const { store, adapter } = await withOneMistake();
  await store.updateKnowledge({ kind: "create", path: "英语/语法" });
  await adapter.mkdir("知识点/英语/语法");
  await adapter.write("知识点/英语/语法/旧手记.md", "# 旧手记\n\n还没有稳定 ID。\n");

  const scanned = await store.knowledgeNoteScan();
  const conflicts = planKnowledgeChangeNotes(
    store.snapshot,
    { kind: "move", from: "英语/语法", to: "英语/语法-新" },
    new Set(await store.knowledgeNotePaths()),
    { scanned },
  );
  assert.ok(conflicts.some(conflict => conflict.kind === "unregistered" && conflict.path === "知识点/英语/语法/旧手记.md"));
});

test("多笔记迁移中途失败时回滚已完成改名", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("英语/语法", "# 语法\n\n父级\n");
  await store.createTopicNote("英语/语法/现在完成时", "# 现在完成时\n\n子级\n");
  const before = structuredClone(store.snapshot);
  const parentRaw = await adapter.read("知识点/英语/语法.md");
  const childRaw = await adapter.read("知识点/英语/语法/现在完成时.md");
  const originalRename = adapter.rename.bind(adapter);
  let semanticRenameCount = 0;
  adapter.rename = async (from, to) => {
    if (!String(from).endsWith(".tmp")) {
      semanticRenameCount += 1;
      if (semanticRenameCount === 2) throw new Error("模拟第二次改名失败");
    }
    return originalRename(from, to);
  };

  await assert.rejects(
    () => store.updateKnowledge({ kind: "move", from: "英语/语法", to: "英语/语法-新" }),
    /模拟第二次改名失败/,
  );
  assert.deepEqual(store.snapshot, before);
  assert.equal(await adapter.exists("知识点/英语/语法.md"), true);
  assert.equal(await adapter.exists("知识点/英语/语法/现在完成时.md"), true);
  assert.equal(await adapter.exists("知识点/英语/语法-新.md"), false);
  assert.equal(await adapter.exists("知识点/英语/语法-新/现在完成时.md"), false);
  assert.equal(await adapter.read("知识点/英语/语法.md"), parentRaw);
  assert.equal(await adapter.read("知识点/英语/语法/现在完成时.md"), childRaw);
});

test("多笔记迁移回滚失败时保留原始错误与明细", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("英语/语法", "# 语法\n\n父级\n");
  await store.createTopicNote("英语/语法/现在完成时", "# 现在完成时\n\n子级\n");
  const before = structuredClone(store.snapshot);
  const parentPath = "知识点/英语/语法.md";
  const parentRaw = await adapter.read(parentPath);
  const originalRename = adapter.rename.bind(adapter);
  const originalWrite = adapter.write.bind(adapter);
  let semanticRenameCount = 0;
  let rollbackFailed = false;
  adapter.rename = async (from, to) => {
    if (String(from).endsWith(".tmp")) return originalRename(from, to);
    semanticRenameCount += 1;
    if (semanticRenameCount === 2) {
      rollbackFailed = true;
      throw new Error("模拟第二次改名失败");
    }
    return originalRename(from, to);
  };
  adapter.write = async (path, text) => {
    const result = await originalWrite(path, text);
    if (rollbackFailed && path === parentPath) throw new Error("模拟回滚写入失败");
    return result;
  };

  const error = await store.updateKnowledge({ kind: "move", from: "英语/语法", to: "英语/语法-新" }).catch(reason => reason);
  assert.ok(error instanceof Error);
  assert.match(error.message, /知识点笔记迁移失败：模拟第二次改名失败/);
  assert.match(error.message, /回滚失败：知识点\/英语\/语法\.md：模拟回滚写入失败/);
  assert.deepEqual(store.snapshot, before);
  assert.equal(await adapter.exists(parentPath), true);
  assert.equal(await adapter.read(parentPath), parentRaw);
});

test("重复笔记 ID 提示补充登记 topic_id 与安全处理说明", async () => {
  const { store, adapter } = await withOneMistake();
  const first = await store.createTopicNote("英语/语法/甲", "# 甲\n\n正文甲\n");
  await store.createTopicNote("英语/语法/乙", "# 乙\n\n正文乙\n");
  const noteId = store.snapshot.knowledge.notes?.find(note => note.last_seen_path === first.path)?.id ?? "";
  assert.ok(noteId);
  const secondPath = "知识点/英语/语法/乙.md";
  const secondRaw = await adapter.read(secondPath);
  const duplicated = secondRaw.replace(/note_id: "[^"]+"/, `note_id: "${noteId}"`);
  await adapter.write(secondPath, duplicated);

  const snapshot = await store.readTopicNote("英语/语法/甲");
  assert.equal(snapshot.state, "conflict");
  const message = snapshot.conflicts.join("\n");
  assert.match(message, new RegExp(`笔记 ID ${noteId} 被多个文件使用`));
  assert.match(message, /登记的知识点 ID：top_/);
  assert.match(message, /核对内容后保留其中一篇/);
  assert.match(message, /不会自动打开、新建或认领/);
});

test("读取知识点笔记不触发业务状态过期，登记缺失返回可重试状态", async () => {
  const { store, adapter } = await withOneMistake();
  await store.createTopicNote("语法", "# 语法\n\n正文\n");
  const before = store.stateRevision;
  await store.readTopicNote("语法");
  assert.equal(store.stateRevision, before, "登记表自动修复不应让已打开的学习卡误判过期");

  const missingPath = "知识点/语法.md";
  await adapter.remove(missingPath);
  const missing = await store.readTopicNote("语法");
  assert.equal(missing.state, "missing_registered", JSON.stringify(missing));
  assert.equal(missing.path, missingPath);
  assert.match(missing.message, /找回文件后重试/);

  const judged = await store.judge(store.snapshot.questions[0].qid, store.snapshot.paper_links[0].paper_id, false, "is", "auto");
  assert.notEqual(store.stateRevision, before);
  assert.ok(judged.attempt_id);
});

test("离线移动的随卷笔记按唯一标识重连，原卷有多个候选时保持登记", async () => {
  const { adapter, open, paper, judge } = await withOneMistake();
  await adapter.rename(paper.nb_path, "new/随卷.md");
  await adapter.rename(paper.path, "new/原卷.md");
  await adapter.write("另一个目录/原卷.md", await adapter.read("new/原卷.md"));
  const reopened = await open();
  assert.equal(reopened.snapshot.papers[0].path, paper.path);
  assert.equal(reopened.snapshot.papers[0].nb_path, "new/随卷.md");
  await judge(reopened);
  assert.equal(await adapter.exists(paper.nb_path), false);
  assert.equal(reopened.snapshot.attempts.length, 2);
});

test("恢复遇到外部修改时保留磁盘内容和恢复记录", async () => {
  const { store, judge, adapter, open, paper } = await withOneMistake();
  const write = adapter.write;
  adapter.write = async (path, text) => {
    if (path === paper.nb_path) throw new Error("笔记同步中断");
    await write(path, text);
  };
  await judge(store);
  adapter.write = write;
  const saved = await adapter.read("data/cards.json");
  const changed = JSON.parse(saved);
  changed[0].last_student_answer = "外部更改";
  const external = JSON.stringify(changed);
  await write("data/cards.json", external);
  await assert.rejects(open(), /已被其他操作修改/);
  assert.equal(await adapter.read("data/cards.json"), external);
  assert.equal(await adapter.exists("data/pending-save.json"), true);
  await write("data/cards.json", saved);
  assert.equal((await open()).snapshot.attempts.length, 2);
});

test("轮次写入中断后再次完成不会重复追加", async () => {
  const { store, adapter, open, judge } = await withOneMistake();
  await judge(store);
  const remove = adapter.remove;
  adapter.remove = async () => { throw new Error("中断"); };
  const round = await store.completeRound();
  adapter.remove = remove;
  const reopened = await open();
  assert.ok(round);
  assert.equal(await reopened.completeRound(), null);
  assert.deepEqual(reopened.snapshot.rounds, [round]);
});

test("恢复前历史流水被等长替换也应停止，保留外部更改", async () => {
  const { store, adapter, open, judge } = await withOneMistake();
  const remove = adapter.remove;
  adapter.remove = async () => { throw new Error("中断"); };
  await judge(store);
  adapter.remove = remove;
  const path = "data/attempts.jsonl";
  const saved = await adapter.read(path);
  const changed = saved.replace('"is"', '"am"');
  assert.notEqual(changed, saved);
  await adapter.write(path, changed);
  await assert.rejects(open(), /已被其他操作修改/);
  assert.equal(await adapter.read(path), changed);
});

test("无卡练习答对只记流水，答错建卡，手动掌握后再次练习保留正确状态", async () => {
  const { store, open, files } = await memoryVault();
  const { paper } = await store.importPaper("自主练习", [{ ...question, student_answer: "", tags: ["未分类"] }]);
  const source = files.get(paper.path);
  const current = store.snapshot.questions[0];
  const judge = correct => store.judge(current.qid, paper.id, correct, correct ? "am" : "is", "auto");
  await assert.rejects(store.judge(current.qid, "missing", false, "are", "auto"), /关联卷子/);
  assert.equal((await judge(true)).due_after, null);
  assert.equal(store.snapshot.cards.length, 0);
  await judge(false);
  assert.equal(store.snapshot.cards[0].schedule.lapses, 1);
  await store.markMastered(current.qid);
  await judge(true);
  assert.equal(store.snapshot.cards[0].status, "mastered");
  await judge(false);
  const change = { kind: "suggest", entries: [{ question: current, tags: ["语法/主谓一致"] }] };
  const saved = await Promise.allSettled([store.updateKnowledge(change), store.updateKnowledge(change)]);
  assert.deepEqual(saved.map(item => item.status), ["fulfilled", "rejected"]);
  const { snapshot } = await open();
  assert.deepEqual(snapshot.questions[0].tags, ["语法/主谓一致"]);
  assert.deepEqual(snapshot.attempts.map(a => a.is_correct), [true, false, true, false]);
  assert.equal(snapshot.cards.length, 1);
  assert.equal(snapshot.cards[0].in_notebook, true);
  assert.equal(snapshot.cards[0].schedule.lapses, 2);
  assert.equal(files.get(paper.path), source);
});

test("新增单题并发去重，跨卷编辑保留原卷、题号和历史记录", async () => {
  const { store, open, files } = await memoryVault();
  const results = await Promise.allSettled([store.saveQuestion(question), store.saveQuestion(question)]);
  assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected"]);
  assert.equal(store.snapshot.papers.length, 1);
  assert.equal(store.snapshot.attempts.length, 0);
  await store.importPaper("第二卷", [question]);
  const sources = store.snapshot.papers.map(p => files.get(p.path));
  const previous = store.snapshot.questions[0];
  const history = structuredClone(store.snapshot.attempts);
  const updated = { ...question, stem: "We ___ here.", answer: "are" };
  await store.saveQuestion(updated, previous);
  await assert.rejects(store.saveQuestion(question, previous), /已更新/);
  await assert.rejects(store.saveQuestion(updated), /已存在/);
  const { snapshot } = await open();
  assert.equal(snapshot.questions.length, 1);
  assert.equal(snapshot.questions[0].qid, previous.qid);
  assert.equal(snapshot.questions[0].question_no, previous.question_no);
  assert.equal(snapshot.questions[0].answer, "are");
  assert.deepEqual(snapshot.attempts, history);
  assert.deepEqual(snapshot.papers.map(p => files.get(p.path)), sources);
  assert.equal(snapshot.paper_links.length, 2);
  for (const paper of snapshot.papers) assert.match(files.get(paper.nb_path), /We ___ here/);
});

test("重练包复用资产路径，备份导入只还原有效包且顺序无关", async () => {
  const a = await practiceFixture();
  await submitPractice(a.store, a.pack, a.marks, a.store.dataFolder);
  assert.equal(a.store.snapshot.attempts.filter(attempt => attempt.practice_id === a.pack.id).length, 3);
  const { studentPath, answerPath } = a.pack;
  const student = a.files.get(studentPath);
  const answer = a.files.get(answerPath);
  a.files.delete(studentPath);
  a.files.delete(answerPath);
  const b = await a.store.createPracticePackage("模拟卷", a.pack.items.slice(0, 2), a.store.dataFolder);
  assert.notEqual(b.id, a.pack.id);
  assert.deepEqual([b.studentPath, b.answerPath], [studentPath, answerPath]);
  assert.deepEqual(await a.store.listPracticePackages(), [b]);
  await assert.rejects(submitPractice(a.store, a.pack, a.marks, "data"), /文件不可用/);
  const report = await a.store.reconcile();
  assert.equal(report.counts.find(item => item.key === "practice_conflict").value, 1);
  assert.equal(report.counts.find(item => item.key === "practice_available").value, 1);
  const backup = await a.store.createBackup("2.5.0");
  assert.equal(backup.assets.filter(asset => asset.owner_id === b.id).length, 2);
  for (const asset of backup.assets) {
    if (asset.owner_id === a.pack.id) assert.equal(asset.content, null);
    else assert.equal(asset.content, a.files.get(asset.path));
  }

  const build = swap => {
    const data = { ...backup.data, practice_packages: swap ? [...backup.data.practice_packages].reverse() : backup.data.practice_packages };
    return JSON.stringify({ ...backup, assets: swap ? [...backup.assets].reverse() : backup.assets, data });
  };
  for (const swap of [false, true]) {
    const target = await memoryVault();
    const raw = build(swap);
    const plan = await target.store.previewBackupImport(raw);
    assert.equal(plan.valid, true);
    assert.equal(plan.selection.practice_packages.length, 2);
    await target.store.importBackup(raw);
    const again = await target.store.importBackup(raw);
    assert.equal(again.added, 0);
    assert.equal(again.assetsCreated, 0);
    const listed = await target.store.listPracticePackages();
    assert.deepEqual(listed.map(entry => entry.id), [b.id]);
    assert.ok((await target.store.inspectPracticePackages()).some(entry => entry.pack.id === a.pack.id));
    assert.equal(target.store.snapshot.attempts.filter(attempt => attempt.practice_id === a.pack.id).length, 3);
    assert.equal(target.store.snapshot.attempts.filter(attempt => attempt.practice_id === b.id).length, 0);
    await submitPractice(target.store, listed[0], a.marks.slice(0, 2), "data");
    assert.equal(target.store.snapshot.attempts.filter(attempt => attempt.practice_id === b.id).length, 2);
  }
  a.files.set("papers/重练包/找回.md", student);
  a.files.set("papers/重练包/找回解析.md", answer);
  const recovered = (await a.store.listPracticePackages()).find(pack => pack.id === a.pack.id);
  assert.equal(recovered.studentPath, "papers/重练包/找回.md");
  assert.equal(recovered.answerPath, "papers/重练包/找回解析.md");
  assert.deepEqual(await (await a.open()).listPracticePackages(), [b, recovered]);
});

test("备份预检和导入拒绝错 ID、错角色、越界及单份附件", async () => {
  const source = await practiceFixture();
  const backup = await source.store.createBackup();
  for (const change of [
    asset => { asset.content = asset.content.replace(source.pack.id, "other"); },
    asset => { asset.owner_id = "other"; },
    asset => { asset.role = "practice_answer"; },
    asset => { asset.role = "notebook"; },
    asset => { asset.path = "../outside.md"; },
    asset => { asset.content = null; },
  ]) {
    const variant = structuredClone(backup);
    change(variant.assets.find(asset => asset.role === "practice_student"));
    const target = await memoryVault();
    const before = new Map(target.files);
    const raw = JSON.stringify(variant);
    assert.equal((await target.store.previewBackupImport(raw)).valid, false);
    await assert.rejects(target.store.importBackup(raw));
    assert.deepEqual(target.files, before);
  }
});

test("备份预检和导入逐项拒绝挂错重练卷或原卷的成绩", async () => {
  const { store, pack, marks } = await practiceFixture();
  await submitPractice(store, pack, marks, "data");
  const { paper } = await store.importPaper("另一卷", [{ ...question, stem: "First", student_answer: "" }]);
  const backup = await store.createBackup();
  for (const change of [{ practice_id: "other-practice" }, { paper_id: paper.id }]) {
    const variant = structuredClone(backup);
    Object.assign(variant.data.attempts[0], change);
    const raw = JSON.stringify(variant);
    const target = await memoryVault();
    const before = new Map(target.files);
    assert.equal((await target.store.previewBackupImport(raw)).valid, false);
    await assert.rejects(target.store.importBackup(raw), /登记/);
    assert.deepEqual(target.files, before);
  }
});

test("备份导入发布前外部追加同卷同题，阻断导入且仅保留外部成绩", async () => {
  const { store, pack, marks } = await practiceFixture();
  const target = await memoryVault();
  await target.store.importBackup(JSON.stringify(await store.createBackup()));
  await submitPractice(store, pack, marks, "data");
  const backup = await store.createBackup();
  const external = { ...backup.data.attempts[0], attempt_id: "external" };
  const write = target.adapter.write;
  target.adapter.write = async (path, text) => {
    await write(path, text);
    if (path === target.store.path("pending-save.json.tmp")) {
      await target.adapter.append(target.store.path("attempts.jsonl"), JSON.stringify(external) + "\n");
    }
  };
  await assert.rejects(target.store.importBackup(JSON.stringify(backup)), /变化/);
  assert.equal(target.files.has(target.store.path("pending-save.json")), false);
  assert.deepEqual((await target.open()).snapshot.attempts, [external]);
});

test("作答和轮次同时恢复，重开和旧窗口再导入均不丢不重", async () => {
  const { store, pack, marks } = await practiceFixture();
  await submitPractice(store, pack, marks, "data");
  await store.judge(marks[0].qid, pack.items[0].paperId, false, "aa", "auto");
  assert.ok(await store.completeRound());
  const backup = await store.createBackup();
  const raw = JSON.stringify(backup);
  for (const interrupt of [false, true]) {
    const target = await memoryVault();
    const stale = await target.open();
    if (interrupt) {
      const append = target.adapter.append;
      target.adapter.append = async (path, text) => {
        if (path.endsWith("rounds.jsonl")) throw new Error("中断");
        await append(path, text);
      };
      await target.store.importBackup(raw);
      target.adapter.append = append;
      assert.equal(await target.adapter.exists(target.store.path("pending-save.json")), true);
      assert.deepEqual((await target.open()).snapshot.attempts, backup.data.attempts);
      assert.equal((await target.store.importBackup(raw)).added, 0);
    } else {
      assert.ok((await target.store.importBackup(raw)).added > 0);
    }
    assert.equal((await stale.importBackup(raw)).added, 0);
    const reopened = await target.open();
    assert.deepEqual(reopened.snapshot.attempts, backup.data.attempts);
    assert.deepEqual(reopened.snapshot.rounds, backup.data.rounds);
    await reopened.judge(marks[0].qid, pack.items[0].paperId, true, "am", "auto");
    assert.deepEqual((await stale.createBackup()).data.attempts, reopened.snapshot.attempts);
  }
});

test("恢复不能用备份内容掩盖写入期间消失的文件，目标冲突也不能孤立导入成绩", async () => {
  const { store, pack, marks, files } = await practiceFixture();
  await submitPractice(store, pack, marks, "data");
  const raw = JSON.stringify(await store.createBackup());
  const target = await memoryVault();
  const write = target.adapter.write;
  target.adapter.write = async (path, text) => {
    if (path === pack.answerPath) target.files.delete(pack.studentPath);
    await write(path, text);
  };
  await assert.rejects(target.store.importBackup(raw), /核验失败/);
  assert.equal(target.files.has(pack.answerPath), false);
  target.files.set(pack.studentPath, files.get(pack.studentPath) + "我的补充");
  assert.equal((await target.store.previewBackupImport(raw)).valid, false);
  await assert.rejects(target.store.importBackup(raw));
  assert.equal((await target.open()).snapshot.attempts.length, 0);
});

test("重练卷双角色缺失、重复、移动、撤销副本与清单纠正", async () => {
  for (const role of ["studentPath", "answerPath"]) {
    const { store, files, adapter, pack, marks, open } = await practiceFixture();
    const path = pack[role];
    const original = files.get(path);
    const moved = "papers/重练包/子目录/移动.md";
    files.delete(path);
    assert.equal((await store.inspectPracticePackages())[0].status, "missing");
    await assert.rejects(submitPractice(store, pack, marks, "data"), /文件不可用/);
    files.set(moved, original);
    files.set(path, original);
    assert.equal((await store.inspectPracticePackages())[0].status, "conflict");
    files.delete(path);
    const [current] = await store.listPracticePackages();
    assert.equal(current[role], moved);
    assert.deepEqual(await (await open()).listPracticePackages(), [current]);
    await assert.rejects(submitPractice(store, pack, marks, "data"), /清单/);
    const list = adapter.list;
    adapter.list = undefined;
    assert.equal((await store.inspectPracticePackages())[0].status, "unknown");
    await assert.rejects(store.createBackup(), /未知/);
    adapter.list = list;
    await submitPractice(store, current, marks, "data");
    assert.equal(store.snapshot.attempts.length, 3);
  }
});

test("v1/v2 双版本并存时练习包仍可用，v2 解析目标保持身份唯一", async () => {
  const { store, pack, files } = await practiceFixture();
  const entries = practiceRows(store.snapshot, pack).map(row => row.entry);
  const title = pack.studentPath.split("/").pop().replace(/\.md$/, "");
  try {
    for (const doc of ["zh", "en", "ko"]) {
      setLocaleForTest(doc);
      const v1 = generatePracticePackageMarkdown({ practice_id: pack.id, title, generated_at: pack.generatedAt, scope_label: "模拟卷",
        student_path: pack.studentPath, entries }, true);
      const v2 = generatePracticePackageMarkdown({ practice_id: pack.id, title, generated_at: pack.generatedAt, scope_label: "模拟卷",
        student_path: pack.studentPath, entries }, false);
      files.set(pack.studentPath, "\uFEFF" + v1.student.replaceAll("\n", "\r\n"));
      files.set(pack.answerPath, "\uFEFF" + v1.answers.replaceAll("\n", "\r\n"));
      for (const ui of ["zh", "en", "ko"]) {
        setLocaleForTest(ui);
        assert.equal((await store.inspectPracticePackages())[0].status, "available");
        const studentLine = v2.answers.split("\n").find(line => line.includes("#^mn-student"));
        const sourceLine = v2.answers.split("\n").find(line => line.includes("#^mn-source-P01"));
        assert.equal(parseTarget(v2.answers, studentLine, "#^mn-student", ""), null);
        assert.equal(parseTarget(v2.answers, sourceLine, "#^mn-source-P01", "").qid, pack.items[0].qid);
        const scopeLine = v2.answers.split("\n").find(l => /^(?:范围\s*[:：]|Scope\s*:|범위\s*:)/.test(l));
        const dupScope = v2.answers.replace(scopeLine, scopeLine + "\n" + scopeLine);
        assert.deepEqual(parseTarget(dupScope, scopeLine, "#^mn-student", ""), { heading: "", qid: "", questions: [] });
        const brokenScope = v2.answers.replace("#^mn-student", "#^mn-broken");
        const brokenLine = brokenScope.split("\n").find(l => l.includes("#^mn-broken"));
        assert.deepEqual(parseTarget(brokenScope, brokenLine, "", ""), { heading: "", qid: "", questions: [] });
      }
    }
  } finally {
    setLocaleForTest(null);
  }
});
test("旧版双文件仅在原路径、内容和身份唯一吻合时接受，保留作答栏与旧流水", async () => {
  const { store, pack, files, marks } = await practiceFixture();
  const entries = practiceRows(store.snapshot, pack).map(row => row.entry);
  const title = pack.studentPath.split("/").pop().replace(/\.md$/, "");
  const v1 = generatePracticePackageMarkdown({ practice_id: pack.id, title, generated_at: pack.generatedAt, scope_label: "模拟卷",
    student_path: pack.studentPath, entries }, true);
  const student = "\uFEFF" + v1.student.replace("______", "am").replaceAll("\n", "\r\n");
  const key = "\uFEFF" + v1.answers.replaceAll("\n", "\r\n");
  files.set(pack.studentPath, student);
  files.set(pack.answerPath, key);
  assert.deepEqual(await store.listPracticePackages(), [pack]);
  files.set(pack.studentPath, student.replace("**作答：**", "**我的作答：**"));
  assert.deepEqual(await store.listPracticePackages(), [pack]);
  files.set(pack.studentPath, student);
  const copy = "papers/重练包/副本.md";
  files.set(copy, student.replace("**作答：** am", "**作答：** is"));
  assert.deepEqual(await store.listPracticePackages(), []);
  files.set(copy, student.replace("First", "Other"));
  assert.deepEqual(await store.listPracticePackages(), [pack]);
  files.delete(copy);
  for (const bad of [student.replace("First", "Other"), student.replace("P01", "P03"),
    student.replace(pack.items[0].qid, "other"), student.replace("practice-v1", "practice-v2")]) {
    files.set(pack.studentPath, bad);
    await assert.rejects(submitPractice(store, pack, marks, "data"), /文件不可用/);
  }
  files.set(pack.studentPath, key);
  files.delete(pack.answerPath);
  assert.equal((await store.inspectPracticePackages())[0].status, "conflict");
  files.set(pack.studentPath, student);
  files.set(pack.answerPath, key);
  await submitPractice(store, pack, marks, "data");
  assert.equal(files.get(pack.studentPath), student);
  const target = await memoryVault();
  await target.store.importBackup(JSON.stringify(await store.createBackup()));
  assert.deepEqual(await target.store.listPracticePackages(), [pack]);
  assert.deepEqual(target.store.snapshot.attempts, store.snapshot.attempts);
});

test("重练卷拒绝无效文首、错角色、伪造题数、越界与核验中途篡改", async () => {
  const { store, pack, files, adapter, marks } = await practiceFixture();
  const student = files.get(pack.studentPath);
  const key = files.get(pack.answerPath);
  for (const content of ["正文\n" + student, student.replace("question_count: 3", "question_count: [3]"),
    student.replace(pack.generatedAt, "other"), student.replace("student_paper", "answer_key"), key]) {
    files.set(pack.studentPath, content);
    files.set(pack.answerPath, content === key ? student : key);
    assert.equal((await store.inspectPracticePackages())[0].status, "conflict");
  }
  const manifest = store.path("practice_packages.json");
  const raw = files.get(manifest);
  files.set(pack.studentPath, student);
  files.set(pack.answerPath, key);
  const read = adapter.read;
  for (const invalid of ["/papers/重练包/卷.md", "papers/重练包/../卷.md", "papers/重练包/a.txt", ".obsidian/卷.md", "foo/.trash/卷.md"]) {
    files.set(manifest, JSON.stringify([{ ...pack, studentPath: invalid }]));
    files.set(invalid, student);
    const seen = [];
    adapter.read = path => { seen.push(path); return read(path); };
    assert.deepEqual(await store.listPracticePackages(), []);
    await assert.rejects(store.createBackup());
    assert.ok(!seen.includes(invalid));
    files.delete(invalid);
  }
  for (const change of [() => files.set(pack.studentPath, student + "changed"), () => files.set(manifest, "[]")]) {
    files.set(manifest, raw);
    files.set(pack.studentPath, student);
    let first = true;
    adapter.read = async path => {
      const text = await read(path);
      if (first && path === pack.studentPath) { first = false; change(); }
      return text;
    };
    await assert.rejects(submitPractice(store, pack, marks, "data"), /变化/);
    assert.equal(files.get(store.path("attempts.jsonl")), "");
  }
});

test("两个窗口并发导入只入账一次，同卷同题的另一笔成绩拒收，预检不改旧流水", async () => {
  const { store, pack, marks } = await practiceFixture();
  await submitPractice(store, pack, marks, "data");
  await store.judge(marks[0].qid, pack.items[0].paperId, false, "aa", "auto");
  await store.completeRound();
  const backup = await store.createBackup();
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const other = await target.open();
  const results = await Promise.all([target.store.importBackup(raw), other.importBackup(raw)]);
  assert.equal(results.filter(result => result.added > 0).length, 1);
  const reopened = await target.open();
  assert.deepEqual(reopened.snapshot.attempts, backup.data.attempts);
  assert.deepEqual(reopened.snapshot.rounds, backup.data.rounds);
  const path = reopened.path("attempts.jsonl");
  const legacy = backup.data.attempts.map(({ tags, ...row }) => JSON.stringify(row)).join("\r\n");
  target.files.set(path, legacy);
  backup.data.attempts[0].attempt_id = "other";
  const conflict = JSON.stringify(backup);
  assert.equal((await target.createStore().previewBackupImport(conflict)).valid, false);
  assert.equal(target.files.get(path), legacy);
  assert.equal((await reopened.previewBackupImport(conflict)).valid, false);
  await assert.rejects(reopened.importBackup(conflict), /同一题/);
  assert.equal(target.files.get(path), legacy);
});

test("准备写入期间删除重练卷，拒绝提交且重开不再重放", async () => {
  const { store, pack, marks, adapter, files, events, open } = await practiceFixture();
  const write = adapter.write;
  adapter.write = async (path, text) => {
    await write(path, text);
    if (path.endsWith("pending-save.json.tmp")) {
      files.delete(pack.studentPath);
      for (const ref of events) if (ref.event === "delete") ref.handler({ path: pack.studentPath });
    }
  };
  await assert.rejects(submitPractice(store, pack, marks, "data"), /变化/);
  assert.equal(events.size, 0);
  assert.equal(files.has(store.path("pending-save.json")), false);
  assert.deepEqual((await open()).snapshot.attempts, []);
});

test("流水连续部分追加每次失败：提交失败 attempts 仍为空，恢复写入后重开恰好三条", async () => {
  const { store, pack, marks, adapter, open } = await practiceFixture();
  const append = adapter.append;
  let broken = true;
  adapter.append = async (path, text) => {
    if (broken && path.endsWith("attempts.jsonl")) {
      await append(path, text.slice(0, 8));
      throw new Error("模拟 8 字节部分追加失败");
    }
    return append(path, text);
  };
  await assert.rejects(submitPractice(store, pack, marks, "data"), /模拟 8 字节部分追加失败/);
  assert.equal(store.snapshot.attempts.length, 0);
  broken = false;
  assert.equal((await open()).snapshot.attempts.length, 3);
});

test("重练卷大小写改名只认磁盘路径，核验末尾删除或改动立即停交并释放监听", async () => {
  for (const action of ["delete", "modify"]) {
    const { store, pack, marks, adapter, files, events } = await practiceFixture();
    const moved = pack.studentPath.replace(/\.md$/, ".MD");
    await adapter.rename(pack.studentPath, moved);
    const exists = adapter.exists;
    adapter.exists = path => exists(path === pack.studentPath ? moved : path);
    const [current] = await store.listPracticePackages();
    assert.equal(current.studentPath, moved);
    const read = adapter.read;
    adapter.read = async path => {
      const result = await read(path);
      if (events.size && path === moved) {
        if (action === "delete") files.delete(pack.answerPath);
        else files.set(pack.answerPath, files.get(pack.answerPath) + "changed");
        for (const ref of events) if (ref.event === action) ref.handler({ path: pack.answerPath });
      }
      return result;
    };
    await assert.rejects(submitPractice(store, current, marks, "data"), /变化/);
    assert.equal(events.size, 0);
    assert.equal(files.get(store.path("attempts.jsonl")), "");
  }
});

test("完整备份导回资产、流水和重练包，二次导入零新增", async () => {
  const source = await withOneMistake();
  const qid = source.store.snapshot.questions[0].qid;
  const pack = await source.store.createPracticePackage("卷一", [{ qid, paperId: source.paper.id }], source.store.dataFolder);
  const backup = await source.store.createBackup("2.5.0");
  const destination = await memoryVault();
  const raw = JSON.stringify(backup);
  const plan = await destination.store.previewBackupImport(raw);
  assert.equal(plan.valid, true);
  assert.equal(plan.selection.papers.length, 1);
  assert.equal(plan.selection.questions.length, 1);
  assert.equal(plan.selection.cards.length, 1);
  assert.equal(plan.selection.attempts.length, 1);
  assert.equal(plan.selection.practice_packages.length, 1);
  assert.equal(plan.selection.assets.length, 4);

  const first = await destination.store.importBackup(raw);
  assert.equal(first.added, 6);
  assert.equal(first.assetsCreated, 4);
  assert.deepEqual(await destination.store.listPracticePackages(), [pack]);
  assert.equal(destination.store.snapshot.attempts.length, 1);
  assert.equal(Object.keys(destination.store.snapshot.daily_log).length, 1);
  for (const asset of backup.assets) {
    assert.equal(destination.files.get(asset.path), asset.content);
  }

  const second = await destination.store.importBackup(raw);
  assert.equal(second.added, 0);
  assert.equal(second.assetsCreated, 0);
  assert.deepEqual(destination.store.snapshot.attempts, source.store.snapshot.attempts);
});

test("备份资产冲突不覆盖当前 Markdown，登记数据不部分新增", async () => {
  const source = await withOneMistake();
  const backup = await source.store.createBackup();
  const destination = await memoryVault();
  const raw = JSON.stringify(backup);
  const first = await destination.store.importBackup(JSON.stringify(backup));
  assert.equal(first.added, 5);
  const paper = destination.store.snapshot.papers[0];
  destination.files.set(paper.path, "人工修改后的原卷");
  const plan = await destination.store.previewBackupImport(JSON.stringify(backup));
  assert.equal(plan.counts.assets.conflicts, 1);
  assert.equal(plan.counts.papers.unchanged, 1);
  const result = await destination.store.importBackup(JSON.stringify(backup));
  assert.equal(result.added, 0);
  assert.equal(result.conflicts >= 1, true);
  assert.equal(destination.files.get(paper.path), "人工修改后的原卷");
});

test("对账面板现算差额，复习提交携带版本并给出写入回执", async () => {
  const { store, paper } = await withOneMistake();
  const qid = store.snapshot.questions[0].qid;
  const staleRevision = store.stateRevision;
  await store.judge(qid, paper.id, false, "are", "auto", staleRevision);
  assert.equal(store.lastSaveReceipt?.status, "saved");
  assert.match(store.lastSaveMessage || "", /追加 1 条作答；同步 1 篇随卷错题本/);
  await assert.rejects(
    store.judge(qid, paper.id, true, "am", "auto", staleRevision),
    /刚被其他操作更新/,
  );
  await assert.rejects(store.markMastered(qid, staleRevision), /刚被其他操作更新/);

  const healthy = await store.reconcile();
  assert.equal(healthy.pendingSave, false);
  assert.equal(healthy.healthy, true);
  assert.equal(healthy.issues.length, 0);

  store.snapshot.attempts.push({ ...structuredClone(store.snapshot.attempts.at(-1)), attempt_id: "orphan", qid: "missing" });
  store.snapshot.daily_log["1999-01-01"] = { attempts: 99, correct: 0, wrong: 99 };
  const report = await store.reconcile();
  assert.equal(report.healthy, false);
  assert.ok(report.issues.some(item => item.key === "orphan_attempts" && item.count === 1));
  assert.ok(report.issues.some(item => item.key === "daily_log_mismatches" && item.count >= 1));
  assert.ok(report.counts.find(item => item.key === "attempts")?.expected === store.snapshot.attempts.length - 1);
});

function modelResponse(request, tagsFor) {
  const prompt = JSON.parse(request.body).messages[0].content;
  const items = JSON.parse(prompt.split("待分类题目 ").pop());
  const rows = items.map(({ id }, index) => ({ id, ...tagsFor(index) })).reverse();
  return { status: 200, json: { choices: [{ message: { content: JSON.stringify(rows) } }] } };
}

async function aiFixture(count = 3) {
  const { store, files, open, settings } = await memoryVault();
  const items = Array.from({ length: count }, (_, i) => ({
    ...question, order: i + 1, stem: `She ___ here today ${i}.`, tags: ["未分类"], student_answer: "",
  }));
  const { paper } = await store.importPaper("自动整理", [...items, { ...question, order: count + 1 }]);
  const connection = { model: "sample", endpoint: "http://127.0.0.1:11434/v1", automatic: true, secretId: "test-id" };
  const app = { loadLocalStorage: () => connection, secretStorage: { getSecret: () => "test-value" } };
  const notices = [];
  const analysis = new TopicAnalysis(app, store, (_, message) => notices.push(message));
  return { store, files, open, paper, connection, notices, analysis, settings };
}

test("本机和 HTTPS 模型地址归一，密钥单独读取，连接信息按设备保存", () => {
  assert.equal(completionUrl("https://example.org"), "https://example.org/v1/chat/completions");
  assert.equal(completionUrl("http://localhost:11434/v1/"), "http://localhost:11434/v1/chat/completions");
  assert.equal(completionUrl("https://example.org/api/chat/completions"), "https://example.org/api/chat/completions");
  for (const url of ["https://user:pass@example.org", "http://example.org", "https://example.org?token=x", "file:///bad"]) {
    assert.throws(() => completionUrl(url));
  }
  const connection = { model: "test", endpoint: "https://example.org/v1", secretId: "ref", automatic: true };
  let saved;
  const app = { saveLocalStorage: (_, data) => { saved = data; } };
  assert.throws(() => saveConnection(app, connection), /密钥/);
  saveConnection({ ...app, secretStorage: { getSecret: () => "test-value" } }, connection);
  assert.deepEqual(saved, connection);
});

test("导入后分批分析，明确答案自动入库，保留人工改标和待核对建议", async () => {
  const { store, files, open, paper, analysis, notices } = await aiFixture(21);
  const original = files.get(paper.path);
  const requests = [];
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  setResponder(async req => {
    requests.push(req);
    await wait;
    return modelResponse(req, index => ({ tags: ["英语/语法/时态"], confident: index !== 2 }));
  });
  const task = analysis.start(paper.id);
  await analysis.start(paper.id);
  assert.ok(analysis.status(paper.id, []).running);
  await store.updateKnowledge({ kind: "add", qids: [store.snapshot.questions[0].qid], path: "人工分类" });
  resume();
  await task;
  assert.equal(requests.length, 2);
  assert.equal(requests[0].headers.Authorization, "Bearer test-value");
  assert.doesNotMatch(requests[0].body, /test-value|student_answer|I ___ here\.|paper_id|attempt_id/);
  assert.match(notices[0], /已补全 19 题，1 题待核对/);
  const { snapshot } = await open();
  assert.deepEqual(snapshot.questions[0].tags, ["人工分类"]);
  assert.deepEqual(snapshot.questions[1].tags, ["英语/语法/时态"]);
  assert.deepEqual(snapshot.questions[2].tags, ["未分类"]);
  assert.deepEqual(snapshot.questions.at(-1).tags, ["语法"]);
  assert.equal(analysis.status(paper.id, snapshot.questions).suggestions.length, 1);
  assert.equal(files.get(paper.path), original);
  assert.equal(snapshot.attempts.length, 1);
});

test("后台自动整理可取消且不写入部分结果", async () => {
  const { store, open, paper, analysis, notices } = await aiFixture();
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  setResponder(async request => {
    await wait;
    return modelResponse(request, () => ({ tags: ["英语/语法"], confident: true }));
  });
  const task = analysis.start(paper.id);
  assert.ok(analysis.status(paper.id, []).running);
  analysis.cancel(paper.id);
  assert.equal(analysis.status(paper.id, []), null);
  resume();
  await task;
  assert.equal(store.snapshot.questions.some(question => question.tags.includes("英语/语法")), false);
  const { snapshot } = await open();
  assert.equal(snapshot.questions.some(question => question.tags.includes("英语/语法")), false);
  assert.equal(notices.length, 0);
});

test("自动整理分别提示需要核对的建议和未返回分类的题目", async () => {
  const { paper, analysis, notices } = await aiFixture();
  setResponder(req => modelResponse(req, index => ({ tags: index === 0 ? ["语法"] : [], confident: false })));
  await analysis.start(paper.id);
  assert.equal(notices[0], "1 题待核对，2 题需手动标注");
});

test("模型服务暂时不可用时提示重试，成功后清除错误", async () => {
  const { store, paper, analysis } = await aiFixture();
  setResponder(() => ({ status: 503 }));
  await analysis.start(paper.id);
  assert.match(analysis.status(paper.id, []).error, /暂时不可用.*503.*重试/);
  setResponder(req => modelResponse(req, () => ({ tags: ["语法"], confident: false })));
  await analysis.start(paper.id, true);
  const job = analysis.status(paper.id, store.snapshot.questions);
  assert.equal(job.error, undefined);
  assert.equal(job.suggestions.length, 3);
});

test("自动整理默认关闭，后续批次失败不写入部分结果，可重试，失效请求停止", async () => {
  const { store, paper, analysis, notices, connection } = await aiFixture(21);
  const before = structuredClone(store.snapshot);
  let calls = 0;
  setResponder(req => {
    calls++;
    if (calls === 2) return { status: 429 };
    return modelResponse(req, () => ({ tags: ["英语/语法"], confident: true }));
  });
  connection.automatic = false;
  await analysis.start(paper.id);
  assert.equal(calls, 0);
  connection.automatic = true;
  await analysis.start(paper.id);
  assert.match(notices[0], /受限/);
  assert.deepEqual(store.snapshot, before);
  const cancelled = analysis.start(paper.id);
  analysis.clear();
  await cancelled;
  assert.deepEqual(store.snapshot, before);
  const changed = analysis.start(paper.id);
  connection.model = "other";
  await changed;
  assert.deepEqual(store.snapshot, before);
  await analysis.start(paper.id, true);
  assert.equal(analysis.status(paper.id, []).saved, 21);
  assert.equal(store.snapshot.questions.filter(q => q.tags.includes("未分类")).length, 0);
});

test("后台请求返回时数据目录切换，整批作废且不向新库写入", async () => {
  const { store, files, settings, analysis, paper, notices } = await aiFixture();
  const before = structuredClone(store.snapshot);
  const original = new Map(files);
  setResponder(request => {
    settings.dataFolder = "another";
    return modelResponse(request, () => ({ tags: ["英语/语法"], confident: true }));
  });
  await analysis.start(paper.id);
  assert.deepEqual(store.snapshot, before);
  assert.deepEqual(files, original);
  assert.deepEqual(notices, []);
});

test("i18n 三语字典完整、占位符一致且不含禁用装饰符号", () => {
  const placeholders = (text) => [...new Set((text.match(/\{[a-zA-Z0-9_]+\}/g) || []))].sort();
  const forbidden = /[·↔✓✗→]/;
  const entries = Object.entries(MESSAGES);
  assert.ok(entries.length >= 1000, `Expected full trilingual dictionary, got ${entries.length} keys`);
  for (const [zh, value] of entries) {
    assert.equal(typeof value.en, "string", `Missing en translation for: ${zh}`);
    assert.equal(typeof value.ko, "string", `Missing ko translation for: ${zh}`);
    if (zh.trim().length > 1) {
      assert.ok(value.en.trim(), `Empty en translation for: ${zh}`);
      assert.ok(value.ko.trim(), `Empty ko translation for: ${zh}`);
    }
    assert.deepEqual(placeholders(value.en), placeholders(zh), `en placeholder mismatch for: ${zh}`);
    assert.deepEqual(placeholders(value.ko), placeholders(zh), `ko placeholder mismatch for: ${zh}`);
    assert.equal(forbidden.test(value.en), false, `Forbidden symbol in en for: ${zh}`);
    assert.equal(forbidden.test(value.ko), false, `Forbidden symbol in ko for: ${zh}`);
  }
  try {
    setLocaleForTest("en");
    assert.equal(t("保存目录"), "Save folders");
    setLocaleForTest("ko");
    assert.equal(t("保存目录"), "폴더 저장");
    setLocaleForTest("zh");
    assert.equal(t("保存目录"), "保存目录");
  } finally {
    setLocaleForTest(null);
  }
});

test("三语 Markdown 原卷解析与重练卷生成回读往返一致", async () => {
  const enMd = [
    "# Sample Paper",
    "## Q1 Verb",
    "She ___ to school.",
    "- A. go",
    "- B. goes",
    "> **Answer:** B",
    "> **Explanation:** Third person singular.",
    "#English/Grammar",
  ].join("\n");
  const koMd = [
    "# 샘플 시험지",
    "## Q1 동사",
    "He ___ home.",
    "- A. walk",
    "- B. walks",
    "> **정답:** B",
    "> **해설:** 3인칭 단수입니다.",
    "#영어/문법",
  ].join("\n");
  const parsedEn = parseBatchInput(enMd);
  assert.equal(parsedEn.format, "MARKDOWN");
  assert.equal(parsedEn.error, null);
  assert.equal(parsedEn.items.length, 1);
  assert.equal(parsedEn.items[0].answer, "B");
  assert.equal(parsedEn.items[0].explain, "Third person singular.");
  const parsedKo = parseBatchInput(koMd);
  assert.equal(parsedKo.format, "MARKDOWN");
  assert.equal(parsedKo.error, null);
  assert.equal(parsedKo.items.length, 1);
  assert.equal(parsedKo.items[0].answer, "B");
  assert.equal(parsedKo.items[0].explain, "3인칭 단수입니다.");

  try {
    for (const locale of ["zh", "en", "ko"]) {
      setLocaleForTest(locale);
      const { store, files } = await memoryVault();
      const { paper } = await store.importPaper("Unit 1", parsedEn.items);
      const created = await store.createPracticePackage(
        paper.title,
        store.snapshot.questions.map(q => ({ qid: q.qid, paperId: paper.id })),
        store.dataFolder,
      );
      const studentText = files.get(created.studentPath);
      assert.ok(studentText, `Missing generated student paper for ${locale}`);
      const filled = studentText.replace(/______/g, "B");
      const rows = practiceRows(store.snapshot, created);
      const readBack = readPracticeAnswers(filled, rows);
      assert.equal(readBack.get(created.items[0].qid), "B");
    }
  } finally {
    setLocaleForTest(null);
  }
});

test("removeDeletedPaper 保留两条作答历史", async () => {
  const { adapter, store, paper, open } = await withOneMistake();
  const { paper: b } = await store.importPaper("卷二", [{ ...question, stem: "B ___" }]);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.10.0");
  await adapter.remove(b.path);
  await store.removeDeletedPaper(b.path, b.id, "2.10.0");
  const re = await open();
  assert.equal(re.snapshot.attempts.length, 2);
  assert.equal((await re.listDeletedPapers()).length, 2);
});

test("removeDeletedPaper 写入失败时拒绝且不破坏既有数据", async () => {
  const { adapter, store, paper, open } = await withOneMistake();
  await adapter.remove(paper.path);
  const originalWrite = adapter.write.bind(adapter);
  adapter.write = async (path, ...rest) => {
    if (path.endsWith("pending-save.json.tmp")) throw new Error("write failed");
    return originalWrite(path, ...rest);
  };
  await assert.rejects(store.removeDeletedPaper(paper.path, paper.id, "2.10.0"));
  adapter.write = originalWrite;
  const re = await open();
  assert.equal(re.snapshot.papers.length, 1);
  assert.equal(re.snapshot.questions.length, 1);
  assert.equal(re.snapshot.attempts.length, 1);
  assert.equal((await re.listDeletedPapers()).length, 0);
});

test("删除含已答对/已掌握/已归档时间戳卡片的原卷后，删除恢复登记校验有效且可正常恢复", async () => {
  const { adapter, store, paper } = await withOneMistake();
  const qid = store.snapshot.questions[0].qid;
  await store.markMastered(qid, store.revision);
  await store.setCardArchived(qid, true, store.revision);
  assert.ok(store.snapshot.cards[0].cleared_at);
  assert.ok(store.snapshot.cards[0].mastered_at);
  assert.ok(store.snapshot.cards[0].archived_at);

  const originalMarkdown = await adapter.read(paper.path);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.10.0");
  await adapter.write(paper.path, originalMarkdown);
  const [entry] = await store.listDeletedPapers();
  assert.ok(entry, "Expected deletion record to be listed");
  assert.equal(entry.plan.valid, true, `Unexpected invalid plan: ${entry.plan.error}`);

  const restored = await store.restoreDeletedPaper(entry);
  assert.equal(restored.paper, 1);
  assert.equal(restored.cards, 1);
  assert.equal(store.snapshot.cards[0].status, "archived");
});

test("主观题按类型限制导入、判分与重练包", async () => {
  const { store } = await memoryVault();
  const sub = { ...question, type: "subjective", stem: "求电阻", answer: "6Ω/6欧姆", student_answer: "电阻为6Ω" };
  const { paper } = await store.importPaper("主观混合", [
    { ...sub, student_answer: "" },
    { ...question, order: 2, student_answer: "" },
  ]);
  const items = store.snapshot.questions.map((q) => ({ qid: q.qid, paperId: paper.id }));
  const qid = store.snapshot.questions[0].qid;
  await assert.rejects(store.judge(qid, paper.id, false, "6欧姆", "auto"));
  await assert.rejects(store.createPracticePackage("纯主观", items.slice(0, 1), store.dataFolder));
  const pack = await store.createPracticePackage("混合", items, store.dataFolder);
  assert.equal(pack.items.length, 1);
  await store.judge(qid, paper.id, true, "6欧姆", "manual_mark");
});

const pendingSub = overrides => ({ ...question, order: 1, type: "subjective", stem: "求电阻", answer: "6Ω", student_answer: "约6Ω", ...overrides });

test("主观题待评导入与人工评定：评错建卡记因，评对不建卡，重复评定拒绝", async () => {
  const { store } = await memoryVault();
  const result = await store.importPaper("混合卷", [
    pendingSub({ tags: ["物理", "错因/粗心"] }),
    { ...question, order: 2, student_answer: "" },
  ]);
  assert.equal(result.pending, 1);
  assert.equal(store.snapshot.attempts.length, 0);
  assert.equal(store.snapshot.cards.length, 0);
  assert.deepEqual(store.snapshot.daily_log ?? {}, {});
  const pending = openPendingReviews(store.snapshot);
  assert.equal(pending.length, 1);
  const [row] = pending;
  assert.deepEqual([row.qid, row.student_answer, row.causes], [store.snapshot.questions[0].qid, "约6Ω", ["粗心"]]);
  await store.gradePending(row.attempt_id, false);
  assert.equal(store.snapshot.attempts.length, 1);
  const attempt = store.snapshot.attempts[0];
  assert.equal(attempt.attempt_id, row.attempt_id);
  assert.equal(attempt.timestamp, row.timestamp);
  assert.equal(attempt.judge_mode, "manual_mark");
  assert.equal(attempt.scene, "first_attempt");
  assert.equal(openPendingReviews(store.snapshot).length, 0);
  assert.equal(store.snapshot.cards.length, 1);
  assert.deepEqual(store.snapshot.knowledge.causes[row.attempt_id], ["粗心"]);
  await assert.rejects(store.gradePending(row.attempt_id, true));

  const again = await memoryVault();
  await again.store.importPaper("评对卷", [pendingSub({ stem: "求电容", answer: "1F", student_answer: "约1F" })]);
  const [pending2] = openPendingReviews(again.store.snapshot);
  await again.store.gradePending(pending2.attempt_id, true);
  assert.equal(again.store.snapshot.cards.length, 0);
});

test("已有更晚作答时人工评定只补历史不改卡", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷A", [pendingSub()]);
  const qid = store.snapshot.questions[0].qid;
  const [pending] = openPendingReviews(store.snapshot);
  await store.importPaper("卷B", [{ ...question, order: 1, stem: "求电阻", answer: "6Ω" }]);
  const paperB = store.snapshot.papers.find(p => p.title === "卷B");
  await new Promise(resolve => setTimeout(resolve, 5));
  await store.judge(qid, paperB.id, false, "6Ω", "manual_mark");
  const cardBefore = structuredClone(store.snapshot.cards[0]);
  const attemptsBefore = store.snapshot.attempts.length;
  await store.gradePending(pending.attempt_id, false);
  assert.equal(store.snapshot.attempts.length, attemptsBefore + 1);
  assert.equal(store.snapshot.attempts.at(-1).timestamp, pending.timestamp);
  assert.equal(store.snapshot.cards.length, 1);
  assert.deepEqual(store.snapshot.cards[0], cardBefore);
  const report = await store.reconcile();
  assert.ok(!report.issues.some(issue => issue.key === "schedule_mismatches" && issue.count > 0));
});

test("多窗口下待评同步与并发评定拒绝", async () => {
  const { open, store } = await memoryVault();
  await store.importPaper("卷A", [pendingSub()]);
  const other = await open();
  await other.importPaper("卷B", [pendingSub({ stem: "求电容", answer: "1F", student_answer: "约1F" })]);
  const [pending] = openPendingReviews(store.snapshot);
  await store.gradePending(pending.attempt_id, true);
  const reloaded = await open();
  const reloadedPending = openPendingReviews(reloaded.snapshot);
  assert.strictEqual(reloadedPending.length, 1);
  assert.strictEqual(reloadedPending[0].student_answer, "约1F");
  await assert.rejects(() => other.gradePending(pending.attempt_id, true));
  const final = await open();
  assert.strictEqual(final.snapshot.attempts.length, 1);
});

test("删卷后备份仍包含待评", async () => {
  const { adapter, store } = await memoryVault();
  await store.importPaper("卷A", [pendingSub()]);
  const [pending] = openPendingReviews(store.snapshot);
  const paper = store.snapshot.papers.find(p => p.id === pending.paper_id);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.7.1");
  const envelope = await store.createBackup();
  assert.ok(envelope.data.pending_reviews.some(item => item.attempt_id === pending.attempt_id));
});

test("删卷隐藏待评且记录保留，恢复后重现", async () => {
  const { adapter, open, store } = await memoryVault();
  const { paper } = await store.importPaper("待评卷", [pendingSub()]);
  assert.equal(openPendingReviews(store.snapshot).length, 1);
  const raw = await adapter.read(store.path("pending_reviews.json"));
  const source = await adapter.read(paper.path);
  await adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.7.1");
  assert.equal(openPendingReviews(store.snapshot).length, 0);
  assert.equal(await adapter.read(store.path("pending_reviews.json")), raw);
  const reloaded = await open();
  assert.equal(openPendingReviews(reloaded.snapshot).length, 0);
  const [entry] = await reloaded.listDeletedPapers();
  await adapter.write(paper.path, source);
  const restored = await reloaded.restoreDeletedPaper(entry);
  assert.ok(restored.questions >= 1);
  assert.equal(openPendingReviews(reloaded.snapshot).length, 1);
});

test("撤销导入删除本次待评，任一已评定则撤销预检失败", async () => {
  const first = await memoryVault();
  const imported = await first.store.importPaper("撤销卷", [pendingSub()]);
  assert.equal(imported.pending, 1);
  const [record] = await first.store.listImportUndos();
  assert.equal(record.plan.valid, true, record.plan.error);
  await first.store.undoImport(record);
  assert.equal(openPendingReviews(first.store.snapshot).length, 0);
  assert.equal(first.store.snapshot.cards.length, 0);

  const second = await memoryVault();
  await second.store.importPaper("撤销卷二", [pendingSub({ stem: "求电容", answer: "1F", student_answer: "约1F" })]);
  const [pending] = openPendingReviews(second.store.snapshot);
  await second.store.gradePending(pending.attempt_id, true);
  const [record2] = await second.store.listImportUndos();
  assert.equal(record2.plan.valid, false);
  await assert.rejects(second.store.undoImport(record2));
});

test("待评随备份往返：导出为版本 2，旧备份缺字段解析为空且旧库可加载", async () => {
  const { store, adapter } = await memoryVault();
  assert.equal(await adapter.exists(store.path("pending_reviews.json")), true);
  await store.importPaper("待评卷", [pendingSub()]);
  const backup = JSON.parse(JSON.stringify(await store.createBackup()));
  assert.equal(backup.format_version, 2);
  assert.equal(backup.data.pending_reviews.length, 1);

  const target = await memoryVault();
  await target.store.importBackup(JSON.stringify(backup));
  const [pending] = openPendingReviews(target.store.snapshot);
  await target.store.gradePending(pending.attempt_id, true);
  assert.equal(target.store.snapshot.attempts.length, 1);

  delete backup.data.pending_reviews;
  backup.format_version = 1;
  const legacy = await memoryVault();
  await legacy.store.importBackup(JSON.stringify(backup));
  assert.deepEqual(legacy.store.snapshot.pending_reviews, []);
  assert.equal(openPendingReviews(legacy.store.snapshot).length, 0);
});

test("旧库缺 pending_reviews.json 可加载", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("待评卷", [pendingSub()]);
  const pendingPath = store.path("pending_reviews.json");
  await adapter.remove(pendingPath);
  const reloaded = await open();
  assert.deepEqual(reloaded.snapshot.pending_reviews, []);
  assert.equal(openPendingReviews(reloaded.snapshot).length, 0);
  assert.equal(await adapter.exists(pendingPath), true);
});

test("评定写入中断后重新加载恢复最终一致", async () => {
  const probe = await memoryVault();
  await probe.store.importPaper("待评卷", [pendingSub()]);
  const hooks = ["write", "append", "rename"];
  const orig = Object.fromEntries(hooks.map(k => [k, probe.adapter[k]]));
  let n = 0;
  for (const k of hooks) probe.adapter[k] = async (...args) => { n++; return orig[k](...args); };
  const [probePending] = openPendingReviews(probe.store.snapshot);
  await probe.store.gradePending(probePending.attempt_id, true);
  for (const k of hooks) probe.adapter[k] = orig[k];
  assert.ok(n >= 1);

  for (let i = 0; i < n; i++) {
    const { adapter, open, store } = await memoryVault();
    await store.importPaper("待评卷", [pendingSub()]);
    const [pending] = openPendingReviews(store.snapshot);
    const patched = Object.fromEntries(hooks.map(k => [k, adapter[k]]));
    let call = 0;
    for (const k of hooks) adapter[k] = async (...args) => {
      if (call++ === i) throw new Error("写入中断");
      return patched[k](...args);
    };
    await store.gradePending(pending.attempt_id, true).catch(() => {});
    for (const k of hooks) adapter[k] = patched[k];
    const recovered = await open();
    const attempts = recovered.snapshot.attempts.length;
    const stillPending = openPendingReviews(recovered.snapshot).length;
    assert.ok(attempts <= 1);
    assert.ok(stillPending <= 1);
    if (attempts === 1) {
      assert.equal(stillPending, 0);
    } else {
      assert.equal(attempts, 0);
      assert.equal(stillPending, 1);
      await recovered.gradePending(pending.attempt_id, true);
      assert.equal(recovered.snapshot.attempts.length, 1);
      assert.equal(openPendingReviews(recovered.snapshot).length, 0);
    }
  }
});

test("题库与复盘库统一支持按 #题号 和 第 N 题 搜索", async () => {
  const { store } = await withOneMistake();
  const q = store.snapshot.questions[0];
  assert.equal(filterQueueRows(store.snapshot, "review", "all", `#${q.question_no}`).length, 1);
  assert.equal(filterQueueRows(store.snapshot, "review", "all", "第 1 题").length, 1);
  assert.equal(matchesQuestionSearch(store.snapshot, q, `#${q.question_no}`, { numbers: ["第 1 题"] }), true);
  assert.equal(matchesQuestionSearch(store.snapshot, q, "第 1 题", { numbers: [`#${q.question_no}`, "第 1 题"] }), true);
});

test("全局统一分页固定每页 10 条、单页隐藏、多页渲染标准页码按钮且无每页条数文案", () => {
  const items = Array.from({ length: 100 }, (_, i) => i + 1);
  const single = paginate(items.slice(0, 8), { page: 0, size: 0 });
  assert.equal(single.size, DEFAULT_PAGE_SIZE);
  assert.equal(single.pages, 1);
  assert.equal(pagerHtml("data-p", single), "");

  const state = { page: 4, size: 0 };
  const multi = paginate(items, state);
  assert.equal(multi.pages, 10);
  assert.deepEqual(pageTokens(0, 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(pageTokens(4, 10), [0, "ellipsis", 3, 4, 5, "ellipsis", 9]);
  const html = pagerHtml("data-p", multi);
  assert.ok(html.includes('data-p="4" aria-current="page">5<'));
  assert.ok(html.includes('mn-pager-ellipsis'));
  assert.equal(html.includes("每页"), false);
});

test("主观自评题解析与 Markdown 图片安全渲染", () => {
  const parsed = parseBatchInput(JSON.stringify([{
    stem: "如图 ![[circuit.png]] 与 ![diagram](assets/fig1.png)，求总电阻 <script>x</script>",
    options: [],
    type: "subjective",
    answer: "第一步先算并联电阻，第二步加上串联电阻得到 R = 6Ω。",
    explain: "注意并联公式 ![formula](assets/f.png)",
    tags: ["物理/电路"],
  }]));
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].type, "subjective");

  const html = renderRichText(parsed.items[0].stem);
  assert.ok(html.includes('data-mn-img-src="circuit.png"'));
  assert.ok(html.includes('data-mn-img-src="assets/fig1.png"'));
  assert.equal(html.includes("<script>"), false);
  assert.ok(html.includes("&lt;script&gt;"));
  const sizedHtml = renderRichText("![[img.png|200x100]]");
  assert.ok(sizedHtml.includes('width="200"'));
  assert.ok(sizedHtml.includes('height="100"'));
});

test("知识点 AI 讲解总结构造 Prompt 与安全追加到笔记", async () => {
  const { store } = await withOneMistake();
  const state = JSON.parse(JSON.stringify(store.snapshot));
  state.questions[0].stem = state.questions[0].stem + " ![[img/wiki.png]]";
  state.questions.push({ ...state.questions[0], qid: state.questions[0].qid + "-b", stem: "未答题干", student_answer: "" });
  const { prompt, questionCount } = buildTopicGuidePrompt(state, "语法", "zh");
  assert.equal(questionCount, 1);
  assert.ok(prompt.includes("Topic: 语法"));
  assert.ok(prompt.includes("I ___ here."));
  assert.equal(prompt.includes("My wrong answer"), false);
  assert.equal(prompt.includes("Recorded causes"), false);
  assert.equal(prompt.includes("img/wiki.png"), false);
  assert.equal(prompt.includes("未答题干"), false);

  const emptyState = { ...state, attempts: [] };
  assert.equal(buildTopicGuidePrompt(emptyState, "语法", "zh").questionCount, 0);

  const original = "# 语法\n\n用户自己写的笔记";
  const merged = appendGuideToNote(original, "1. 核心概念\n2. 避坑总结", "2027-01-01");
  assert.ok(merged.startsWith(original));
  assert.ok(merged.includes("## AI 错题讲解与避坑总结（2027-01-01）"));
  assert.ok(merged.includes("1. 核心概念"));
  assert.equal(appendGuideToNote(merged, "1. 核心概念\n2. 避坑总结", "2027-01-02"), merged);

  const rich = [
    "# 语法",
    "",
    "## 用户手写原文",
    "",
    "```",
    "## 代码围栏内的井号标题",
    "```",
    "",
    "### 子标题一",
    "正文一",
    "### 子标题二",
    "正文二",
  ].join("\n");
  const guideA = "1. 核心概念\n### 细节展开\n2. 避坑总结";
  const richMerged = appendGuideToNote(rich, guideA, "2027-01-01");
  assert.ok(richMerged.startsWith(rich));
  assert.ok(richMerged.includes("## 用户手写原文"));
  assert.ok(richMerged.includes("## 代码围栏内的井号标题"));
  assert.ok(richMerged.includes("### 子标题一"));
  assert.ok(richMerged.includes("### 子标题二"));
  assert.ok(richMerged.includes("## AI 错题讲解与避坑总结（2027-01-01）"));
  assert.equal(appendGuideToNote(richMerged, guideA, "2027-01-02"), richMerged);
  const richMerged2 = appendGuideToNote(richMerged, "3. 不同日期的全新讲解", "2027-01-03");
  assert.ok(richMerged2.includes("3. 不同日期的全新讲解"));
  assert.ok(richMerged2.includes("## AI 错题讲解与避坑总结（2027-01-03）"));

  const capState = JSON.parse(JSON.stringify(store.snapshot));
  capState.questions = [];
  capState.attempts = [];
  for (let i = 0; i < 15; i += 1) {
    capState.questions.push({ ...state.questions[0], qid: "cap-" + i, stem: "题干 " + i, student_answer: "错答 " + i });
    capState.attempts.push({ qid: "cap-" + i, is_correct: false, user_answer: "错答 " + i });
  }
  assert.equal(buildTopicGuidePrompt(capState, "语法", "zh").questionCount, 12);
});

test("题目详情打开原卷文件时按题号定位，原卷缺失时报错", async () => {
  const { adapter, app, store } = await memoryVault();
  const { paper } = await store.importPaper("卷一", [question]);
  const qid = store.snapshot.questions[0].qid;
  const headings = ["题目", "Q10 另一题", "Q1 填空"].map((heading, line) => ({ heading, position: { start: { line } } }));
  const { getFileCache } = app.metadataCache;
  app.metadataCache.getFileCache = file => ({ ...getFileCache(file), headings });
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async (file, state) => opened.push([file.path, state]) }) };

  await openOriginalQuestion(app, store.snapshot, paper.id, qid);
  assert.deepEqual(opened, [[paper.path, { eState: { line: 2 } }]]);

  await adapter.remove(paper.path);
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid), /身份/);
  assert.equal(opened.length, 1);

  await adapter.write("papers/手写.md", "## Q1 填空\nShe ___ home.\n> **答案：** went\n");
  const handwritten = await store.importPaper("手写", parseBatchInput(await adapter.read("papers/手写.md")).items, "papers/手写.md");
  await adapter.write("papers/手写.md", "## Q1 填空\nShe ___ home late.\n> **答案：** went\n");
  const editedQid = store.snapshot.paper_links.find(link => link.paper_id === handwritten.paper.id).qid;
  await assert.rejects(openOriginalQuestion(app, store.snapshot, handwritten.paper.id, editedQid), /核对/);
  assert.equal(opened.length, 1);
  await openOriginalQuestion(app, store.snapshot, handwritten.paper.id, editedQid, async () => true);
  assert.equal(opened.at(-1)[0], "papers/手写.md");
});

const identityQuestion = (stem, answer, studentAnswer = "", order = 1) => ({
  order, type: "fill_blank", stem, answer, student_answer: studentAnswer, options: [], tags: [], explain: "",
});

test("题干仅差符号的两题各自入库，按各自标答判分且 qid 不同", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷A", [identityQuestion("y = x", "x", "x")]);
  await vault.store.importPaper("卷B", [identityQuestion("y = -x", "-x", "x")]);
  const snapshot = vault.store.snapshot;
  assert.equal(snapshot.questions.length, 2);
  const [qx, qneg] = snapshot.questions;
  assert.notEqual(qx.qid, qneg.qid);
  assert.equal(qx.answer, "x");
  assert.equal(qneg.answer, "-x");
  const attemptOf = qid => snapshot.attempts.find(a => a.qid === qid);
  assert.equal(attemptOf(qx.qid).is_correct, true);
  assert.equal(attemptOf(qneg.qid).is_correct, false);
});

test("同一卷内两题都入库，paper_links 各指向自己的题", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷C", [
    identityQuestion("y = x", "x", "x", 1),
    identityQuestion("y = -x", "-x", "-x", 2),
  ]);
  const snapshot = vault.store.snapshot;
  assert.equal(snapshot.questions.length, 2);
  assert.equal(snapshot.paper_links.length, 2);
  const answerOf = qid => snapshot.questions.find(q => q.qid === qid).answer;
  assert.equal(new Set(snapshot.paper_links.map(link => link.qid)).size, 2);
  assert.deepEqual(snapshot.paper_links.map(link => answerOf(link.qid)).sort(), ["-x", "x"]);
});

test("删掉第一卷后导入变体题得到新 qid，旧流水保留且新题有 1 条流水", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷A", [identityQuestion("y = x", "x", "x")]);
  const oldQid = vault.store.snapshot.questions[0].qid;
  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id);
  assert.equal(vault.store.snapshot.questions.length, 0);
  await vault.store.importPaper("卷B", [identityQuestion("y = -x", "-x", "-x")]);
  const snapshot = vault.store.snapshot;
  assert.equal(snapshot.questions.length, 1);
  const newQid = snapshot.questions[0].qid;
  assert.notEqual(newQid, oldQid);
  assert.equal(snapshot.attempts.length, 2);
  const oldAttempts = snapshot.attempts.filter(a => a.qid === oldQid);
  const newAttempts = snapshot.attempts.filter(a => a.qid === newQid);
  assert.equal(oldAttempts.length, 1);
  assert.equal(newAttempts.length, 1);
});

test("删卷后导入完全相同的题仍复用原 qid", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷A", [identityQuestion("y = x", "x", "x")]);
  const oldQid = vault.store.snapshot.questions[0].qid;
  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id);
  assert.equal(vault.store.snapshot.questions.length, 0);
  await vault.store.importPaper("卷B", [identityQuestion("y = x", "x", "x")]);
  const snapshot = vault.store.snapshot;
  assert.equal(snapshot.questions.length, 1);
  assert.equal(snapshot.questions[0].qid, oldQid);
});

test("撤销导入后再导入相邻题，新题 qid 不出现在旧流水", async () => {
  const { adapter, store, open } = await withOneMistake();
  const first = await store.importPaper("撤销卷A", [identityQuestion("y = x", "x", "x")]);
  assert.equal(first.added, 1);
  const oldQid = store.snapshot.questions.find(q => q.stem === "y = x").qid;
  const listed = await store.listImportUndos();
  await store.undoImport(listed.at(-1));
  const reopened = await open();
  const second = await reopened.importPaper("撤销卷B", [identityQuestion("y = -x", "-x", "-x")]);
  assert.equal(second.added, 1);
  const newQid = reopened.snapshot.questions.find(q => q.stem === "y = -x").qid;
  const oldFlowQids = reopened.snapshot.attempts.map(a => a.qid);
  if (reopened.snapshot.questions.some(q => q.qid === oldQid)) {
    assert.equal(oldFlowQids.includes(newQid), false);
  }
  assert.notEqual(newQid, oldQid);
});

const singleChoiceQuestion = (stem, answer, options, order) => ({
  order,
  type: "single_choice",
  stem,
  answer,
  student_answer: "",
  options,
  tags: [],
  explain: ""
});

test("题干相同、选项顺序不同的两题都入库且 qid 不同", async () => {
  const { store } = await withOneMistake();
  const before = store.snapshot.questions.length;
  const result = await store.importPaper("同干异序卷", [
    singleChoiceQuestion("下面哪个是问号", "A", ["？", "。"], 1),
    singleChoiceQuestion("下面哪个是问号", "A", ["。", "？"], 2),
  ]);
  assert.equal(result.added, 2);
  assert.equal(result.skipped, 0);
  const qids = store.snapshot.questions.slice(before).map(q => q.qid);
  assert.equal(new Set(qids).size, 2);
});

test("手写 Markdown 原卷经 importPaper 导入后两题都在", async () => {
  const { adapter, store } = await withOneMistake();
  const content = "## Q1 题\ny = x\n> **答案：** 1\n\n## Q2 题\ny = -x\n> **答案：** -1\n";
  const path = "手写/卷.md";
  await adapter.write(path, content);
  const parsed = parseBatchInput(content);
  // 无空格、无选项、非 word 简答，类型无法推断，必须先人工指定
  for (const item of parsed.items) assert.equal(item.type_unresolved, true);
  const items = parsed.items.map(item => ({ ...item, type: "fill_blank", type_unresolved: false }));
  const result = await store.importPaper("手写卷", items, path);
  assert.equal(result.added, 2);
  const stems = store.snapshot.questions.map(q => q.stem);
  assert.ok(stems.includes("y = x"));
  assert.ok(stems.includes("y = -x"));
});

// ---------- 回归测试（修复前应失败） ----------

const journalFile = store => store.path("pending-save.json");
const journalTmp = store => store.path("pending-save.json.tmp");

const subjectiveOnly = (title, overrides = {}) => [{ ...pendingSub({ tags: ["物理", "错因/粗心"], ...overrides }) }];

async function stateSnapshot(ctx, store) {
  const undos = await store.listImportUndos();
  return JSON.stringify({
    papers: store.snapshot.papers.map(item => item.id).sort(),
    questions: store.snapshot.questions.map(item => item.qid).sort(),
    // PendingReview 和 Attempt 以 attempt_id 标识记录
    pending: store.snapshot.pending_reviews.map(item => item.attempt_id).sort(),
    attempts: store.snapshot.attempts.map(item => item.attempt_id).sort(),
    undos: undos.map(item => item.source_path).sort(),
    files: [...ctx.files.entries()].filter(([path]) => path.endsWith(".md")).sort(),
  });
}

test("R01a: 同一适配器上两个并发打开的库先后导入，互不覆盖", async () => {
  for (const order of [["甲卷", "乙卷"], ["乙卷", "甲卷"]]) {
    const { adapter, files, open, store: first } = await memoryVault();
    const second = await open();
    for (const [index, title] of order.entries()) {
      const target = index === 0 ? first : second;
      await target.importPaper(title, subjectiveOnly(title, { stem: "求电阻" + title }));
    }
    const reopened = await open();
    assert.equal(reopened.snapshot.papers.length, 2);
    assert.equal(reopened.snapshot.questions.length, 2);
    assert.equal(reopened.snapshot.pending_reviews.length, 2);
    for (const paper of reopened.snapshot.papers) {
      assert.equal(await adapter.exists(paper.path), true, paper.path);
      assert.equal(await adapter.exists(paper.nb_path), true, paper.nb_path);
    }
    assert.equal(await adapter.exists(journalFile(reopened)), false);
  }
});

test("R01b: 写日志临时文件期间外部改动 questions.json，必须拒绝且不覆盖外部内容", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("占位卷", [{ ...question, order: 1 }]);
  const before = await adapter.read(store.path("questions.json"));
  const parsed = JSON.parse(before);
  parsed.push({ ...parsed[0], qid: parsed[0].qid + "_外部" });
  const external = JSON.stringify(parsed, null, 2) + "\n";
  const originalWrite = adapter.write;
  adapter.write = async (path, text) => {
    if (path === journalTmp(store)) await originalWrite(store.path("questions.json"), external);
    return originalWrite(path, text);
  };
  await assert.rejects(store.importPaper("冲突卷", subjectiveOnly("冲突卷")));
  adapter.write = originalWrite;
  assert.equal(await adapter.exists(journalFile(store)), false);
  assert.equal(await adapter.read(store.path("questions.json")), external);
});

test("R01c: 写日志临时文件期间出现外来日志，拒绝且不覆盖外来内容", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("占位卷", [{ ...question, order: 1 }]);
  const foreign = "{\n  \"foreign\": true\n}\n";
  const originalWrite = adapter.write;
  adapter.write = async (path, text) => {
    if (path === journalTmp(store)) await originalWrite(journalFile(store), foreign);
    return originalWrite(path, text);
  };
  await assert.rejects(store.importPaper("冲突卷", subjectiveOnly("冲突卷")));
  adapter.write = originalWrite;
  assert.equal(await adapter.read(journalFile(store)), foreign);
});

test("R01d: 撤销记录过期（他人再次自动评定）时拒绝撤销，库保持完整", async () => {
  const { adapter, open, store } = await memoryVault();
  const imported = await store.importPaper("过期卷", [{ ...question, order: 1 }]);
  const listed = await store.listImportUndos();
  const record = listed.at(-1);
  const qid = store.snapshot.questions[0].qid;
  const other = await open();
  await other.judge(qid, imported.paper.id, false, "x", "auto");
  await assert.rejects(store.undoImport(record));
  const survived = await open();
  assert.equal(survived.snapshot.papers.some(item => item.id === imported.paper.id), true);
  assert.equal(survived.snapshot.questions.some(item => item.qid === qid), true);
  assert.equal(survived.snapshot.cards.some(item => item.qid === qid), true);
  assert.equal((await survived.listImportUndos()).some(item => item.source_path === record.source_path), true);
});

test("R01e: markMastered 携带过期 revision 必须拒绝", async () => {
  const { open, store } = await memoryVault();
  await store.importPaper("版本卷", [{ ...question, order: 1 }]);
  const qid = store.snapshot.questions[0].qid;
  const stale = store.stateRevision;
  const other = await open();
  await other.markMastered(qid);
  await assert.rejects(store.markMastered(qid, stale));
});

const mutatingNames = ["write", "append", "remove", "rename"];

async function setupUndoVault(kind) {
  const ctx = await memoryVault();
  let sourcePath = null;
  if (kind === "handwritten") {
    sourcePath = "手写卷.md";
    await ctx.adapter.write(sourcePath, "# 手写卷\n\n手写内容\n");
    await ctx.store.importPaper("手写卷", subjectiveOnly("手写卷"), sourcePath);
  } else {
    await ctx.store.importPaper("生成卷", subjectiveOnly("生成卷"));
  }
  return ctx;
}

test("R02: 撤销导入在任意一步崩溃后要么完整保留旧状态要么完整完成，绝无混合状态", async () => {
  let sawOld = false;
  let sawUndoneAfterCrash = false;
  for (const kind of ["generated", "handwritten"]) {
    for (let n = 1; n <= 80; n += 1) {
      const ctx = await setupUndoVault(kind);
      const { adapter, store } = ctx;
      const oldState = await stateSnapshot(ctx, store);
      const paper = store.snapshot.papers.at(-1);
      const sourceContent = kind === "handwritten" ? await adapter.read("手写卷.md") : null;
      const record = (await store.listImportUndos()).at(-1);
      const real = Object.fromEntries(mutatingNames.map(name => [name, adapter[name].bind(adapter)]));
      let count = 0;
      let injected = false;
      for (const name of mutatingNames) {
        adapter[name] = async (...args) => {
          count += 1;
          if (count >= n) {
            injected = true;
            throw new Error("模拟崩溃");
          }
          return real[name](...args);
        };
      }
      try {
        await store.undoImport(record);
      } catch {
        // 提交点之后允许正常完成
      }
      for (const name of mutatingNames) adapter[name] = real[name];
      const reopened = await ctx.open();
      const undoneOk = reopened.snapshot.papers.length === 0
        && reopened.snapshot.pending_reviews.length === 0
        && (await reopened.listImportUndos()).length === 0
        && (kind === "generated"
          ? !(await adapter.exists(paper.path)) && !(await adapter.exists(paper.nb_path))
          : (await adapter.read("手写卷.md")) === sourceContent && !(await adapter.exists(paper.nb_path)));
      assert.equal(await adapter.exists(journalFile(reopened)), false);
      if (!injected) {
        assert.equal(undoneOk, true, "无注入失败的运行必须处于完整撤销状态");
        break;
      }
      const state = await stateSnapshot(ctx, reopened);
      if (state === oldState) {
        sawOld = true;
      } else {
        assert.equal(undoneOk, true, `第 ${n} 步崩溃后出现混合状态`);
        sawUndoneAfterCrash = true;
      }
    }
  }
  assert.ok(sawOld, "矩阵中至少一次运行停留在旧状态");
  assert.ok(sawUndoneAfterCrash, "矩阵中至少一次注入崩溃的运行完成了撤销");
});

test("R02 放回: 崩溃发生在论文文件移走后、日志清理前，用户重写同内容文件必须保留", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("放回卷", subjectiveOnly("放回卷"));
  const paper = store.snapshot.papers.at(-1);
  const content = await adapter.read(paper.path);
  const record = (await store.listImportUndos()).at(-1);
  const real = Object.fromEntries(mutatingNames.map(name => [name, adapter[name].bind(adapter)]));
  let crashed = false;
  let reached = false;
  adapter.remove = async path => {
    const result = await real.remove(path);
    if (path === paper.path) {
      reached = true;
      crashed = true;
    }
    return result;
  };
  adapter.rename = async (from, to) => {
    const result = await real.rename(from, to);
    if (from === paper.path) {
      reached = true;
      crashed = true;
    }
    return result;
  };
  for (const name of ["write", "append"]) {
    adapter[name] = async (...args) => {
      if (crashed) throw new Error("模拟崩溃");
      return real[name](...args);
    };
  }
  try {
    await store.undoImport(record);
  } catch {
    // 提交点之后允许正常完成
  }
  for (const name of mutatingNames) adapter[name] = real[name];
  assert.equal(reached, true, "必须命中移除或移走论文文件的崩溃点");
  await adapter.write(paper.path, content);
  const reopened = await open();
  assert.equal(await adapter.exists(paper.path), true);
  assert.equal(await adapter.read(paper.path), content);
});

async function importRoundTrip(action) {
  const { open, store } = await memoryVault();
  const first = await store.importPaper("卷A", subjectiveOnly("卷A"));
  const review = store.snapshot.pending_reviews[0];
  await store.gradePending(review.attempt_id, false);
  const qid = store.snapshot.questions[0].qid;
  if (action === "mastered") await store.markMastered(qid);
  else if (action === "archived") await store.setCardArchived(qid, true);
  else await store.judge(qid, first.paper.id, true, "6Ω", "manual_mark");
  // 卷 B 复用同一题干以触发复用
  await store.importPaper("卷B", subjectiveOnly("卷B"));
  const listed = await store.listImportUndos();
  assert.equal(listed.length, 2);
  await store.importPaper("卷C", subjectiveOnly("卷C", { stem: "求电阻三" }));
  assert.equal(store.snapshot.papers.length, 3);
}

test("R04: 已掌握卡片的时间戳在导入登记往返后仍可用", async () => {
  await importRoundTrip("mastered");
});

test("R04: 已归档卡片的时间戳在导入登记往返后仍可用", async () => {
  await importRoundTrip("archived");
});

test("R04: 判对清除的卡片在导入登记往返后仍可用", async () => {
  await importRoundTrip("judged");
});

test("兼容: 无 version 的手写日志在加载时仍被恢复", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("日志卷", [{ ...question, order: 1 }]);
  const attemptsPath = store.path("attempts.jsonl");
  const prefix = await adapter.read(attemptsPath);
  const copied = JSON.parse(prefix.trimEnd().split("\n").at(-1));
  copied.attempt_id = copied.attempt_id + "_手写";
  const journal = {
    writes: {},
    before: {},
    notebooks: [],
    append: { name: "attempts", offset: prefix.length, prefixHash: hash16(prefix), text: JSON.stringify(copied) + "\n" },
  };
  await adapter.write(journalFile(store), JSON.stringify(journal, null, 2));
  const reopened = await open();
  assert.equal(await adapter.exists(journalFile(reopened)), false);
  const restored = await adapter.read(attemptsPath);
  assert.equal(restored.startsWith(prefix), true);
  assert.equal(restored.includes(copied.attempt_id), true);
});

test("权威: version 2 伪造文件动作且无匹配登记记录时加载拒绝并保留文件", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("占位卷", subjectiveOnly("占位卷"));
  const userPath = "papers/用户笔记.md";
  const userContent = "# 用户笔记\n";
  await adapter.write(userPath, userContent);
  const journal = {
    version: 2,
    writes: {},
    before: {},
    notebooks: [],
    appends: [],
    extras: [],
    files: [{ path: userPath, before: hash16(userContent), content: null }],
    importId: "forged",
  };
  await adapter.write(journalFile(store), JSON.stringify(journal, null, 2));
  await assert.rejects(open());
  assert.equal(await adapter.read(userPath), userContent);
});

test("R02: 撤销导入草稿卷在任意一步崩溃后要么完整保留旧状态要么完整完成，草稿原文必须被恢复", async () => {
  let sawOld = false;
  let sawUndoneAfterCrash = false;
  for (let n = 1; n <= 80; n += 1) {
    const ctx = await memoryVault();
    const { adapter, store } = ctx;
    const file = await store.createPaperDraft("草稿卷");
    const draftContent = await adapter.read(file.path);
    await store.importPaper("草稿卷", subjectiveOnly("草稿卷"), file.path);
    const paper = store.snapshot.papers.at(-1);
    const oldState = await stateSnapshot(ctx, store);
    const record = (await store.listImportUndos()).at(-1);
    const real = Object.fromEntries(mutatingNames.map(name => [name, adapter[name].bind(adapter)]));
    let count = 0;
    let injected = false;
    for (const name of mutatingNames) {
      adapter[name] = async (...args) => {
        count += 1;
        if (count >= n) {
          injected = true;
          throw new Error("模拟崩溃");
        }
        return real[name](...args);
      };
    }
    try {
      await store.undoImport(record);
    } catch {
      // 提交点之后允许正常完成
    }
    for (const name of mutatingNames) adapter[name] = real[name];
    const reopened = await ctx.open();
    const undoneOk = reopened.snapshot.papers.length === 0
      && reopened.snapshot.pending_reviews.length === 0
      && (await reopened.listImportUndos()).length === 0
      && (await adapter.read(file.path)) === draftContent
      && !(await adapter.exists(paper.nb_path));
    assert.equal(await adapter.exists(journalFile(reopened)), false);
    if (!injected) {
      assert.equal(undoneOk, true, "无注入失败的运行必须处于完整撤销状态");
      break;
    }
    const state = await stateSnapshot(ctx, reopened);
    if (state === oldState) {
      sawOld = true;
    } else {
      assert.equal(undoneOk, true, `第 ${n} 步崩溃后出现混合状态`);
      sawUndoneAfterCrash = true;
    }
  }
  assert.ok(sawOld, "矩阵中至少一次运行停留在旧状态");
  assert.ok(sawUndoneAfterCrash, "矩阵中至少一次注入崩溃的运行完成了撤销");
});

test("R02: 崩溃发生在日志发布后，外部工具替换论文文件时重新打开必须拒绝并保留替换内容与待写日志", async () => {
  const { adapter, open, store } = await memoryVault();
  await store.importPaper("替换卷", subjectiveOnly("替换卷"));
  const paper = store.snapshot.papers.at(-1);
  const record = (await store.listImportUndos()).at(-1);
  const real = Object.fromEntries(mutatingNames.map(name => [name, adapter[name].bind(adapter)]));
  let crashed = false;
  adapter.rename = async (from, to) => {
    if (from === paper.path) {
      crashed = true;
      throw new Error("模拟崩溃");
    }
    if (crashed) throw new Error("模拟崩溃");
    return real.rename(from, to);
  };
  for (const name of ["write", "append", "remove"]) {
    adapter[name] = async (...args) => {
      if (crashed) throw new Error("模拟崩溃");
      return real[name](...args);
    };
  }
  try {
    await store.undoImport(record);
  } catch {
    // 提交点之后允许正常完成
  }
  for (const name of mutatingNames) adapter[name] = real[name];
  assert.equal(crashed, true, "必须命中移走论文文件的崩溃点");
  const replacement = "# 替换卷\n\n外部工具写入的内容\n";
  await adapter.write(paper.path, replacement);
  await assert.rejects(() => open(), "日志已发布但论文内容被替换，重新打开必须拒绝");
  assert.equal(await adapter.read(paper.path), replacement, "重新打开被拒绝时不得覆盖外部替换的内容");
  assert.equal(await adapter.exists(journalFile(store)), true, "待写日志必须保留以便人工处理");
});

const stripSourceBasis = async adapter => {
  const raw = JSON.parse(await adapter.read("data/papers.json"));
  const papers = Array.isArray(raw) ? raw : raw.papers;
  for (const paper of papers) delete paper.source_basis;
  await adapter.write("data/papers.json", JSON.stringify(raw));
};
const backupAssets = backup => (Array.isArray(backup) ? backup : backup.assets);
const handwrittenFile = (stem, number = 1) => `## Q${number} 填空\n${stem}\n> **答案：** x\n`;
const openHandwritten = async (store, adapter, stem) => {
  await adapter.write("papers/手写.md", handwrittenFile(stem));
  return store.importPaper("手写", parseBatchInput(await adapter.read("papers/手写.md")).items, "papers/手写.md");
};

test("R03-1 生成试卷被替换后预览与备份不含替换内容", async () => {
  const { adapter, open } = await memoryVault();
  const first = await open();
  const { paper } = await first.importPaper("卷一", [question]);
  await adapter.rename(paper.path, "papers/卷一-移动.md");
  await adapter.rename(paper.nb_path, "papers/卷一-移动-本.md");
  await adapter.write(paper.path, "替代标记");
  await adapter.write(paper.nb_path, "替代标记");
  const store = await open();
  // 重开仓库会重新同步被移动的试卷，断言时应与移动后路径的文件内容一致
  const paperContent = await adapter.read("papers/卷一-移动.md");
  const nbContent = await adapter.read("papers/卷一-移动-本.md");
  assert.equal((await store.previewMarkdown(paper.id, "paper")).body, paperContent);
  assert.equal((await store.previewMarkdown(paper.id, "notebook")).body, nbContent);
  const backup = await store.createBackup();
  assert.equal(JSON.stringify(backup).includes("替代标记"), false);
  const assets = backupAssets(backup);
  assert.equal(assets.find(a => a.role === "paper").content, await adapter.read("papers/卷一-移动.md"));
  assert.equal(assets.find(a => a.role === "notebook").content, await adapter.read("papers/卷一-移动-本.md"));
});

test("R03-2 手写卷被替换后预览拒绝且原题不可直接打开", async () => {
  const { adapter, app, open } = await memoryVault();
  const first = await open();
  const { paper } = await openHandwritten(first, adapter, "y = x");
  const qid = first.snapshot.paper_links.find(link => link.paper_id === paper.id).qid;
  await adapter.rename(paper.path, "papers/移动.md");
  await adapter.write(paper.path, "替代标记\n无关笔记");
  const store = await open();
  await assert.rejects(store.previewMarkdown(paper.id, "paper"));
  const backup = await store.createBackup();
  assert.equal(backupAssets(backup).find(a => a.role === "paper").content, null);
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async file => opened.push(file.path) }) };
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid), /核对/);
  assert.deepEqual(opened, []);
});

test("R03-3 知识点笔记被替换后备份内容为空", async () => {
  const { adapter, store } = await memoryVault();
  const file = await store.createTopicNote("语法", "# 原文");
  await adapter.rename(file.path, "moved.md");
  await adapter.remove("moved.md");
  await adapter.write(file.path, "替代标记");
  const backup = await store.createBackup();
  const note = backupAssets(backup).find(a => a.role === "topic_note");
  assert.equal(note.content, null);
  assert.equal(JSON.stringify(backup).includes("替代标记"), false);
});

test("R08-1 手写卷题干被改后需确认才能打开原题", async () => {
  const { adapter, app, store } = await memoryVault();
  const { paper } = await openHandwritten(store, adapter, "y = x");
  const qid = store.snapshot.paper_links.find(link => link.paper_id === paper.id).qid;
  await adapter.write(paper.path, handwrittenFile("y = -x"));
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async file => opened.push(file.path) }) };
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid), /核对/);
  assert.deepEqual(opened, []);
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid, async () => false), /核对/);
  assert.deepEqual(opened, []);
  await openOriginalQuestion(app, store.snapshot, paper.id, qid, async () => true);
  assert.deepEqual(opened, ["papers/手写.md"]);
});

test("R08-2 手写卷新增重复题或改题号后需确认才能打开原题", async () => {
  const { adapter, app, store } = await memoryVault();
  const { paper } = await openHandwritten(store, adapter, "y = x");
  const qid = store.snapshot.paper_links.find(link => link.paper_id === paper.id).qid;
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async file => opened.push(file.path) }) };

  // 新增一行重复题目
  await adapter.write(paper.path, handwrittenFile("y = x") + handwrittenFile("y = x", 2));
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid), /核对/);
  assert.deepEqual(opened, []);
  await openOriginalQuestion(app, store.snapshot, paper.id, qid, async () => true);
  assert.deepEqual(opened, ["papers/手写.md"]);

  // 修改题号
  opened.length = 0;
  await adapter.write(paper.path, handwrittenFile("y = x", 2));
  await assert.rejects(openOriginalQuestion(app, store.snapshot, paper.id, qid), /核对/);
  assert.deepEqual(opened, []);
  await openOriginalQuestion(app, store.snapshot, paper.id, qid, async () => true);
  assert.deepEqual(opened, ["papers/手写.md"]);
});

test("R08-3 重复批次按标题加完整题目序列判定，旧数据同样生效", async () => {
  const { adapter, open } = await memoryVault();
  const batch = stem => parseBatchInput(handwrittenFile(stem)).items;
  const importBatch = async (store, folder, stem, title = "卷A") => {
    const path = `papers/${folder}/卷.md`;
    await adapter.write(path, handwrittenFile(stem));
    return store.importPaper(title, parseBatchInput(await adapter.read(path)).items, path);
  };
  const store = await open();
  await importBatch(store, "a", "y = x");
  await importBatch(store, "b", "y = -x");
  await assert.rejects(importBatch(store, "c", "y = x"), /已导入过/);

  await stripSourceBasis(adapter);
  const legacy = await open();
  await importBatch(legacy, "d", "y = x", "卷B");
  await importBatch(legacy, "e", "y = -x", "卷B");
  await assert.rejects(importBatch(legacy, "f", "y = x", "卷B"), /已导入过/);
});

test("R08-4 旧数据手写卷文件未变时无需确认即可打开", async () => {
  const { adapter, app, open } = await memoryVault();
  const first = await open();
  const { paper } = await openHandwritten(first, adapter, "y = x");
  const qid = first.snapshot.paper_links.find(link => link.paper_id === paper.id).qid;
  await stripSourceBasis(adapter);
  const store = await open();
  const opened = [];
  app.workspace = { getLeaf: () => ({ openFile: async file => opened.push(file.path) }) };
  await openOriginalQuestion(app, store.snapshot, paper.id, qid);
  assert.deepEqual(opened, [paper.path]);
});

const versionOf = q => JSON.stringify([q.type, q.stem, q.options, q.answer]);
const parseRows = rows => parseBatchInput(JSON.stringify(rows)).items;

test("待评导入携带 basis，评定后 attempt 保留 basis 且 tags 一致", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub({ tags: ["物理", "错因/粗心"] })]);
  const [row] = openPendingReviews(store.snapshot);
  const q = store.snapshot.questions[0];
  assert.deepEqual(row.basis, {
    version: 1,
    type: q.type,
    stem: q.stem,
    options: q.options,
    answer: q.answer,
    explain: q.explain,
    tags: q.tags,
    order: 1,
  });
  await store.gradePending(row.attempt_id, false);
  const attempt = store.snapshot.attempts[0];
  assert.deepEqual(attempt.basis, row.basis);
  assert.deepEqual(attempt.tags, attempt.basis.tags);
});

test("复用题库旧题时 basis 取题库值与该卷 order", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub({ tags: ["物理"] })]);
  // 第二卷复用同题，行内给出的 answer/explain 与题库不同
  await store.importPaper("卷二", [{
    ...pendingSub(), order: 3, tags: ["物理"],
    answer: "7Ω", explain: "另一份解析", student_answer: "约7Ω",
  }]);
  const papers = store.snapshot.papers;
  const rows = openPendingReviews(store.snapshot);
  const row = rows.find(r => papers.find(p => p.id === r.paper_id)?.title === "卷二");
  assert.ok(row);
  assert.equal(row.basis.answer, "6Ω");
  assert.equal(row.basis.explain, "");
  assert.equal(row.basis.order, 3);
  await store.gradePending(row.attempt_id, false);
  const attempt = store.snapshot.attempts[0];
  assert.deepEqual(attempt.basis, row.basis);
  assert.deepEqual(attempt.tags, attempt.basis.tags);
});

test("题目在评定前被修改且无 seenVersion 时拒绝并提示对照原题", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub()]);
  const [row] = openPendingReviews(store.snapshot);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({
    stem: "求并联电阻",
    answer: "3Ω",
    options: previous.options,
    explain: previous.explain,
    tags: previous.tags,
    type: previous.type,
  }, previous);
  const before = structuredClone(store.snapshot);
  await assert.rejects(store.gradePending(row.attempt_id, false), /请对照原题核对/);
  assert.deepEqual(store.snapshot, before);
});

test("seenVersion 与当前版本不符时拒绝", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub()]);
  const [row] = openPendingReviews(store.snapshot);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({
    stem: "求并联电阻",
    answer: "3Ω",
    options: previous.options,
    explain: previous.explain,
    tags: previous.tags,
    type: previous.type,
  }, previous);
  const stale = versionOf(previous);
  const before = structuredClone(store.snapshot);
  await assert.rejects(store.gradePending(row.attempt_id, false, stale), /题目在评定前已修改/);
  assert.deepEqual(store.snapshot, before);
});

test("题目已改但 seenVersion 匹配当前版本：按原题评定，不建卡不改卡，reconcile 无排期异常", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub({ tags: ["物理", "错因/粗心"] })]);
  const [row] = openPendingReviews(store.snapshot);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({
    stem: "求并联电阻",
    answer: "3Ω",
    options: previous.options,
    explain: previous.explain,
    tags: previous.tags,
    type: previous.type,
  }, previous);
  await store.gradePending(row.attempt_id, false, versionOf(store.snapshot.questions[0]));
  assert.equal(store.snapshot.attempts.length, 1);
  const attempt = store.snapshot.attempts[0];
  assert.equal(attempt.due_after, null);
  assert.equal(store.snapshot.cards.length, 0);
  assert.deepEqual(store.snapshot.knowledge.causes[attempt.attempt_id], ["粗心"]);
  const report = await store.reconcile();
  assert.ok(!report.issues.some(issue => issue.key === "schedule_mismatches" && issue.count > 0));
});

test("仅 tags 或 explain 变化属正常评定：评错建到期卡，attempt.tags 为原题 tags", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub({ tags: ["物理", "错因/粗心"] })]);
  const [row] = openPendingReviews(store.snapshot);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({
    stem: previous.stem,
    answer: previous.answer,
    options: previous.options,
    explain: "补充解析",
    tags: ["化学"],
    type: previous.type,
  }, previous);
  await store.gradePending(row.attempt_id, false);
  const attempt = store.snapshot.attempts[0];
  assert.deepEqual(attempt.tags, attempt.basis.tags);
  assert.deepEqual(attempt.basis.tags, ["物理"]);
  assert.equal(store.snapshot.cards.length, 1);
  assert.equal(store.snapshot.cards[0].status, "due");
  const report = await store.reconcile();
  assert.ok(!report.issues.some(issue => issue.key === "schedule_mismatches" && issue.count > 0));
});

test("缺少 basis 的待评记录评定时拒绝且文件不变", async () => {
  const { store, adapter, open } = await memoryVault();
  await store.importPaper("卷一", [pendingSub()]);
  const path = store.path("pending_reviews.json");
  const raw = await adapter.read(path);
  const rows = JSON.parse(raw).map(row => {
    const { basis, ...rest } = row;
    return rest;
  });
  await adapter.write(path, JSON.stringify(rows));
  const reopened = await open();
  const [row] = openPendingReviews(reopened.snapshot);
  await assert.rejects(reopened.gradePending(row.attempt_id, false), /原题依据缺失/);
  const [rowAgain] = openPendingReviews(reopened.snapshot);
  assert.equal(rowAgain.attempt_id, row.attempt_id);
  assert.equal(reopened.snapshot.attempts.length, 0);
});

const unresolvedRow = overrides => ({
  order: 1,
  stem: "计算电阻并说明理由",
  answer: "6Ω",
  student_answer: "",
  options: [],
  tags: [],
  explain: "",
  ...overrides,
});

test("无类型且推断回落填空时标记 type_unresolved", async () => {
  // 无类型：无空、答案非空 → 回落填空，需人工选题
  const [fallback] = parseRows([unresolvedRow()]);
  assert.equal(fallback.type_unresolved, true);
  // 显式类型
  const [explicit] = parseRows([unresolvedRow({ type: "subjective" })]);
  assert.ok(!explicit.type_unresolved);
  // 含空位的填空
  const [blank] = parseRows([unresolvedRow({ stem: "I ___ here.", answer: "am" })]);
  assert.ok(!blank.type_unresolved);
  // 单个英文单词 → 拼写题
  const [spelling] = parseRows([unresolvedRow({ stem: "拼写这个单词", answer: "apple" })]);
  assert.ok(!spelling.type_unresolved);
  // 长答案 → 主观题
  const [long] = parseRows([unresolvedRow({
    stem: "论述题",
    answer: "这是一个非常长的参考答案，包含多层论证结构，从多个角度展开分析并给出完整结论，因此判定为主观题而不是填空题",
  })]);
  assert.ok(!long.type_unresolved);
  // 多行答案 → 主观题
  const [multiline] = parseRows([unresolvedRow({ stem: "简答题", answer: "第一行\n第二行" })]);
  assert.ok(!multiline.type_unresolved);
  // 选择题
  const [choice] = parseRows([unresolvedRow({
    options: ["A. 1Ω", "B. 2Ω"], answer: "A",
  })]);
  assert.ok(!choice.type_unresolved);
});

test("新题未选题型时导入拒绝且不写任何数据", async () => {
  const { store } = await memoryVault();
  const before = structuredClone(store.snapshot);
  const items = parseRows([unresolvedRow()]);
  await assert.rejects(store.importPaper("题型卷", items), /选择题型/);
  assert.deepEqual(store.snapshot, before);
  const withAnswer = parseRows([unresolvedRow({ student_answer: "约6Ω" })]);
  await assert.rejects(store.importPaper("题型卷", withAnswer), /选择题型/);
  assert.deepEqual(store.snapshot, before);
  // 选题后正常导入为待评
  const [item] = withAnswer;
  item.type = "subjective";
  item.type_unresolved = false;
  const result = await store.importPaper("题型卷", withAnswer);
  assert.equal(result.pending, 1);
  assert.equal(store.snapshot.attempts.length, 0);
  assert.equal(store.snapshot.cards.length, 0);
});

test("未选题型但题库已有同题时无需选择，正常导入", async () => {
  const { store } = await memoryVault();
  const first = parseRows([unresolvedRow({ student_answer: "约6Ω" })]);
  first[0].type = "subjective";
  first[0].type_unresolved = false;
  await store.importPaper("首卷", first);
  const again = parseRows([unresolvedRow({ student_answer: "约7Ω" })]);
  assert.ok(again[0].type_unresolved);
  const result = await store.importPaper("次卷", again);
  assert.equal(result.pending, 1);
  assert.equal(store.snapshot.questions.length, 1);
});


// dR05a：删除论文随备份迁移，恢复后待复习可评分，重复导入不复活已评分项。
test("d R05a 删除论文随备份迁移且恢复后可评分", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question, pendingSub({ order: 2, stem: "求电阻", tags: ["物理"] })]);
  const source = await vault.adapter.read(paper.path);
  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  const backup = await vault.store.createBackup("2.11.0");
  assert.equal(backup.data.deletion_records.length, 1);

  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(JSON.stringify(backup));
  assert.equal(plan.valid, true);
  assert.equal(plan.counts.attempts.invalid, 0);
  await target.store.importBackup(JSON.stringify(backup));
  assert.equal(target.store.snapshot.attempts.length, 1);
  assert.equal(target.store.snapshot.pending_reviews.length, 1);
  assert.equal(openPendingReviews(target.store.snapshot).length, 0);
  assert.equal((await target.store.listDeletedPapers()).length, 1);

  const entry = (await target.store.listDeletedPapers())[0];
  await target.adapter.write(entry.paper.path, source);
  await target.store.restoreDeletedPaper(entry);
  const visible = openPendingReviews(target.store.snapshot);
  assert.equal(visible.length, 1);
  await target.store.gradePending(visible[0].attempt_id, true);
  assert.equal(target.store.snapshot.attempts.length, 2);

  await target.store.importBackup(JSON.stringify(backup));
  assert.equal(target.store.snapshot.attempts.length, 2);
  assert.equal(target.store.snapshot.pending_reviews.length, 0);
  assert.equal(openPendingReviews(target.store.snapshot).length, 0);
  assert.equal((await target.store.listDeletedPapers()).length, 0);
});

// dR05b：先恢复再删除后，导入旧备份不得回退删除记录的 deleted_at。
test("d R05b 重复删除后导入旧备份保留较新的删除记录", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question, pendingSub({ order: 2, stem: "求电阻", tags: ["物理"] })]);
  const source = await vault.adapter.read(paper.path);
  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  const firstDeletedAt = (await vault.store.listDeletedPapers())[0].deleted_at;
  const backup = await vault.store.createBackup("2.11.0");
  await vault.adapter.write(paper.path, source);
  await vault.store.restoreDeletedPaper((await vault.store.listDeletedPapers())[0]);
  assert.equal((await vault.store.listDeletedPapers()).length, 0);

  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  const newerDeletedAt = (await vault.store.listDeletedPapers())[0].deleted_at;

  await vault.store.importBackup(JSON.stringify(backup));
  const entries = await vault.store.listDeletedPapers();
  assert.equal(entries.length, 1);
  assert.ok(entries[0].deleted_at >= firstDeletedAt);
  assert.equal(entries[0].deleted_at, newerDeletedAt);
});

// dR05c：旧版无 tags 的 attempt 行在改题、导出、导入后都不应带上 tags。
test("d R05c 旧版无 tags 的 attempt 保持无 tags", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question]);
  const qid = vault.store.snapshot.questions[0].qid;
  const path = vault.store.path("attempts.jsonl");
  const stripped = (await vault.adapter.read(path)).trim().split("\n")
    .map(line => {
      const row = JSON.parse(line);
      delete row.tags;
      return JSON.stringify(row);
    })
    .join("\n") + "\n";
  await vault.adapter.write(path, stripped);

  const reopened = await vault.open();
  const previous = reopened.snapshot.questions.find(item => item.qid === qid);
  await reopened.saveQuestion({ ...previous, tags: ["新标签"] }, previous);
  const backup = await reopened.createBackup("2.11.0");
  assert.ok(!("tags" in backup.data.attempts[0]));

  const target = await memoryVault();
  await target.store.importBackup(JSON.stringify(backup));
  const reexported = await target.store.createBackup("2.11.0");
  assert.ok(!("tags" in reexported.data.attempts[0]));

  const plan = await target.store.previewBackupImport(JSON.stringify(backup));
  assert.equal(plan.counts.attempts.conflicts, 0);
});

// dR05d：撤销导入后，记录仍随备份迁移且可在新库继续接力导出。
test("d R05d 撤销导入的记录仍可跨库迁移", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷一", [question]);
  const record = (await vault.store.listImportUndos()).at(-1);
  await vault.store.undoImport(record);
  const backup = await vault.store.createBackup("2.11.0");

  const mid = await memoryVault();
  const plan = await mid.store.previewBackupImport(JSON.stringify(backup));
  assert.equal(plan.counts.attempts.invalid, 0);
  await mid.store.importBackup(JSON.stringify(backup));
  assert.equal(mid.store.snapshot.attempts.length, 1);

  const backup2 = await mid.store.createBackup("2.11.0");
  const third = await memoryVault();
  await third.store.importBackup(JSON.stringify(backup2));
  assert.equal(third.store.snapshot.attempts.length, 1);
});

// dR06：同题双向导入，冲突时各自保留自己的评分、卡片与错因。
test("d R06 同题双向导入各自保留评分结果", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷一", [pendingSub({ tags: ["物理", "错因/粗心"] })]);
  const backup = await vault.store.createBackup("2.11.0");

  const a = await memoryVault();
  await a.store.importBackup(JSON.stringify(backup));
  const b = await memoryVault();
  await b.store.importBackup(JSON.stringify(backup));
  const attemptA = a.store.snapshot.pending_reviews[0].attempt_id;
  const attemptB = b.store.snapshot.pending_reviews[0].attempt_id;
  await a.store.gradePending(attemptA, true);
  await b.store.gradePending(attemptB, false);

  const backupB = await b.store.createBackup("2.11.0");
  const plan = await a.store.previewBackupImport(JSON.stringify(backupB));
  assert.equal(plan.counts.attempts.conflicts, 1);
  await a.store.importBackup(JSON.stringify(backupB));
  const snapA = a.store.snapshot;
  assert.equal(snapA.attempts.length, 1);
  assert.equal(snapA.attempts[0].is_correct, true);
  assert.equal(snapA.cards.length, 0);
  assert.equal((snapA.knowledge.causes[attemptA] ?? []).length, 0);

  await b.store.importBackup(JSON.stringify(backup));
  const snapB = b.store.snapshot;
  assert.equal(snapB.attempts.length, 1);
  assert.equal(snapB.attempts[0].is_correct, false);
  assert.equal(snapB.cards.length, 1);
  assert.ok((snapB.knowledge.causes[attemptB] ?? []).length > 0);
});

async function dExpectRejected(target, mutated, keyword) {
  const plan = await target.store.previewBackupImport(JSON.stringify(mutated));
  assert.equal(plan.valid, false);
  assert.ok(plan.error.includes(keyword));
  await assert.rejects(target.store.importBackup(JSON.stringify(mutated)));
  assert.equal(target.store.snapshot.attempts.length, 0);
  assert.equal(target.store.snapshot.pending_reviews.length, 0);
}

// dR12：待复习缺少或携带非法 causes/timestamp 时备份必须整体被拒绝。
test("d R12 非法 causes 或 timestamp 的备份被拒绝", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷一", [pendingSub({ tags: ["物理", "错因/粗心"] })]);
  const text = JSON.stringify(await vault.store.createBackup("2.11.0"));

  const noCauses = JSON.parse(text);
  delete noCauses.data.pending_reviews[0].causes;
  await dExpectRejected(await memoryVault(), noCauses, "causes");

  const badCauses = JSON.parse(text);
  badCauses.data.pending_reviews[0].causes = "x";
  await dExpectRejected(await memoryVault(), badCauses, "causes");

  const badTimestamp = JSON.parse(text);
  badTimestamp.data.pending_reviews[0].timestamp = "not-a-date";
  await dExpectRejected(await memoryVault(), badTimestamp, "timestamp");
});

// dR09：撤销被后续导入复用的题目时，撤销必须拒绝且不产生任何写入。
test("d R09 撤销被后续导入复用题目时拒绝且不写入", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("甲", [pendingSub({ student_answer: "" })]);
  const { paper: paperB } = await vault.store.importPaper("乙", [pendingSub({ student_answer: "约6Ω" })]);
  const sourceB = await vault.adapter.read(paperB.path);
  await vault.adapter.remove(paperB.path);
  await vault.store.removeDeletedPaper(paperB.path, paperB.id, "2.11.0");

  const recordA = (await vault.store.listImportUndos()).find(record => record.paper.title === "甲");
  const undoCount = (await vault.store.listImportUndos()).length;
  const snapshotBefore = JSON.stringify(vault.store.snapshot);
  await assert.rejects(
    vault.store.undoImport(recordA),
    error => error.message.includes("乙"),
  );
  assert.equal(JSON.stringify(vault.store.snapshot), snapshotBefore);
  assert.equal((await vault.store.listImportUndos()).length, undoCount);

  await vault.adapter.write(paperB.path, sourceB);
  await vault.store.restoreDeletedPaper((await vault.store.listDeletedPapers())[0]);
  assert.equal(openPendingReviews(vault.store.snapshot).length, 1);
});

test("R11a 改为主观题的重练条目只计只读", async () => {
  const env = await memoryVault();
  const { store } = env;
  const { paper } = await store.importPaper("卷一", [question]);
  const qid = store.snapshot.questions[0].qid;
  const pack = await store.createPracticePackage("卷一", [{ qid, paperId: paper.id }], store.dataFolder);
  await submitPractice(store, pack, [{ qid, answer: "am" }], store.dataFolder);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({ ...question, type: "subjective" }, previous);
  const report = await store.reconcile();
  const practice = report.practice;
  assert.equal(practice.packs, 1);
  assert.equal(practice.items, 1);
  assert.equal(practice.recorded, 0);
  assert.equal(practice.readOnly, 1);
  assert.equal(practice.pending, 0);
  assert.equal(practice.invalid, 0);
  assert.ok(!report.issues.some(issue => issue.key === "invalid_practice_items"));
});

test("R11a 已交题的来源卷删除后仍计已交", async () => {
  const env = await memoryVault();
  const { store } = env;
  const { paper } = await store.importPaper("卷一", [question]);
  const qid = store.snapshot.questions[0].qid;
  const pack = await store.createPracticePackage("卷一", [{ qid, paperId: paper.id }], store.dataFolder);
  await submitPractice(store, pack, [{ qid, answer: "am" }], store.dataFolder);
  await env.adapter.remove(paper.path);
  await store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  const report = await store.reconcile();
  const practice = report.practice;
  assert.equal(practice.packs, 1);
  assert.equal(practice.items, 1);
  assert.equal(practice.recorded, 1);
  assert.equal(practice.readOnly, 0);
  assert.equal(practice.pending, 0);
  assert.equal(practice.invalid, 0);
  assert.ok(!report.issues.some(issue => issue.key === "invalid_practice_items"));
});

test("R11b 删除唯一来源试卷后，历史错题不算 orphan_attempts", async () => {
  const env = await withOneMistake();
  await env.adapter.remove(env.paper.path);
  await env.store.removeDeletedPaper(env.paper.path, env.paper.id, "2.11.0");
  const report = await env.store.reconcile();
  assert.ok(!report.issues.some(issue => issue.key === "orphan_attempts"));
  const counter = report.counts.find(item => item.key === "history_attempts");
  assert.equal(counter.value, 1);
});

test("R11b 跨卷复用已答错卡片后撤销试卷，不产生调度或孤儿异常", async () => {
  const env = await memoryVault();
  await env.store.importPaper("甲", [question]);
  await env.store.importPaper("乙", [question]);
  const record = (await env.store.listImportUndos()).find(item => item.paper.title === "乙");
  await env.store.undoImport(record);
  const report = await env.store.reconcile();
  assert.ok(!report.issues.some(issue => issue.key === "schedule_mismatches"));
  assert.ok(!report.issues.some(issue => issue.key === "orphan_attempts"));
});

test("R11b 手工追加未知 qid 的 attempt 仍计为 orphan_attempts", async () => {
  const env = await withOneMistake();
  const path = env.store.path("attempts.jsonl");
  const existing = env.files.get(path) ?? "";
  const ghost = JSON.stringify({
    attempt_id: "ghost", qid: "ghost", timestamp: new Date().toISOString(),
    scene: "notebook_review", judge_mode: "auto", paper_id: "ghost-paper",
    source_ref: "x", student_answer: "x", is_correct: true, action_taken: "",
    due_after: null, tags: [],
  });
  env.files.set(path, existing + ghost + "\n");
  const store = await env.open();
  const report = await store.reconcile();
  assert.ok(report.issues.some(issue => issue.key === "orphan_attempts"));
});

test("R13a: 备份重复导入不重复新增删除记录", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question]);
  const backup1 = await vault.store.createBackup("2.11.0");

  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  await vault.store.importBackup(JSON.stringify(backup1));
  await new Promise((resolve) => setTimeout(resolve, 5));

  await vault.adapter.remove(paper.path);
  await vault.store.removeDeletedPaper(paper.path, paper.id, "2.11.0");
  const backup2 = await vault.store.createBackup("2.11.0");

  const before = await vault.adapter.read("data/deletion_registry.json");
  const plan = await vault.store.previewBackupImport(JSON.stringify(backup2));
  assert.equal(plan.valid, true);
  assert.equal(plan.counts.deletion_records.added, 0);
  await vault.store.importBackup(JSON.stringify(backup2));
  assert.equal(await vault.adapter.read("data/deletion_registry.json"), before);
});

test("R13b: 撤销错答导入后导回备份并重启，资产与状态完全一致", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [question]);
  const qid = vault.store.snapshot.questions[0].qid;
  assert.equal(vault.store.snapshot.cards.length, 1);
  const sourceSnapshot = structuredClone(vault.store.snapshot);

  const backup = await vault.store.createBackup("2.12.0");
  assert.equal(backup.assets.length, 2);
  const raw = JSON.stringify(backup);
  const record = (await vault.store.listImportUndos()).at(-1);
  await vault.store.undoImport(record);
  assert.equal(vault.store.snapshot.questions.length, 0);

  await vault.store.importBackup(raw);

  const reopened = await vault.open();
  const snap = reopened.snapshot;
  assert.equal(snap.questions.length, 1);
  assert.equal(snap.questions[0].qid, qid);
  assert.deepEqual(snap.questions[0], sourceSnapshot.questions[0]);
  assert.equal(snap.papers.length, 1);
  assert.equal(snap.papers[0].id, paper.id);
  assert.deepEqual(snap.paper_links, sourceSnapshot.paper_links);
  assert.deepEqual(snap.papers, sourceSnapshot.papers);
  assert.deepEqual(snap.attempts, sourceSnapshot.attempts);
  assert.deepEqual(snap.cards, sourceSnapshot.cards);
  assert.deepEqual(snap.daily_log, sourceSnapshot.daily_log);
  for (const asset of backup.assets) {
    assert.equal(vault.files.get(asset.path), asset.content);
  }
  assert.deepEqual((await reopened.reconcile()).issues, []);

  const second = await reopened.importBackup(raw);
  assert.equal(second.added, 0);
  assert.equal(second.assetsCreated, 0);
  const again = await vault.open();
  assert.deepEqual(again.snapshot.questions, snap.questions);
  assert.deepEqual(again.snapshot.papers, snap.papers);
  assert.deepEqual(again.snapshot.cards, snap.cards);
  assert.deepEqual(again.snapshot.attempts, snap.attempts);
  assert.deepEqual((await again.reconcile()).issues, []);
});

test("R13c: 同批次修正题干后重复导入被拦截", async () => {
  const { adapter, store } = await memoryVault();
  const sourcePath = "papers/稿件/手写.md";
  const markdown = [
    "# 甲",
    "",
    "## Q1 动词填空",
    "She ___ to school every day hree.",
    "> **答案：** am",
    "#英语/语法/一般现在时",
  ].join("\n");
  await adapter.write(sourcePath, markdown);
  const items = [{
    order: 1,
    stem: "She ___ to school every day here.",
    options: [],
    type: "fill_blank",
    answer: "am",
    student_answer: "",
    explain: "",
    tags: ["英语/语法/一般现在时"],
  }];
  await store.importPaper("甲", items, sourcePath);
  await assert.rejects(store.importPaper("甲", items), /已导入过/);
});

test("R13d: 撤销甲卷后乙卷复用同题判错，历史归属与卡片唯一", async () => {
  const vault = await memoryVault();
  const { paper: paperA } = await vault.store.importPaper("甲", [question]);
  const { paper: paperB } = await vault.store.importPaper("乙", [{ ...question, student_answer: "" }]);
  const qid = vault.store.snapshot.questions[0].qid;
  const before = vault.store.snapshot.attempts.at(-1);
  assert.equal(before.paper_id, paperA.id);

  const records = await vault.store.listImportUndos();
  const recordA = records.find(r => r.paper.title === "甲");
  assert.ok(recordA);
  assert.deepEqual(recordA.plan.messages, []);
  const oldA = structuredClone(before);
  await vault.store.undoImport(recordA);

  const mid = await vault.open();
  assert.equal(mid.snapshot.papers.length, 1);
  assert.equal(mid.snapshot.papers[0].id, paperB.id);
  // 共享题因乙卷仍在，撤销甲不应删题
  assert.equal(mid.snapshot.questions.length, 1);
  assert.equal(mid.snapshot.questions[0].qid, qid);
  assert.deepEqual(mid.snapshot.attempts, [oldA]);

  const newAttempt = await mid.judge(qid, paperB.id, false, "are", "auto");
  const reopened = await vault.open();
  const snap = reopened.snapshot;
  assert.equal(snap.questions.length, 1);
  assert.equal(snap.questions[0].qid, qid);
  assert.equal(snap.papers.length, 1);
  assert.equal(snap.papers[0].id, paperB.id);
  assert.equal(snap.attempts.length, 2);
  assert.deepEqual(snap.attempts, [oldA, newAttempt]);
  assert.equal(newAttempt.paper_id, paperB.id);
  assert.equal(snap.cards.length, 1);
  assert.equal(snap.cards[0].qid, qid);
  assert.deepEqual((await reopened.reconcile()).issues, []);
});

test("R13e 撤销较晚的共享题目的导入后，早期导入仍可完整撤销", async () => {
  const ctx = await memoryVault();
  const { store } = ctx;
  await store.importPaper("甲", [question]);
  await new Promise(resolve => setTimeout(resolve, 20));
  await store.importPaper("乙", [question]);
  const records = await store.listImportUndos();
  const yiRecord = records.find(record => record.paper.title === "乙");
  await store.undoImport(yiRecord);
  const jiaRecord = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  assert.deepEqual(jiaRecord.plan.messages, []);
  await store.undoImport(jiaRecord);
  assert.equal(store.snapshot.papers.length, 0);
});

test("R13f 笔记存在重复身份时备份不得导出内容且原路径保持不变", async () => {
  const { adapter, store } = await memoryVault();
  const file = await store.createTopicNote("语法", "# 原文");
  const content = await adapter.read(file.path);
  await adapter.write("副本一.md", content);
  await adapter.write("副本二.md", content);
  await adapter.remove(file.path);
  const backup = await store.createBackup();
  const note = backupAssets(backup).find(asset => asset.role === "topic_note");
  assert.equal(note.content, null);
  assert.equal(store.snapshot.knowledge.notes[0].last_seen_path, file.path);
});

test("R13g 错题本被外部移动后预览应跟随新地址", async () => {
  const { adapter, store } = await memoryVault();
  const { paper } = await store.importPaper("卷一", subjectiveOnly("卷一"));
  const original = await adapter.read(paper.nb_path);
  await adapter.write("归档/本.md", original);
  await adapter.write(paper.nb_path, "替代标记");
  const preview = await store.previewMarkdown(paper.id, "notebook");
  assert.equal(preview.path, "归档/本.md");
  assert.equal(preview.body, original);
});

test("R13h 导入中断后模板被修改，撤销仍应恢复原始草稿文本", async () => {
  const ctx = await memoryVault();
  const { adapter, store } = ctx;
  ctx.settings.templateFolder = "templates";
  // 预热导入一次，确保两个模板文件已存在
  await store.importPaper("预热", [{ ...question, stem: "Warm ___ up.", student_answer: "" }]);
  const realCreate = ctx.app.vault.create.bind(ctx.app.vault);
  ctx.app.vault.create = async (path, text) => {
    if (path === "papers/生成卷.md") {
      throw new Error("中断导入");
    }
    return realCreate(path, text);
  };
  await store.importPaper("生成卷", subjectiveOnly("生成卷"));
  assert.ok(await adapter.exists(journalFile(store)));
  for (const name of ["templates/原卷模板.md", "templates/随卷错题本模板.md"]) {
    await adapter.write(name, (await adapter.read(name)) + "\n模板后来改过\n");
  }
  ctx.app.vault.create = realCreate;
  const reopened = await ctx.open();
  const record = (await reopened.listImportUndos()).find(item => item.paper.title === "生成卷");
  assert.deepEqual(record.plan.messages, []);
  await reopened.undoImport(record);
  assert.equal(await adapter.exists(record.paper.path), false);
  assert.equal(await adapter.exists(record.paper.nb_path), false);
});

test("R13i 撤销导入崩溃重开后的暂存文件必须清理干净", async () => {
  let sawJournalGone = false;
  for (let n = 1; n <= 60; n += 1) {
    const ctx = await setupUndoVault("generated");
    const { adapter, store } = ctx;
    const record = (await store.listImportUndos()).at(-1);
    const real = Object.fromEntries(mutatingNames.map(name => [name, adapter[name].bind(adapter)]));
    let count = 0;
    let injected = false;
    for (const name of mutatingNames) {
      adapter[name] = async (...args) => {
        count += 1;
        if (count >= n) {
          injected = true;
          throw new Error("模拟崩溃");
        }
        return real[name](...args);
      };
    }
    try {
      await store.undoImport(record);
    } catch {
      // 允许崩溃
    }
    for (const name of mutatingNames) adapter[name] = real[name];
    const reopened = await ctx.open();
    if (!(await adapter.exists(journalFile(reopened)))) {
      sawJournalGone = true;
      const stashKeys = [...ctx.files.keys()]
        .filter(path => path.startsWith(reopened.dataFolder + "/pending-stash/"));
      assert.equal(stashKeys.length, 0, `第 ${n} 步崩溃后日志已清除但暂存目录仍有残留`);
    }
    if (!injected) break;
  }
  assert.ok(sawJournalGone, "矩阵中至少一次运行日志被清除");
});

test("R13j 待复习的 qid 未关联到所属试卷时备份导入必须拒绝", async () => {
  const { store } = await memoryVault();
  await store.importPaper("卷一", [pendingSub()]);
  await store.importPaper("卷二", [pendingSub({ stem: "求电流", answer: "2A" })]);
  const backup = await store.createBackup();
  const envelope = JSON.parse(JSON.stringify(backup));
  const other = store.snapshot.questions.find(item => item.stem === "求电流");
  envelope.data.pending_reviews[0].qid = other.qid;
  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(JSON.stringify(envelope));
  assert.equal(plan.valid, false);
  assert.match(plan.error, /qid/);
  await assert.rejects(target.store.importBackup(JSON.stringify(envelope)));
  assert.equal(target.store.snapshot.attempts.length, 0);
  assert.equal(target.store.snapshot.pending_reviews.length, 0);
});

test("R13k 导入登记中时间戳损坏时撤销清单必须报错", async () => {
  const ctx = await memoryVault();
  const { adapter, store } = ctx;
  await store.importPaper("卷一", [question]);
  await store.importPaper("卷二", [{ ...question, student_answer: "" }]);
  const registryPath = store.path("import_registry.json");
  const registry = JSON.parse(await adapter.read(registryPath));
  registry.records.at(-1).before_cards[0].mastered_at = "garbage";
  await adapter.write(registryPath, JSON.stringify(registry));
  const store2 = await ctx.open();
  await assert.rejects(store2.listImportUndos(), /导入撤销登记|无效/);
});

test("R13l: 升级后首次加载即改题干，原卷预览与备份仍可用", async () => {
  const { adapter, store, open } = await memoryVault();
  await adapter.write(
    "papers/手写.md",
    handwrittenFile("I ___ here.") + "\n" + handwrittenFile("You ___ here.", 2),
  );
  const { paper } = await store.importPaper(
    "手写",
    parseBatchInput(await adapter.read("papers/手写.md")).items,
    "papers/手写.md",
  );
  const original = await adapter.read(paper.path);
  // 模拟旧数据：删除 source_basis，并清空导入登记
  await stripSourceBasis(adapter);
  await adapter.remove(store.path("import_registry.json"));
  const reopened = await open();
  const link = reopened.snapshot.paper_links.find(item => item.paper_id === paper.id);
  const previous = reopened.snapshot.questions
    .find(item => item.qid === link.qid);
  const target = reopened.snapshot.questions.find(item => item.stem === "I ___ here.");
  await reopened.saveQuestion({ ...target, stem: "I ___ there.", tags: ["新标签"] }, target);

  const preview = await reopened.previewMarkdown(paper.id, "paper");
  assert.equal(preview.body, original);
  const backup = await reopened.createBackup("2.11.0");
  assert.equal(backupAssets(backup).find(a => a.role === "paper").content, original);
});

test("R13m: 升级前题干已被改过时，原卷预览仍为原始文件", async () => {
  const { adapter, store, open } = await memoryVault();
  const { paper } = await openHandwritten(store, adapter, "I ___ here.");
  const original = await adapter.read(paper.path);
  await stripSourceBasis(adapter);
  // 升级前直接改 questions.json 中的题干，title 和 stem 均需替换，保持 stem_key 不变
  const qpath = store.path("questions.json");
  const edited = (await adapter.read(qpath)).replaceAll("I ___ here.", "I ___ there.");
  await adapter.write(qpath, edited);

  const reopened = await open();
  const preview = await reopened.previewMarkdown(paper.id, "paper");
  assert.equal(preview.body, original);
});

test("R13n: 回填 source_basis 后的旧备份对比不得误报冲突", async () => {
  const { adapter, store, open } = await memoryVault();
  const { paper } = await openHandwritten(store, adapter, "I ___ here.");
  const backup = JSON.parse(JSON.stringify(await store.createBackup("2.11.0")));
  for (const entry of backup.data.papers) delete entry.source_basis;
  await stripSourceBasis(adapter);
  const registryPath = store.path("import_registry.json");
  const registry = JSON.parse(await adapter.read(registryPath));
  for (const record of registry.records) delete record.paper.source_basis;
  await adapter.write(registryPath, JSON.stringify(registry));

  const reopened = await open();
  const record = (await reopened.listImportUndos()).find(item => item.paper.id === paper.id);
  assert.deepEqual(record.plan.messages, []);
  const preview = await reopened.previewBackupImport(JSON.stringify(backup));
  assert.equal(preview.counts.papers.conflicts, 0);
});

test("R13o: 损坏的卡片时间戳必须给出可读错误且注册表保持不变", async () => {
  const { adapter, store, open } = await memoryVault();
  await store.importPaper("卷一", [question]);
  const cardsPath = store.path("cards.json");
  const cards = JSON.parse(await adapter.read(cardsPath));
  cards[0].mastered_at = "garbage";
  await adapter.write(cardsPath, JSON.stringify(cards));

  const reopened = await open();
  const registryPath = reopened.path("import_registry.json");
  const before = await adapter.read(registryPath);
  await assert.rejects(
    reopened.importPaper("卷二", [{ ...question }]),
    /时间戳/,
  );
  assert.equal(await adapter.read(registryPath), before);

  const paper = reopened.snapshot.papers.find(item => item.title === "卷一");
  await adapter.remove(paper.path);
  await assert.rejects(
    reopened.removeDeletedPaper(paper.path, paper.id, "2.11.0"),
    /时间戳/,
  );
});

test("R13p: 撤销导入失败时笔记本文件必须保持原样", async () => {
  const { adapter, store } = await memoryVault();
  const first = await store.importPaper("甲", [question]);
  await new Promise(resolve => setTimeout(resolve, 20));
  const second = await store.importPaper("乙", [question]);
  await new Promise(resolve => setTimeout(resolve, 20));
  const undos = await store.listImportUndos();
  await store.undoImport(undos.find(item => item.paper.title === "乙"));

  const notebookText = await adapter.read(first.paper.nb_path);
  const realWrite = adapter.write.bind(adapter);
  adapter.write = async (path, ...rest) => {
    if (path.endsWith("pending-save.json.tmp")) throw new Error("模拟写入失败");
    return realWrite(path, ...rest);
  };
  const firstRecord = (await store.listImportUndos()).find(item => item.paper.title === "甲");
  await assert.rejects(store.undoImport(firstRecord));
  adapter.write = realWrite;
  assert.equal(await adapter.read(first.paper.nb_path), notebookText);
});

test("R13q: 重复的笔记 ID 不得让主题下出现多余条目", async () => {
  const { store, adapter } = await withOneMistake();
  const file = await store.createTopicNote("语法", "# 原文");
  const content = await adapter.read(file.path);
  await adapter.write("副本.md", content);
  const third = content.replace(/note_id: "[^"]+"/, 'note_id: "kn_third_0001"');
  await adapter.write("第三篇.md", third);

  await store.readTopicNote("语法");
  assert.equal(store.snapshot.knowledge.notes.length, 1);
});

test("R13r: 导入后题库题目被编辑时，撤销导入必须被拒绝", async () => {
  const { adapter, store } = await memoryVault();
  await store.importPaper("甲", [question]);
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({ ...previous, answer: "was", explain: "手写解析", tags: ["新标签"] }, previous);
  const record = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  assert.ok(record.plan.messages.some(message => /题目在导入后已被修改/.test(message)));
  await assert.rejects(() => store.undoImport(record));
  assert.ok(store.snapshot.questions.some(q => q.id === previous.id));
});

test("R13s: 升级前文件与题库已同步改题的旧手写卷，升级后仍可打开", async () => {
  const { adapter, store, open } = await memoryVault();
  const { paper } = await openHandwritten(store, adapter, "I ___ here.");
  await stripSourceBasis(adapter);
  const editedPaper = (await adapter.read(paper.path)).replaceAll("here.", "there.");
  await adapter.write(paper.path, editedPaper);
  const qpath = store.path("questions.json");
  await adapter.write(qpath, (await adapter.read(qpath)).replaceAll("here.", "there."));

  const reopened = await open();
  const preview = await reopened.previewMarkdown(paper.id, "paper");
  assert.equal(preview.body, editedPaper);
});

test("R13t: 题库未展示的题目被编辑时，撤销导入必须被拒绝", async () => {
  const { store } = await memoryVault();
  await store.importPaper("甲", [{ ...question, student_answer: "am" }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({ ...previous, explain: "手写解析", tags: ["新标签"] }, previous);
  const record = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  assert.ok(record.plan.messages.some(message => /题目在导入后已被修改/.test(message)));
  await assert.rejects(() => store.undoImport(record));
  assert.ok(store.snapshot.questions.some(q => q.explain === "手写解析"));
});

test("R13u: 旧注册记录缺少 question_snapshot 时保持严格拒绝", async () => {
  const { adapter, store } = await memoryVault();
  await store.importPaper("甲", [{ ...question, student_answer: "am" }]);
  const registryPath = store.path("import_registry.json");
  const registry = JSON.parse(await adapter.read(registryPath));
  delete registry.records[0].question_snapshot;
  await adapter.write(registryPath, JSON.stringify(registry));
  await new Promise(resolve => setTimeout(resolve, 20));
  const previous = store.snapshot.questions[0];
  await store.saveQuestion({ ...previous, explain: "手写解析", tags: ["新标签"] }, previous);
  const record = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  await assert.rejects(() => store.undoImport(record));
  assert.ok(store.snapshot.questions.some(q => q.explain === "手写解析"));
});

test("R13v: 导入后产生复习卡片时，撤销导入必须被拒绝", async () => {
  const { store } = await memoryVault();
  const { paper } = await store.importPaper("甲", [{ ...question, student_answer: "am" }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  const qid = store.snapshot.questions[0].qid;
  await store.judge(qid, paper.id, false, "are", "auto");
  const record = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  assert.ok(record.plan.messages.some(message => /复习计划在导入后已变化/.test(message)));
  await assert.rejects(() => store.undoImport(record));
  assert.ok(store.snapshot.cards.some(card => card.qid === qid));
});

test("R13w: 其他导入产生复习卡片时，撤销导入必须被拒绝", async () => {
  const { store } = await memoryVault();
  await store.importPaper("甲", [{ ...question, student_answer: "am" }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  // 导入乙（答错的题目）本身就会创建复习卡片，无需判分
  await store.importPaper("乙", [question]);
  const record = (await store.listImportUndos()).find(record => record.paper.title === "甲");
  assert.ok(record.plan.messages.some(message => /复习计划在导入后已变化/.test(message)));
  await assert.rejects(() => store.undoImport(record));
  assert.ok(store.snapshot.cards.length > 0);
});

test("R13x: 仅标签变更且未重写题库时不阻止撤销导入", async () => {
  const { adapter, store, open } = await memoryVault();
  const { paper } = await store.importPaper("甲", [question]);
  const path = store.path("questions.json");
  const list = JSON.parse(await adapter.read(path));
  list[0].tags = ["时态"];
  await adapter.write(path, JSON.stringify(list, null, 2));
  const reopened = await open();
  const record = (await reopened.listImportUndos()).find(r => r.paper.title === "甲");
  assert.deepEqual(record.plan.messages, []);
  await reopened.undoImport(record);
  assert.equal(reopened.snapshot.papers.length, 0);
  assert.ok(paper);
});

test("R13y: 导入后新增正确作答记录时撤销导入必须被拒绝", async () => {
  const { store } = await memoryVault();
  const { paper } = await store.importPaper("甲", [{ ...question, student_answer: "am" }]);
  await new Promise(resolve => setTimeout(resolve, 20));
  await store.judge(store.snapshot.questions[0].qid, paper.id, false, "am", "auto");
  const record = (await store.listImportUndos()).find(r => r.paper.title === "甲");
  assert.ok(record.plan.messages.some(message => /导入后已有新的作答记录/.test(message)));
  await assert.rejects(() => store.undoImport(record));
  assert.equal(store.snapshot.papers.length, 1);
});

test("R13z: 撤销导入后在同一路径重新导入相同草稿必须成功且撤销记录无警告", async () => {
  const { adapter, store } = await memoryVault();
  const { path } = await store.createPaperDraft("甲");
  await store.importPaper("甲", [question], path, await adapter.read(path));
  const first = (await store.listImportUndos()).find(r => r.paper.title === "甲");
  await store.undoImport(first);
  await new Promise(resolve => setTimeout(resolve, 20));
  await store.importPaper("甲", [question], path, await adapter.read(path));
  const record = (await store.listImportUndos()).find(r => r.paper.title === "甲");
  assert.deepEqual(record.plan.messages, []);
  await store.undoImport(record);
  assert.equal(store.snapshot.papers.length, 0);
});

async function runR15P(mode, share, missing) {
  const v = await memoryVault();
  if (share) await v.store.importPaper("乙", [{ ...question, student_answer: "" }]);
  const draft = await v.store.createPaperDraft("甲");
  const { paper } = await v.store.importPaper("甲", [question], draft.path, await v.adapter.read(draft.path));
  const qid = v.store.snapshot.questions[0].qid;
  const facts = [structuredClone(v.store.snapshot.attempts[0])];
  const pack = await v.store.createPracticePackage("甲", [{ qid, paperId: paper.id }], v.store.dataFolder);
  await submitPractice(v.store, pack, [{ qid, answer: "am" }], v.store.dataFolder);
  facts.push(structuredClone(v.store.snapshot.attempts.at(-1)));
  const nb = v.store.snapshot.papers.find(p => p.id === paper.id).nb_path;
  await v.adapter.remove(draft.path);
  await v.store.removeDeletedPaper(draft.path, paper.id, "2.12.0");
  await v.adapter.remove(nb);
  const reQ = mode === "none" ? null
    : mode === "same-wrong" ? { ...question, student_answer: "is" }
    : { ...question, stem: "He ___ there.", answer: "is", student_answer: mode === "other-wrong" ? "are" : "" };
  if (reQ) {
    const draft2 = await v.store.createPaperDraft("甲");
    const re = await v.store.importPaper("甲", [reQ], draft2.path, await v.adapter.read(draft2.path));
    assert.equal(re.paper.id, paper.id);
    if (reQ.student_answer !== "") facts.push(structuredClone(v.store.snapshot.attempts.at(-1)));
  }
  if (missing) await v.adapter.remove(pack.studentPath);
  const src = await v.open();
  assert.deepEqual(src.snapshot.attempts, facts);
  const refs = src.snapshot.attempts.filter(a => a.practice_id).map(a => [a.practice_id, a.qid]);
  assert.deepEqual(refs, [[pack.id, qid]]);
  const report = await src.reconcile();
  assert.equal(report.practice.recorded, 1);
  let backup = await src.createBackup("2.12.0");
  assert.deepEqual(backup.data.attempts, facts);
  const paperIds = backup.data.papers.map(p => p.id);
  for (let round = 0; round < 2; round++) {
    const target = await memoryVault();
    const raw = JSON.stringify(backup);
    const plan = await target.store.previewBackupImport(raw);
    assert.equal(plan.valid, true, plan.error);
    assert.deepEqual(plan.selection.attempts, facts.map(a => a.attempt_id));
    await target.store.importBackup(raw);
    const reopened = await target.open();
    assert.deepEqual(reopened.snapshot.attempts, facts);
    const rr = await reopened.reconcile();
    assert.deepEqual(rr.issues, report.issues);
    assert.equal(rr.practice.recorded, 1);
    const again = await reopened.importBackup(raw);
    assert.equal(again.added, 0);
    assert.equal(again.assetsCreated, 0);
    const prevAssets = structuredClone(backup.assets);
    backup = await reopened.createBackup("2.12.0");
    assert.deepEqual(backup.assets, prevAssets);
  }
  assert.deepEqual(backup.data.attempts, facts);
  assert.deepEqual(backup.data.papers.map(p => p.id), paperIds);
}
for (const mode of ["none", "same-wrong", "other-wrong", "other-blank"]) {
  for (const share of [false, true]) {
    for (const missing of [false, true]) {
      test(`R15P: 重练删除后重导 mode=${mode} share=${share} missing=${missing} 经共享与两轮空库迁移保持一致`, async () => {
        await runR15P(mode, share, missing);
      });
    }
  }
}
test("R14L: 时钟回拨后新增正确作答仍阻止撤销", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("甲", [{ ...question, student_answer: "" }]);
  await vault.store.judge(vault.store.snapshot.questions[0].qid, paper.id, true, "am", "auto");
  const attempt = JSON.parse(vault.files.get("data/attempts.jsonl"));
  attempt.timestamp = "2001-01-01T00:00:00.000Z";
  vault.files.set("data/attempts.jsonl", JSON.stringify(attempt) + "\n");
  const reopened = await vault.open();
  assert.equal(reopened.snapshot.attempts[0].timestamp, attempt.timestamp);
  assert.equal(reopened.snapshot.attempts[0].is_correct, true);
  const [record] = await reopened.listImportUndos();
  assert.match(record.plan.error, /导入后已有新的作答记录/);
  const disk = new Map(vault.files);
  await assert.rejects(reopened.undoImport(record), /导入后已有新的作答记录/);
  assert.deepEqual(vault.files, disk);
});

test("R14B 两轮删除放回恢复后唯一错答流水原字节保持且删除登记消费", async () => {
  const vault = await withOneMistake();
  const store0 = vault.store;
  const qid = store0.snapshot.questions[0].qid;
  const paperPath = vault.paper.path;
  const source = await vault.adapter.read(paperPath);
  const originalAttempts = await vault.adapter.read("data/attempts.jsonl");
  const oldLinks = structuredClone(store0.snapshot.paper_links);

  let store = store0;
  for (let i = 0; i < 2; i++) {
    await vault.adapter.remove(paperPath);
    await store.removeDeletedPaper(paperPath, vault.paper.id, "2.12.0");
    // 放回原卷后按登记恢复
    await vault.adapter.write(paperPath, source);
    const entries = await store.listDeletedPapers();
    assert.equal(entries.length, 1);
    await store.restoreDeletedPaper(entries[0]);
    store = await vault.open();
  }

  assert.equal((await store.listDeletedPapers()).length, 0);
  assert.equal(await vault.adapter.read("data/attempts.jsonl"), originalAttempts);
  assert.deepEqual(store.snapshot.paper_links, oldLinks);
  assert.equal(store.snapshot.attempts.length, 1);
  assert.equal(store.snapshot.cards.length, 1);
  assert.equal(store.snapshot.cards[0].qid, qid);
  assert.equal(store.snapshot.questions.length, 1);
  assert.equal(store.snapshot.questions[0].qid, qid);
  assert.deepEqual((await store.reconcile()).issues, []);
});

test("R14I 备份导出导回后数据一致且二次导入零新增", async () => {
  const vault = await memoryVault();
  const { paper } = await vault.store.importPaper("卷一", [
    { ...question, tags: ["语法", "错因/审题"] },
    pendingSub({ order: 3, stem: "证明勾股定理", tags: ["数学"] }),
  ]);
  const qid = vault.store.snapshot.questions[0].qid;
  await vault.store.judge(qid, paper.id, false, "are", "auto");
  await vault.store.completeRound();
  await vault.store.createTopicNote("语法", "# 语法");
  await vault.store.createPracticePackage("卷一", [{ qid, paperId: paper.id }], vault.store.dataFolder);
  const backup = await vault.store.createBackup("2.12.0");

  const target = await memoryVault();
  const raw = JSON.stringify(backup);
  const first = await target.store.importBackup(raw);
  assert.ok(first.added > 0);
  const reopened = await target.open();
  const second = await reopened.createBackup("2.12.0");

  assert.deepEqual(second.data, backup.data);
  assert.deepEqual(second.assets, backup.assets);
  assert.equal(second.assets.length, 5);
  assert.equal(second.data.rounds.length, 1);
  assert.equal(second.data.attempts.length, 2);
  assert.equal(second.data.pending_reviews.length, 1);
  assert.deepEqual(reopened.snapshot.daily_log, vault.store.snapshot.daily_log);
  assert.deepEqual(await reopened.listImportUndos(), []);
  assert.deepEqual((await reopened.reconcile()).issues, []);

  const again = await reopened.importBackup(raw);
  assert.equal(again.added, 0);
  assert.equal(again.assetsCreated, 0);
});

test("d R14J1 备份中找不到来源的作答预检提示且不导回", async () => {
  const vault = await withOneMistake();
  const backup = await vault.store.createBackup("2.11.0");
  const base = backup.data.attempts[0];

  // 用展开运算符构造两条缺来源的作答，不改动原有记录
  backup.data.attempts.push(
    { ...base, attempt_id: base.attempt_id + "-no-paper", paper_id: "lost" },
    { ...base, attempt_id: base.attempt_id + "-no-both", paper_id: "lost", qid: "missing" },
  );
  backup.counts.attempts = 3;

  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  assert.equal(plan.counts.attempts.invalid, 2);
  assert.ok(plan.messages.some(m => m.includes("2 条作答找不到来源卷")));

  await target.store.importBackup(raw);
  assert.equal(target.store.snapshot.attempts.length, 1);
  assert.equal(target.store.snapshot.attempts[0].attempt_id, base.attempt_id);

  // 二次导回无新增
  const again = await target.store.importBackup(raw);
  assert.equal(again.added, 0);
  assert.equal(again.assetsCreated, 0);
  assert.equal(target.store.snapshot.attempts.length, 1);
});

test("R15S 挂错卷的错答整体拒收，错因错挂不影响合法数据", async () => {
  const vault = await memoryVault();
  await vault.store.importPaper("卷一", [{ ...question, tags: ["语法", "错因/审题"] }]);
  await vault.store.importPaper("卷二", [{ ...question, stem: "You ___ there.", answer: "are", student_answer: "" }]);
  assert.equal(vault.store.snapshot.attempts.length, 1);
  assert.equal(vault.store.snapshot.cards.length, 1);
  assert.equal(Object.keys(vault.store.snapshot.knowledge.causes).length, 1);
  const good = await vault.store.createBackup("2.12.0");

  const ctrl = await memoryVault();
  const ctrlRes = await ctrl.store.importBackup(JSON.stringify(good));
  assert.ok(ctrlRes.added > 0);
  assert.deepEqual(ctrl.store.snapshot.cards, good.data.cards);

  const bad = structuredClone(good);
  bad.data.attempts[0].paper_id = bad.data.papers.find(p => p.id !== bad.data.attempts[0].paper_id).id;
  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(JSON.stringify(bad));
  assert.equal(plan.counts.attempts.invalid, 1);
  assert.equal(plan.counts.cards.invalid, 1);
  assert.equal(plan.counts.causes.invalid, 1);
  assert.equal(plan.counts.cards.added, 0);
  assert.equal(plan.counts.causes.added, 0);
  await target.store.importBackup(JSON.stringify(bad));
  const reopened = await target.open();
  assert.equal(reopened.snapshot.attempts.length, 0);
  assert.equal(reopened.snapshot.cards.length, 0);
  assert.equal(Object.keys(reopened.snapshot.knowledge.causes).length, 0);
  assert.deepEqual(reopened.snapshot.daily_log, {});
  assert.equal((await reopened.reconcile()).issues.filter(i => i.key === "schedule_mismatches").length, 0);

  const again = await reopened.importBackup(JSON.stringify(good));
  assert.equal(reopened.snapshot.cards.length, 1);
  assert.ok(again.added > 0);

  const variant = structuredClone(good);
  const orig = variant.data.attempts[0];
  variant.data.attempts.push({ ...orig, attempt_id: orig.attempt_id + "-x", paper_id: variant.data.papers.find(p => p.id !== orig.paper_id).id });
  const vTarget = await memoryVault();
  const vPlan = await vTarget.store.previewBackupImport(JSON.stringify(variant));
  assert.equal(vPlan.counts.attempts.invalid, 1);
  await vTarget.store.importBackup(JSON.stringify(variant));
  assert.equal(vTarget.store.snapshot.attempts.length, 1);
  assert.equal(vTarget.store.snapshot.cards.length, 1);
  const vReopen = await vTarget.open();
  assert.deepEqual((await vReopen.reconcile()).issues, []);
});

test("R15S 同题两次错答拒收其中一次时按留下的错答保留卡", async () => {
  const vault = await memoryVault();
  const imported = await vault.store.importPaper("甲", [{ ...question, tags: ["语法", "错因/审题"] }]);
  const qid = vault.store.snapshot.questions[0].qid;
  const keptAttempt = structuredClone(vault.store.snapshot.attempts[0]);
  const keptCard = structuredClone(vault.store.snapshot.cards[0]);
  const keptCauses = structuredClone(vault.store.snapshot.knowledge.causes);
  const keptDaily = structuredClone(vault.store.snapshot.daily_log);
  const partial = JSON.stringify(await vault.store.createBackup("2.12.0"));
  await vault.store.judge(qid, imported.paper.id, false, "be", "auto");
  const backup = await vault.store.createBackup("2.12.0");
  const rejectedId = backup.data.attempts[1].attempt_id;
  backup.data.attempts[1].paper_id = "paper-missing";
  backup.data.knowledge.causes[rejectedId] = ["不该导入"];
  const raw = JSON.stringify(backup);

  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  assert.equal(plan.counts.attempts.added, 1);
  assert.equal(plan.counts.attempts.invalid, 1);
  assert.equal(plan.counts.cards.added, 1);
  assert.equal(plan.counts.cards.invalid, 0);
  assert.equal(plan.counts.causes.added, 1);
  assert.equal(plan.counts.causes.invalid, 1);
  await target.store.importBackup(raw);
  const reopened = await target.open();
  assert.deepEqual(reopened.snapshot.attempts, [keptAttempt]);
  assert.deepEqual(reopened.snapshot.cards, [keptCard]);
  assert.deepEqual(reopened.snapshot.knowledge.causes, keptCauses);
  assert.deepEqual(reopened.snapshot.daily_log, keptDaily);
  assert.equal(Object.hasOwn(reopened.snapshot.knowledge.causes, rejectedId), false);
  assert.deepEqual((await reopened.reconcile()).issues, []);

  const local = await memoryVault();
  await local.store.importBackup(partial);
  const localCards = structuredClone(local.store.snapshot.cards);
  const localAttempts = structuredClone(local.store.snapshot.attempts);
  await local.store.importBackup(raw);
  const localReopened = await local.open();
  assert.deepEqual(localReopened.snapshot.cards, localCards);
  assert.deepEqual(localReopened.snapshot.attempts, localAttempts);
  assert.equal(Object.hasOwn(localReopened.snapshot.knowledge.causes, rejectedId), false);
});

test("d R14J2 挂错卷的作答不被认作合法历史", async () => {
  const vault = await memoryVault();
  const { paper: paperA } = await vault.store.importPaper("卷一", [{ ...question, student_answer: "" }]);
  const qidA = vault.store.snapshot.questions[0].qid;
  await vault.store.importPaper("卷二", [{ ...question, stem: "You ___ there.", answer: "are", student_answer: "" }]);
  await vault.store.judge(qidA, paperA.id, true, "am", "auto");

  // 导出后把该作答的 paper_id 改为乙卷，qid 仍是甲卷的题
  const backup = await vault.store.createBackup("2.11.0");
  assert.equal(backup.data.attempts.length, 1);
  backup.data.attempts[0].paper_id = backup.data.papers.find(p => p.id !== paperA.id).id;
  const raw = JSON.stringify(backup);

  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  assert.equal(plan.counts.attempts.invalid, 1);
  await target.store.importBackup(raw);
  assert.equal(target.store.snapshot.attempts.length, 0);

  // 重开后确认仍无作答
  const reopened = await target.open();
  assert.equal(reopened.snapshot.attempts.length, 0);
});

test("d R14J3 篡改撤销记录来源卷后原作答失去合法性", async () => {
  const undoVault = await withOneMistake();
  const record = (await undoVault.store.listImportUndos()).at(-1);
  await undoVault.store.undoImport(record);

  const undoBackup = await undoVault.store.createBackup("2.11.0");
  assert.equal(undoBackup.data.attempts.length, 1);
  undoBackup.data.undone_imports[0].paper_id = "different";
  const raw = JSON.stringify(undoBackup);

  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  assert.equal(plan.counts.attempts.invalid, 1);
  await target.store.importBackup(raw);
  assert.equal(target.store.snapshot.attempts.length, 0);
});

test("R14M: 同题旧史下 undo/delete 后连续两次空库转移保持一致", async () => {
  for (const how of ["undo", "delete"]) {
    const v = await memoryVault();
    await v.store.importPaper("共用", [{ ...question }]);
    const draft = await v.store.createPaperDraft("甲");
    const { paper } = await v.store.importPaper(
      "甲",
      [{ ...question }],
      draft.path,
      await v.adapter.read(draft.path),
    );

    if (how === "undo") {
      await v.store.undoImport(
        (await v.store.listImportUndos()).find(r => r.paper.title === "甲"),
      );
    } else {
      const nb = v.store.snapshot.papers.find(p => p.id === paper.id).nb_path;
      await v.adapter.remove(draft.path);
      await v.store.removeDeletedPaper(draft.path, paper.id, "2.12.0");
      await v.adapter.remove(nb);
      await v.store.createPaperDraft("甲");
    }
    await v.store.importPaper("甲", [{ ...question, stem: "He ___ there.", answer: "is", student_answer: "are" }], draft.path, await v.adapter.read(draft.path));

    const original = await v.store.createBackup("2.12.0");
    assert.equal(original.data.attempts.length, 3);
    let backup = original;
    for (let i = 0; i < 2; i++) {
      const target = await memoryVault();
      await target.store.importBackup(JSON.stringify(backup));
      const reopened = await target.open();
      backup = await reopened.createBackup("2.12.0");
      assert.deepEqual(backup.data.attempts, original.data.attempts);
      assert.deepEqual(backup.data.cards, original.data.cards);
      assert.deepEqual(backup.data.deletion_records, original.data.deletion_records);
      assert.deepEqual(backup.data.undone_imports, original.data.undone_imports);
      assert.deepEqual((await reopened.reconcile()).issues, []);
    }
    const latest = (await v.store.listImportUndos()).at(-1);
    assert.equal(latest.plan.valid, true, latest.plan.error);
  }
});

test("R14N: 同路径重导空白卷允许撤销，后续新增作答则阻断", async () => {
  const v = await memoryVault();
  const { path } = await v.store.createPaperDraft("甲");
  const { paper } = await v.store.importPaper(
    "甲",
    [{ ...question }],
    path,
    await v.adapter.read(path),
  );
  const qid = v.store.snapshot.questions[0].qid;

  await v.adapter.remove(path);
  await v.store.removeDeletedPaper(path, paper.id, "2.12.0");
  await v.adapter.remove(paper.nb_path);
  await v.store.createPaperDraft("甲");
  await v.store.importPaper(
    "甲",
    [{ ...question, student_answer: "" }],
    path,
    await v.adapter.read(path),
  );

  const latest = (await v.store.listImportUndos()).at(-1);
  assert.equal(latest.plan.valid, true, latest.plan.error);

  await v.store.judge(qid, paper.id, true, "am", "auto");

  await assert.rejects(
    v.store.undoImport(latest),
    /导入后已有新的作答/,
  );

  const reopened = await v.open();
  assert.equal(reopened.snapshot.attempts.length, 2);
});

test("R15R: 空目标库预检通过后外部笔记占位，导入必须拒绝且文件不变", async () => {
  const src = await withOneMistake();
  const backup = await src.store.createBackup();
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  assert.equal(plan.valid, true);
  await target.adapter.write(src.paper.path, "# 外部笔记");
  const copy = new Map(target.files);
  await assert.rejects(() => target.store.importBackup(raw, plan));
  assert.deepEqual(new Map(target.files), copy);
});

test("R15Q: 预检通过后篡改备份正文使计划失效，导入必须拒绝且零md残留", async () => {
  const src = await withOneMistake();
  const backup = await src.store.createBackup();
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const plan = await target.store.previewBackupImport(raw);
  backup.assets[0].content += "x";
  await assert.rejects(() => target.store.importBackup(JSON.stringify(backup), plan));
  assert.equal([...target.files.keys()].filter(p => p.endsWith(".md")).length, 0);
});

test("R15R2: 篡改随卷本/原卷/登记路径后导回必须拒绝且不写任何md", async () => {
  const src = await withOneMistake();
  const backup = await src.store.createBackup();
  const paperAsset = backup.assets.find(a => a.role === "paper");
  const volAsset = backup.assets.find(a => a.role === "notebook");
  assert.ok(paperAsset && volAsset);
  const cases = [];
  {
    const b = structuredClone(backup);
    b.assets.find(a => a.role === "notebook").content = "# 普通笔记";
    cases.push(b);
  }
  {
    const b = structuredClone(backup);
    b.assets.find(a => a.role === "paper").content = volAsset.content;
    cases.push(b);
  }
  {
    const b = structuredClone(backup);
    b.data.papers[0].nb_path = ".obsidian/other.md";
    b.assets.find(a => a.role === "notebook").path = b.data.papers[0].nb_path;
    cases.push(b);
  }
  for (const mut of cases) {
    const target = await memoryVault();
    const before = target.store.snapshot;
    await assert.rejects(target.store.importBackup(JSON.stringify(mut)));
    assert.equal([...target.files.keys()].filter(p => p.endsWith(".md")).length, 0);
    assert.deepEqual(target.store.snapshot, before);
  }
});

test("R15Q2: 日志改名后快照可重放一致，篡改日志登记路径必须拒绝零残留", async () => {
  const src = await withOneMistake();
  const qid = src.store.snapshot.questions[0].qid;
  await src.store.createTopicNote("语法", "# 语法");
  await src.store.createPracticePackage("卷一", [{ qid, paperId: src.paper.id }], src.store.dataFolder);
  await src.store.completeRound();
  const backup = await src.store.createBackup();
  assert.equal(backup.assets.length, 5);
  assert.ok(backup.assets.every(a => a.content));
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const journal = journalFile(target.store);
  let snapshot = null;
  const rename = target.adapter.rename.bind(target.adapter);
  target.adapter.rename = async (from, to) => {
    const r = await rename(from, to);
    if (to === journal) snapshot = new Map(target.files);
    return r;
  };
  await target.store.importBackup(raw);
  assert.ok(snapshot);
  const replay = await memoryVault();
  replay.files.clear();
  for (const [k, v] of snapshot) replay.files.set(k, v);
  const s1 = await replay.open();
  assert.ok(s1);
  const s2 = await replay.open();
  assert.ok(s2);
  const again = await s2.createBackup("2.12.0");
  assert.deepEqual(again.data, backup.data);
  assert.deepEqual(again.assets, backup.assets);
  const evil = await memoryVault();
  evil.files.clear();
  for (const [k, v] of snapshot) evil.files.set(k, v);
  const tampered = JSON.parse(evil.files.get(journal));
  tampered.files[0].path = "外部.md";
  evil.files.set(journal, JSON.stringify(tampered));
  await assert.rejects(evil.open());
  assert.equal([...evil.files.keys()].filter(p => p.endsWith(".md")).length, 0);
  assert.ok(evil.files.has(journal));
});

test("R15Q: 写journalTmp之前抛错无残留md", async () => {
  const src = await withOneMistake();
  const backup = await src.store.createBackup();
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const original = target.adapter.write.bind(target.adapter);
  const tmpPath = journalTmp(target.store);
  target.adapter.write = async (path, text) => {
    if (path === tmpPath) throw new Error("写入中断");
    return original(path, text);
  };
  await assert.rejects(() => target.store.importBackup(raw));
  assert.ok(![...target.files.keys()].some(p => p.endsWith(".md")));
});

test("R15Q: 步骤快照可独立还原为一致状态并拒绝外部占位", async () => {
  const src = await withOneMistake();
  const backup = await src.store.createBackup();
  const raw = JSON.stringify(backup);
  const target = await memoryVault();
  const snapshots = [];
  for (const name of [...mutatingNames, "mkdir"]) {
    const original = target.adapter[name].bind(target.adapter);
    target.adapter[name] = async (...args) => {
      snapshots.push(new Map(target.files));
      const result = await original(...args);
      snapshots.push(new Map(target.files));
      return result;
    };
  }
  const plan = await target.store.previewBackupImport(raw);
  await target.store.importBackup(raw, plan);
  const empty = await memoryVault();
  const restore = async snap => {
    const ctx = await memoryVault();
    ctx.files.clear();
    for (const [k, v] of snap) ctx.files.set(k, v);
    return ctx;
  };
  for (const image of snapshots) {
    const ctx = await restore(image);
    let previous;
    for (let i = 0; i < 2; i++) {
      const store = await ctx.open();
      const expected = store.snapshot.papers.length ? src.store.snapshot : empty.store.snapshot;
      assert.deepEqual(store.snapshot.papers, expected.papers);
      assert.deepEqual(store.snapshot.questions, expected.questions);
      assert.deepEqual(store.snapshot.cards, expected.cards);
      assert.deepEqual(store.snapshot.paper_links, expected.paper_links);
      assert.deepEqual(store.snapshot.attempts, expected.attempts);
      assert.deepEqual(store.snapshot.daily_log, expected.daily_log);
      const md = new Map([...ctx.files].filter(([p]) => p.endsWith(".md")));
      assert.deepEqual(
        md,
        store.snapshot.papers.length
          ? new Map(backup.assets.map(a => [a.path, a.content]))
          : new Map(),
      );
      assert.ok(!ctx.files.has(journalFile(store)));
      if (previous) assert.deepEqual(store.snapshot, previous);
      previous = store.snapshot;
    }
  }
  const snap = snapshots.find(
    s => s.has(journalFile(target.store)) && ![...s.keys()].some(p => p.endsWith(".md")),
  );
  assert.ok(snap, "缺少含正式journalFile且无md的快照");
  const ctx = await restore(snap);
  await ctx.adapter.write(src.paper.path, "外部占位");
  await assert.rejects(() => ctx.open());
  assert.equal(ctx.files.get(src.paper.path), "外部占位");
  assert.ok(ctx.files.has(journalFile(ctx.store)));
});

test("R14O: 同路径同日重导两批，先导入的 record 失效后阻断撤销", async () => {
  const v = await memoryVault();
  const { path } = await v.store.createPaperDraft("甲");
  const { paper } = await v.store.importPaper(
    "甲",
    [{ ...question, student_answer: "am" }],
    path,
    await v.adapter.read(path),
  );

  // 第一批导入后保留旧 record
  const [old] = await v.store.listImportUndos();

  await v.adapter.remove(path);
  await v.store.removeDeletedPaper(path, paper.id, "2.12.0");
  await v.adapter.remove(paper.nb_path);
  await v.store.createPaperDraft("甲");
  await v.store.importPaper(
    "甲",
    [{ ...question, student_answer: "" }],
    path,
    await v.adapter.read(path),
  );

  // 第二批导入后：旧 record 失效，最新 record 有效
  const undos = await v.store.listImportUndos();
  const latest = undos.at(-1);
  assert.equal(undos.length, 2);
  assert.equal(undos[0].plan.valid, false);
  assert.equal(latest.plan.valid, true, latest.plan.error);

  // 旧 record 撤销被阻断，文件映射不变
  const before = new Map(v.files);
  await assert.rejects(v.store.undoImport(old));
  assert.deepEqual(new Map(v.files), before);
});

test("删除重练卷只去掉这份登记，历史和别的文件不动", async () => {
  const gone = await practiceFixture();
  await submitPractice(gone.store, gone.pack, gone.marks, gone.store.dataFolder);
  const history = gone.files.get(gone.store.path("attempts.jsonl"));
  const questions = structuredClone(gone.store.snapshot.questions);
  const cards = structuredClone(gone.store.snapshot.cards);
  const papers = structuredClone(gone.store.snapshot.papers);
  const attempts = structuredClone(gone.store.snapshot.attempts);
  const paperPath = papers[0].path;
  const paperText = gone.files.get(paperPath);
  const notebook = papers[0].nb_path;
  const notebookText = gone.files.get(notebook);
  gone.files.delete(gone.pack.studentPath);
  gone.files.delete(gone.pack.answerPath);
  gone.files.set("papers/普通.md", "# 普通笔记\n");
  assert.equal((await gone.store.inspectPracticePackages())[0].status, "missing");
  await gone.store.removePracticePackage(gone.pack.id);
  assert.deepEqual(await gone.store.inspectPracticePackages(), []);
  assert.equal(gone.files.get(gone.store.path("attempts.jsonl")), history);
  assert.deepEqual(gone.store.snapshot.questions, questions);
  assert.deepEqual(gone.store.snapshot.cards, cards);
  assert.deepEqual(gone.store.snapshot.papers, papers);
  assert.deepEqual(gone.store.snapshot.attempts, attempts);
  assert.equal(gone.files.get(paperPath), paperText);
  assert.equal(gone.files.get(notebook), notebookText);
  assert.equal(gone.files.get("papers/普通.md"), "# 普通笔记\n");

  const live = await practiceFixture();
  await submitPractice(live.store, live.pack, live.marks, live.store.dataFolder);
  const other = await live.store.createPracticePackage("另一卷", live.pack.items, live.store.dataFolder);
  const keptStudent = live.files.get(other.studentPath);
  const keptAnswer = live.files.get(other.answerPath);
  const liveHistory = live.files.get(live.store.path("attempts.jsonl"));
  const liveQuestions = structuredClone(live.store.snapshot.questions);
  const liveAttempts = structuredClone(live.store.snapshot.attempts);
  await live.store.removePracticePackage(live.pack.id);
  assert.equal(live.files.has(live.pack.studentPath), false);
  assert.equal(live.files.has(live.pack.answerPath), false);
  assert.equal(live.files.get(other.studentPath), keptStudent);
  assert.equal(live.files.get(other.answerPath), keptAnswer);
  assert.equal(live.files.get(live.store.path("attempts.jsonl")), liveHistory);
  assert.deepEqual(live.store.snapshot.questions, liveQuestions);
  assert.deepEqual(live.store.snapshot.attempts, liveAttempts);
  assert.deepEqual((await live.store.inspectPracticePackages()).map(item => item.pack.id), [other.id]);

  const blocked = await practiceFixture();
  const copy = "papers/重练包/副本.md";
  blocked.files.set(copy, blocked.files.get(blocked.pack.studentPath));
  assert.equal((await blocked.store.inspectPracticePackages())[0].status, "conflict");
  const blockedFiles = new Map(blocked.files);
  await assert.rejects(blocked.store.removePracticePackage(blocked.pack.id), /不能删除|无法核对|不唯一/);
  assert.deepEqual(new Map(blocked.files), blockedFiles);

  const unread = await practiceFixture();
  const list = unread.adapter.list;
  unread.adapter.list = undefined;
  assert.equal((await unread.store.inspectPracticePackages())[0].status, "unknown");
  const unreadFiles = new Map(unread.files);
  await assert.rejects(unread.store.removePracticePackage(unread.pack.id), /不能删除|无法核对/);
  assert.deepEqual(new Map(unread.files), unreadFiles);
  unread.adapter.list = list;
});

test("学习分析列出仍在复习且答错过的题", async () => {
  const { store } = await memoryVault();
  const imported = await store.importPaper("甲", [{ ...question, tags: ["语法"] }]);
  const qid = store.snapshot.questions[0].qid;
  const today = todayString();
  const active = () => priorityQueueItems(store.snapshot, "active", today).map(item => item.qid);
  assert.deepEqual(active(), [qid]);
  assert.equal(new Set(active()).size, active().length);
  assert.deepEqual(priorityQueueItems(store.snapshot, "leech", today), []);
  assert.deepEqual(priorityQueueItems(store.snapshot, "returned", today), []);
  const pack = await store.createPracticePackage("甲", [{ qid, paperId: imported.paper.id }], store.dataFolder);
  assert.deepEqual(active(), [qid]);
  const inspection = (await store.inspectPracticePackages()).find(item => item.pack.id === pack.id);
  await store.submitPracticeAnswers(pack, [{ qid, answer: "is" }], store.dataFolder, practiceRevision(inspection));
  assert.deepEqual(active(), [qid]);
  await store.importPaper("乙", [{ ...question, stem: "You ___ there.", answer: "are", student_answer: "are", tags: ["语法"] }]);
  assert.deepEqual(active(), [qid]);
  await store.markMastered(qid);
  assert.deepEqual(active(), []);
});

test("交回已填答案入账，答错累计，答对推进复习，另一包同题未交且不新增原卷", async () => {
  const first = await memoryVault();
  const { paper } = await first.store.importPaper("甲", [question]);
  const qid = first.store.snapshot.questions[0].qid;
  const papersBefore = first.store.snapshot.papers.length;
  const card = first.store.snapshot.cards.find(item => item.qid === qid);
  assert.equal(card.schedule.lapses, 1);
  assert.equal(card.schedule.phase, "wrong_review");
  assert.equal(card.in_notebook, true);
  const pack = await first.store.createPracticePackage("甲", [{ qid, paperId: paper.id }], first.store.dataFolder);
  const student = first.files.get(pack.studentPath).replace("______", "am");
  first.files.set(pack.studentPath, student);
  assert.equal(student.includes("**答案：**"), false);
  await submitPractice(first.store, pack, [{ qid, answer: "am" }], first.store.dataFolder);
  const attempt = first.store.snapshot.attempts.find(item => item.practice_id === pack.id);
  assert.equal(attempt.qid, qid);
  assert.equal(attempt.is_correct, true);
  assert.equal(attempt.action_taken.includes("保留该题既有复习状态"), false);
  const nextCard = first.store.snapshot.cards.find(item => item.qid === qid);
  assert.equal(nextCard.in_notebook, false);
  assert.equal(nextCard.schedule.phase, "right_consolidate");
  assert.equal(nextCard.schedule.lapses, 1);
  assert.equal(first.store.snapshot.papers.length, papersBefore);
  assert.equal(first.files.get(pack.studentPath), student);
  assert.equal(practiceAnswerKeyReady(practiceRows(first.store.snapshot, pack)), true);
  const other = await first.store.createPracticePackage("乙包", [{ qid, paperId: paper.id }], first.store.dataFolder);
  assert.equal(practiceRows(first.store.snapshot, other)[0].attempt, undefined);
  assert.equal(practiceAnswerKeyReady(practiceRows(first.store.snapshot, other)), false);

  const wrong = await memoryVault();
  const imported = await wrong.store.importPaper("乙", [question]);
  const wrongQid = wrong.store.snapshot.questions[0].qid;
  const wrongPack = await wrong.store.createPracticePackage("乙", [{ qid: wrongQid, paperId: imported.paper.id }], wrong.store.dataFolder);
  const wrongSheet = wrong.files.get(wrongPack.studentPath).replace("______", "is");
  wrong.files.set(wrongPack.studentPath, wrongSheet);
  await submitPractice(wrong.store, wrongPack, [{ qid: wrongQid, answer: "is" }], wrong.store.dataFolder);
  assert.equal(wrong.store.snapshot.cards.find(item => item.qid === wrongQid).schedule.lapses, 2);
  assert.equal(wrong.store.snapshot.papers.length, 1);

  const pair = await memoryVault();
  const { paper: pairPaper } = await pair.store.importPaper("丙", [
    question,
    { ...question, order: 2, stem: "You ___ there.", answer: "are", student_answer: "is" },
  ]);
  const [left, right] = pair.store.snapshot.questions;
  const pairPack = await pair.store.createPracticePackage("丙", [
    { qid: left.qid, paperId: pairPaper.id },
    { qid: right.qid, paperId: pairPaper.id },
  ], pair.store.dataFolder);
  const filledOnce = pair.files.get(pairPack.studentPath).replace("______", "am");
  assert.equal(filledOnce.includes("______"), true);
  pair.files.set(pairPack.studentPath, filledOnce);
  await submitPractice(pair.store, pairPack, [{ qid: left.qid, answer: "am" }], pair.store.dataFolder);
  const pairRows = practiceRows(pair.store.snapshot, pairPack);
  assert.ok(pairRows.find(row => row.item.qid === left.qid).attempt);
  assert.equal(pairRows.find(row => row.item.qid === right.qid).attempt, undefined);
  assert.equal(practiceAnswerKeyReady(pairRows), false);
  assert.equal(pair.files.get(pairPack.studentPath), filledOnce);
  assert.equal(pair.files.get(pairPack.studentPath).includes("**答案：**"), false);
  assert.equal(pair.store.snapshot.papers.length, 1);
});
