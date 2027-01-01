import { practiceRows, practiceChoice } from "../domain/practice-package";
import type { NotebookState } from "../types";
import { escapeHtml } from "../utils";
import { actionButton, emptyState, linkButton } from "./components";
import { answerGroup, answerText, bindAnswerCard, renderAnswerCard } from "./answer-card";
import { practiceTitle, scopeButton } from "./library-scope";
import { practiceFilters as filters, type PracticeFilter as Filter, type PracticeSession } from "./practice-session";
import type { AnswerActions } from "./library-answers";
import { sourceSummary } from "./practice-sources";

export interface SourceActions {
  viewPaper: (paperId: string, qid?: string) => void;
  reconcile: () => void;
}

function answerRows(state: NotebookState, session: PracticeSession) {
  const { draft, pack } = session;
  return practiceRows(state, pack).map(row => {
    const qid = row.item.qid;
    const value = draft?.values.get(qid) ?? "";
    const question = row.entry?.question;
    const choice = question?.type === "single_choice";
    const display = choice ? practiceChoice(question, value) : value;
    const status: Filter = row.attempt ? "done" : row.problem ? "invalid"
      : draft?.conflicts.has(qid) || (choice && value && !display) || value.trim() === "______" ? "check"
      : value.trim() ? "ready" : "pending";
    return { ...row, qid, value, display, status };
  });
}

function focusAnswer(host: HTMLElement) {
  const target = host.querySelector<HTMLElement>("[data-lib-answer]:checked:enabled, .mn-text-answer:enabled")
    ?? host.querySelector<HTMLElement>("[data-lib-answer]:enabled")
    ?? host.querySelector<HTMLElement>("[data-locate-source]")
    ?? host.querySelector<HTMLElement>("[data-number][aria-pressed=true]");
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

export function renderPracticeReturn(root: HTMLElement, top: HTMLElement, session: PracticeSession,
  beforeLeave: (next: () => void) => void) {
  const back = session.returnTo;
  if (!back) return;
  const status = top.createDiv({ cls: "mn-notebook-head" });
  status.innerHTML = `<span class="mn-page-meta">${escapeHtml(practiceTitle(back.pack))}</span>
    ${actionButton({ label: "返回作答 " + back.heading, size: "sm", attrs: "data-return-practice" })}`;
  const resume = status.querySelector("button");
  resume.onclick = () => beforeLeave(async () => {
    if (session.returnTo !== back) return;
    resume.disabled = true;
    try {
      await session.activate(back.pack, true);
      if (session.answering && session.pack?.id === back.pack.id) focusAnswer(root);
    } finally {
      resume.disabled = false;
    }
  });
}

export function renderPractice(root: HTMLElement, state: NotebookState, session: PracticeSession,
  actions: SourceActions & Pick<AnswerActions, "history" | "render" | "collapsed"> & { hydrate: (root: HTMLElement) => void },
  chooseScope: () => void) {
  const { draft, pack } = session;
  const groupName = answerGroup();
  const host = root.createDiv({ cls: "mn-library-panel" });
  const sources = sourceSummary(state, pack);
  let rows = answerRows(state, session);
  let visible = rows;
  if (!rows.some(row => row.qid === draft?.current && row.status === session.filter)) session.filter = "all";
  const current = () => rows.find(row => row.qid === draft?.current);
  const button = (label: string, attrs: string, primary = false) =>
    actionButton({ label, attrs, size: "sm", variant: primary ? "primary" : "subtle" });

  function navigation() {
    const ready = rows.filter(row => row.status === "ready");
    const next = rows.find(row => row.status === "pending");
    const blocked = session.problem || session.busy || rows.some(row => row.status === "check");
    const counts = Object.entries(filters).map(([key, label]) => {
      const count = key === "all" ? rows.length : rows.filter(row => row.status === key).length;
      return count || key === session.filter ? button(`${label} ${count}`, `data-filter="${key}" aria-pressed="${key === session.filter}"`) : "";
    });
    const tiles = visible.map(row => {
      const active = draft?.current === row.qid;
      return button(`${row.heading}　${filters[row.status]}`, `data-number="${row.heading}" aria-pressed="${active}"`, active);
    });
    const complete = rows.every(row => row.attempt);
    let submit = button(`提交答案（${ready.length} 题）`, "data-submit" + (blocked || !ready.length ? " disabled" : ""), true);
    if (complete) submit = button("打开重练解析卷", "data-answers" + (blocked ? " disabled" : ""), true);
    else if (!ready.length && next && current()?.attempt && !blocked) submit = button("继续补录 " + next.heading, "data-continue", true);
    const controls = host.querySelector<HTMLElement>("[data-navigation]");
    controls.innerHTML = `<div class="mn-notebook-head">
      <div class="mn-button-row">${counts.join("")}</div>
      <div class="mn-button-row">
        ${draft?.canUndo ? linkButton({ label: "撤销上一步", attrs: "data-undo" }) : ""}
        ${draft?.dirty ? linkButton({ label: "放弃修改", attrs: "data-discard" }) : ""}${submit}
      </div></div><div class="mn-button-row mn-practice-numbers" role="group" aria-label="题号">${tiles.join("")}</div>`;
    const numbers = controls.querySelector<HTMLElement>(".mn-practice-numbers");
    const active = numbers.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (active && numbers.scrollHeight > numbers.clientHeight) {
      numbers.scrollTop = active.offsetTop - (numbers.clientHeight - active.offsetHeight) / 2;
    }
  }

  function card() {
    const row = current();
    if (!row || !visible.length) return emptyState("没有符合当前筛选的题目", "", button("清除筛选", 'data-filter="all"'));
    const { entry, attempt, heading, problem, qid, display, value } = row;
    const index = visible.indexOf(row);
    const move = (n: number, label: string) => button(label, `data-move="${n}"${visible[index + n] ? "" : " disabled"}`);
    const conflict = draft.conflicts.get(qid);
    const tools = `<div class="mn-notebook-head">${move(-1, "上一题")}
      ${!attempt && !problem && conflict === undefined ? linkButton({ label: "清除作答", attrs: "data-clear" }) : ""}
      ${move(1, "下一题")}</div>`;
    const manual = attempt?.judge_mode === "manual_mark";
    const recorded = manual && /^\[独立勾[对错]\]$/.test(attempt.student_answer) ? "未记录" : attempt?.student_answer;
    if (problem) {
      const fact = attempt ? `已提交，作答：${recorded}，${attempt.is_correct ? "答对" : "答错"}` : value ? "草稿：" + value : "";
      return emptyState(heading + " " + problem, fact) + tools;
    }
    const resolve = (label: string, side: string, answer: string) =>
      button(label + "：" + escapeHtml(answer ? answerText(entry.question, answer) : "（空白）"), `data-resolve="${side}"`);
    const fileValue = draft.base.get(qid);
    let note = !attempt && fileValue ? `<div class="mn-page-meta">重练卷已填：${escapeHtml(fileValue)}</div>` : "";
    if (conflict !== undefined) {
      note = `<div role="alert" class="mn-stack">两处作答不同，选择要保留的答案。
        ${resolve("重练卷中填写", "file", conflict)}${resolve("本页填写", "local", value)}</div>`;
    } else if (row.status === "check") {
      note = `<div role="alert">请核对作答「${escapeHtml(value)}」，重新填写或清除。</div>`;
    }
    const id = "practice-" + qid;
    return renderAnswerCard({
      question: entry.question, groupName, value: display, locked: session.busy || conflict !== undefined,
      header: { kind: "library", id, collapsed: actions.collapsed.has(id), number: heading,
        sourceAction: linkButton({ label: "定位原题", attrs: 'data-locate-source title="在题库中定位原卷题目"' }),
        context: `${entry.paper.title} Q${row.item.order}　${filters[row.status]}` },
      result: attempt ? { answer: recorded, correct: attempt.is_correct, manual,
        verdict: manual ? `手动标记答${attempt.is_correct ? "对" : "错"}` : undefined } : undefined,
      actionsHtml: note + sources(row.item.paperId) + tools,
    });
  }

  function draw(focus = false) {
    rows = answerRows(state, session);
    visible = rows.filter(row => session.filter === "all" || session.filter === row.status);
    if (draft && visible.length && !visible.includes(current())) draft.current = visible[0].qid;
    const expanded = host.querySelector<HTMLDetailsElement>("[data-sources]")?.open;
    host.innerHTML = `<div class="mn-notebook-head"><div class="mn-notebook-title-group">
      ${button("返回题库", "data-exit")}${scopeButton(practiceTitle(pack), pack.items.length)}</div>
      <div class="mn-button-row">${button("打开重练卷", "data-student")}${button("重新读取", "data-read")}</div></div>
      ${session.problem ? `<div class="mn-operation-notice" role="alert">${escapeHtml(session.problem)}
        ${linkButton({ label: "查看对账", attrs: "data-reconcile-packs" })}</div>` : ""}
      ${session.receipt ? `<div class="mn-page-meta" role="status" data-receipt>${escapeHtml(session.receipt)}</div>` : ""}
      <div class="mn-stack" data-navigation></div>${draft ? card() : ""}`;
    const details = host.querySelector<HTMLDetailsElement>("[data-sources]");
    if (expanded && details) details.open = true;
    navigation();
    actions.hydrate(host);
    bindAnswerCard(host, (qid, value, input) => {
      session.cancelSwitch();
      draft.edit(qid, value, input.type === "text");
      session.receipt = "";
      host.querySelector("[data-receipt]")?.remove();
      rows = answerRows(state, session);
      if (session.filter !== "all" && current()?.status !== session.filter) session.filter = "all";
      visible = rows.filter(row => session.filter === "all" || row.status === session.filter);
      navigation();
      const subtitle = host.querySelector(".mn-card-head-sub");
      if (subtitle) subtitle.textContent = subtitle.textContent.replace(/　[^　]+$/, "　" + filters[current().status]);
      host.querySelectorAll<HTMLButtonElement>("[data-move]").forEach(el => {
        el.disabled = !visible[visible.indexOf(current()) + Number(el.dataset.move)];
      });
      if (input.type === "radio") host.querySelector("[data-lib-answer-row] [role=alert]")?.remove();
    }, () => move(1));
    if (focus) focusAnswer(host);
  }

  function move(step: number) {
    const row = visible[visible.indexOf(current()) + step];
    if (!row) return;
    session.cancelSwitch();
    draft.current = row.qid;
    draw(true);
  }

  host.onkeydown = event => {
    if (event.isComposing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
      || (event.target as HTMLElement).matches("input, textarea, [contenteditable]") || session.busy) return;
    const key = event.key;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault();
      move(key === "ArrowLeft" ? -1 : 1);
    } else if (/^[1-9]$/.test(key)) {
      host.querySelectorAll<HTMLInputElement>("input[type=radio]:enabled")[Number(key) - 1]?.click();
    }
  };
  let openRequest = 0;
  host.onclick = event => {
    const el = (event.target as HTMLElement).closest("button");
    if (!el || session.busy) return;
    session.cancelSwitch();
    const request = ++openRequest;
    const data = el.dataset;
    if ("reconcilePacks" in data) return actions.reconcile();
    if ("scope" in data) return chooseScope();
    if ("exit" in data) return session.leave(actions.render);
    if ("read" in data) return void session.refresh();
    if ("student" in data || "answers" in data) return void session.openFile(pack, "answers" in data);
    if (data.sourcePaper) return actions.viewPaper(data.sourcePaper);
    if (data.sourceFile) return void session.openOriginal(data.sourceFile,
      () => request === openRequest && el.isConnected);
    if (!draft) return;
    if ("locateSource" in data) return actions.viewPaper(current().item.paperId, current().qid);
    if ("history" in data) return actions.history(current().qid);
    if ("move" in data) return move(Number(data.move));
    if ("submit" in data) {
      const ready = rows.filter(row => row.status === "ready");
      const pending = rows.filter(row => row.status === "pending");
      const hidden = ready.filter(row => !visible.includes(row)).length;
      const count = (status: Filter) => rows.filter(row => row.status === status).length;
      const detail = `「${practiceTitle(pack)}」共 ${rows.length} 题。本次提交 ${ready.length} 题（${ready.map(row => row.heading).join("、")}）。`
        + (hidden ? `其中 ${hidden} 题在当前筛选之外。` : "")
        + (pending.length ? `${pending.map(row => row.heading).join("、")} 可稍后补录。` : "")
        + `已提交 ${count("done")} 题，失效 ${count("invalid")} 题。提交后自动判分，已交答案不能修改。`;
      session.submit(ready.map(row => ({ qid: row.qid, answer: row.value.trim() })), detail);
      return;
    }
    if ("discard" in data) return session.confirmDiscard();
    if ("filter" in data) session.filter = data.filter as Filter;
    else if ("number" in data) draft.current = rows.find(row => row.heading === data.number).qid;
    else if ("continue" in data) {
      session.filter = "all";
      draft.current = rows.find(row => row.status === "pending").qid;
    } else if ("undo" in data) {
      session.filter = "all";
      draft.undo();
    } else if ("clear" in data) draft.edit(draft.current, "");
    else if ("resolve" in data) draft.edit(draft.current, data.resolve === "file" ? draft.conflicts.get(draft.current) : current().value);
    else return;
    draw(true);
  };
  draw();
}
