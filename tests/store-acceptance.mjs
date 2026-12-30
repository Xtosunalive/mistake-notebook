import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

// Obsidian 的 npm 包只有类型声明。运行真实 Store，宿主文件操作只接入内存。
const bundle = await build({
  stdin: {
    contents: `
      export { MistakeNotebookStore } from "./src/mistake-notebook/adapters/store";
      export { todayString } from "./src/mistake-notebook/utils";
      export { reconcileNotebookState } from "./src/mistake-notebook/domain/reconciliation";
      export { planKnowledgeChangeNotes } from "./src/mistake-notebook/domain/knowledge-learning";
      export { TopicAnalysis } from "./src/mistake-notebook/adapters/topic-analysis";
      export { completionUrl, saveConnection } from "./src/mistake-notebook/adapters/topic-model";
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
          export const getFrontMatterInfo = undefined;
          export const parseYaml = yaml => Object.fromEntries(yaml.split("\\n").map(line => {
            const i = line.indexOf(":");
            return [line.slice(0, i), line.slice(i + 1).trim().replace(/^"|"$/g, "")];
          }));
        `,
      }));
    },
  }],
});

const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
const { MistakeNotebookStore, TFile, TopicAnalysis, completionUrl, saveConnection, setResponder, planKnowledgeChangeNotes, todayString } = await import("data:text/javascript;base64," + source);

const question = {
  order: 1, type: "fill_blank", stem: "I ___ here.", answer: "am", student_answer: "is",
  options: [], tags: ["语法"], explain: "",
};

async function memoryVault() {
  const files = new Map();
  const notices = [];
  const adapter = {
    exists: async path => files.has(path),
    mkdir: async path => files.set(path, null),
    write: async (path, text) => files.set(path, text),
    read: async path => {
      assert.ok(files.has(path), path);
      return files.get(path);
    },
    remove: async path => files.delete(path),
    append: async (path, text) => files.set(path, (files.get(path) ?? "") + text),
    rename: async (from, to) => {
      files.set(to, await adapter.read(from));
      files.delete(from);
    },
  };
  const vault = {
    adapter,
    getMarkdownFiles: () => [...files.keys()].filter(path => path.endsWith(".md")).map(path => new TFile(path)),
    getAbstractFileByPath: path => {
      if (typeof files.get(path) === "string") return new TFile(path);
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
  const open = async () => {
    const store = new MistakeNotebookStore({ vault, metadataCache }, () => settings, text => notices.push(text));
    await store.load();
    return store;
  };
  return { adapter, files, open, notices, settings, store: await open() };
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
  files.delete(result.studentPath);
  assert.deepEqual(await store.listPracticePackages(), []);
  files.set(result.studentPath, student);
  files.delete(result.answerPath);
  assert.deepEqual(await store.listPracticePackages(), []);
  files.set(result.answerPath, answers);
  assert.deepEqual(await store.listPracticePackages(), [result]);
  files.delete(result.studentPath);
  await assert.rejects(
    store.submitPracticeMarks(result, [{ qid: result.items[0].qid, correct: true }], store.dataFolder),
    /文件已删除或移动/,
  );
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
  assert.match(files.get(pack.answerPath), /\[\[papers\/另一卷#\^q09-.*\|另一卷 Q9\]\]/);
  files.set(pack.studentPath, "人工修改");
  assert.notEqual((await create()).studentPath, pack.studentPath);
  assert.equal(files.get(pack.studentPath), "人工修改");
  await assert.rejects(store.createPracticePackage("另一卷", [item, item], store.dataFolder), /重复/);
  await assert.rejects(store.createPracticePackage("另一卷", [{ ...item, paperId: "missing" }], store.dataFolder), /失效/);
  await store.submitPracticeMarks(pack, [{ qid: item.qid, correct: true }], store.dataFolder);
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

async function practiceFixture() {
  const vault = await memoryVault();
  const { store } = vault;
  const { paper } = await store.importPaper("模拟卷", ["First", "Second", "Third"].map((stem, index) => ({
    ...question, stem, order: index + 1, student_answer: "",
  })));
  const items = store.snapshot.questions.map(({ qid }) => ({ qid, paperId: paper.id }));
  const pack = await store.createPracticePackage("模拟卷", items, store.dataFolder);
  const marks = items.map(({ qid }, index) => ({ qid, correct: index === 0 }));
  return { ...vault, marks, pack };
}

test("纸面回填按包按题只记一次，未做保持待填，跨次补填可重读", async () => {
  const { store, open, marks, pack, files } = await practiceFixture();
  const path = store.path("practice_packages.json");
  files.set(path, "\uFEFF" + files.get(path).replaceAll("\n", "\r\n"));
  const submit = () => store.submitPracticeMarks(pack, marks.slice(0, 2), store.dataFolder);
  const results = await Promise.allSettled([submit(), submit()]);
  assert.deepEqual(results.map(result => result.status), ["fulfilled", "rejected"]);
  const reopened = await open();
  const [saved] = await reopened.listPracticePackages();
  assert.deepEqual(saved, pack);
  assert.deepEqual(reopened.snapshot.attempts.map(attempt => [attempt.practice_id, attempt.judge_mode, attempt.is_correct]),
    [[pack.id, "manual_mark", true], [pack.id, "manual_mark", false]]);
  assert.deepEqual(Object.values(reopened.snapshot.daily_log), [{ attempts: 2, correct: 1, wrong: 1 }]);
  assert.deepEqual(reopened.snapshot.cards.map(card => card.qid), [marks[1].qid]);
  await assert.rejects(reopened.submitPracticeMarks(saved, marks, "data"), /已回填/);
  await reopened.submitPracticeMarks(saved, marks.slice(2), "data");
  assert.equal((await open()).snapshot.attempts.length, 3);
  assert.equal(reopened.snapshot.rounds.length, 0);
});

test("纸面回填拒绝伪造、越界、切库、重复和过期标答，整批零计分", async () => {
  const { store, pack, marks, files } = await practiceFixture();
  const submit = batch => store.submitPracticeMarks(pack, batch, store.dataFolder);
  await assert.rejects(submit([]), /至少/);
  await assert.rejects(submit([marks[0], marks[0]]), /重复/);
  await assert.rejects(submit([{ ...marks[0], correct: "false" }]), /无效/);
  await assert.rejects(submit([...marks, { qid: "unknown", correct: false }]), /不属于/);
  await assert.rejects(store.submitPracticeMarks({ ...pack, items: [] }, marks, "data"), /清单/);
  await assert.rejects(store.submitPracticeMarks(pack, marks, "other"), /切换/);
  const questions = structuredClone(store.snapshot.questions);
  questions[1].answer = "changed";
  files.set(store.path("questions.json"), JSON.stringify(questions));
  await assert.rejects(submit(marks), /P02.*变更/);
  files.set(store.path("paper_links.json"), "[]");
  await assert.rejects(submit(marks), /失效/);
  assert.equal(files.get(store.path("attempts.jsonl")), "");
  assert.deepEqual(store.snapshot.cards, []);
});

test("纸面批次追加失败可重试，卡片同步中断后恢复不重复追加", async () => {
  const { store, open, marks, pack, adapter } = await practiceFixture();
  const append = adapter.append;
  adapter.append = async () => { throw new Error("追加失败"); };
  await assert.rejects(store.submitPracticeMarks(pack, marks, "data"), /追加失败/);
  assert.equal(store.snapshot.attempts.length, 0);
  adapter.append = append;
  const write = adapter.write;
  adapter.write = async (path, text) => {
    if (path.endsWith("cards.json.tmp")) throw new Error("卡片写入失败");
    await write(path, text);
  };
  await store.submitPracticeMarks(pack, marks, "data");
  assert.ok(await adapter.exists(store.path("pending-save.json")));
  adapter.write = write;
  const recovered = await open();
  await assert.rejects(recovered.submitPracticeMarks(pack, marks, "data"), /已回填/);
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

test("删除原卷保留带标签快照的作答，孤儿清理重写流水并重算每日统计", async () => {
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
  assert.equal(await store.pruneOrphanAttempts(), 2);
  const afterPrune = (await open()).snapshot;
  assert.equal(afterPrune.attempts.length, 0);
  assert.deepEqual(afterPrune.daily_log, {});
  assert.equal(await adapter.read(store.path("attempts.jsonl")), "");
  assert.equal(await store.pruneOrphanAttempts(), 0);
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
  const saved = (await adapter.read(path)).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(saved[0].tags, ["语法"]);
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
  const originalRemove = adapter.remove;
  adapter.remove = async path => {
    if (path === record.source_path || path === record.notebook_path) undoPathFlags.push(ready.isUndoingImportPath(path));
    return originalRemove(path);
  };
  const result = await ready.undoImport(readyList.at(-1));
  adapter.remove = originalRemove;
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
