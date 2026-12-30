/**
 * PRAC2 样稿场景 S1–S11（合成占位数据 + 真实组件）。
 * 组件与类名全部复用 src/mistake-notebook 现有实现：
 *   actionButton / iconButton / searchBox / emptyState / dataTable /
 *   collapsibleCard / pagerHtml / choiceOptions / choiceKey / mn-option / mn-text-answer
 * 仅在 preview 分支使用，不是产品代码；新增组合以 contracts/07.md 为准。
 */

import {
  TABLE_LABELS,
  actionButton,
  collapsibleCard,
  dataTable,
  emptyState,
  iconButton,
  searchBox,
} from "../src/mistake-notebook/ui/components";
import { choiceKey, choiceOptions } from "../src/mistake-notebook/domain/grading";
import { escapeHtml, formatTime, questionDisplayTitle, typeLabel } from "../src/mistake-notebook/utils";
import { packA, packAHistory, packB, papers, questions, type FixturePack } from "./data";

// ---------- 复用真实类名的小工具（与组件库同源写法） ----------

/** 与 components.ts statusPill 输出同构的中立状态徽标。 */
function chip(text: string): string {
  return `<span class="mn-plain-status">${escapeHtml(text)}</span>`;
}

/** 作答槽：与 ui/library-answers.ts answerField 同构（W2 将提取为共享控件）。
 *  真实样式作用域在 .mn-root 下；样稿用 display:contents 的 mn-root 提供作用域，不引入新样式。 */
function answerSlot(
  question: (typeof questions)[string],
  value: string,
  opts: { name: string; locked?: boolean; readFrom?: string } = { name: "p" },
): string {
  const disabled = opts.locked ? " disabled" : "";
  if (question.type !== "single_choice") {
    const placeholder = question.type === "spelling" ? "输入英文拼写" : "填入缺少的词";
    return `<span class="mn-root hn-inline-scope"><input class="mn-text-answer" data-slot="${opts.name}" type="text" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(value)}" autocomplete="off" autocapitalize="off"${disabled}></span>`;
  }
  const correct = choiceKey(question.options!, question.answer);
  return `<span class="mn-root hn-inline-scope"><div class="mn-options">${choiceOptions(question.options!).map(({ key, text }) => {
    const selected = value === key || (!value && key === correct && opts.readFrom === key);
    const style = opts.locked
      ? key === correct ? "is-correct" : selected ? "is-wrong" : "is-dimmed"
      : selected ? "is-selected" : "";
    const mark = opts.locked
      ? key === correct ? chip("正确答案") : selected ? chip("你选的") : ""
      : "";
    return `<label class="mn-option ${style}"><input type="radio" name="mn-slot-${opts.name}" data-slot-option="${key}" value="${escapeHtml(key)}"${selected ? " checked" : ""}${disabled}${opts.locked ? "" : ` aria-keyshortcuts="${key === "A" ? 1 : key === "B" ? 2 : 3}"`}>
      <span class="mn-option-letter">${escapeHtml(key)}</span><span class="mn-option-copy">${escapeHtml(text)}</span>${mark}</label>`;
  }).join("")}</div></span>`;
}

/** 题号队列：复用题库视图分段按钮 mn-text-seg-btn（.mn-library-view-seg）。
 *  真实样式作用域在 .mn-root 下；样稿用 display:contents 的 mn-root 提供作用域，不引入新样式。 */
function queue(items: Array<{ p: string; state: string; active?: boolean }>): string {
  return `<span class="mn-root hn-inline-scope"><span class="mn-library-view-seg mn-practice-queue-demo" role="tablist" aria-label="包内题号">${items.map(item =>
    `<button class="mn-text-seg-btn${item.active ? " is-active" : ""}" type="button" role="tab" aria-selected="${item.active ? "true" : "false"}"><span>${escapeHtml(item.p)}</span><span class="mn-text-seg-count">${escapeHtml(item.state)}</span></button>`).join("")}</span></span>`;
}

/** 五态互斥计数行（07：已回填→失效→需核对→未提交→待回填，全部=五项之和）。 */
function stateCounts(counts: { done?: number; stale?: number; check?: number; unsent?: number; blank?: number }): string {
  const parts = [
    counts.done ? `已回填 ${counts.done}` : "",
    counts.stale ? `失效 ${counts.stale}` : "",
    counts.check ? `需核对 ${counts.check}` : "",
    counts.unsent ? `未提交 ${counts.unsent}` : "",
    counts.blank ? `待回填 ${counts.blank}` : "",
  ].filter(Boolean);
  return `<p class="mn-library-info mn-practice-state-demo">${parts.map(chip).join("")}${chip(`共 ${(counts.done ?? 0) + (counts.stale ?? 0) + (counts.check ?? 0) + (counts.unsent ?? 0) + (counts.blank ?? 0)} 题`)}</p>`;
}

/** AppModal 骨架（与 ui/modals.ts setFrame 同构：.modal 外壳由 Obsidian 提供）。 */
function modal(opts: {
  size?: "sm" | "md" | "lg";
  className?: string;
  header: string;
  body: string;
  footer?: string;
}): string {
  const size = opts.size ?? "md";
  return `<div class="hn-modal-stage"><div class="hn-modal-chrome"><div class="modal">
    <div class="modal-content"><div class="mn-modal mn-app-modal mn-app-modal--${size}${opts.className ? ` ${opts.className}` : ""}">
      <header class="mn-app-modal-head"><div class="mn-app-modal-title-row"><h2 class="mn-app-modal-title">${opts.header}</h2></div></header>
      <div class="mn-app-modal-body">${opts.body}</div>
      ${opts.footer ? `<footer class="mn-app-modal-foot">${opts.footer}</footer>` : ""}
    </div></div>
  </div></div></div>`;
}

/** mn-root 视图面板（宿主为 Obsidian 视图，宽度由样稿脚手架给定）。 */
function view(body: string, width = 720): string {
  return `<div class="hn-view-stage" style="max-width:${width}px"><div class="mn-root">${body}</div></div>`;
}

/** 题库题目行（与 ui/question-library.ts 列表行同构）。 */
function libraryRow(opts: { number: string; stem: string; context?: string; current?: boolean; checked?: boolean }): string {
  return `<div class="mn-library-row${opts.current ? " hn-current-row" : ""}" data-notebook-qid="${escapeHtml(opts.number)}">
    <input type="checkbox" aria-label="选择${escapeHtml(opts.number)}"${opts.checked ? " checked" : ""}${opts.current ? " disabled" : ""}>
    <div><button class="mn-question-link" type="button">${escapeHtml(questionDisplayTitle(opts.stem))}</button>
    <div class="mn-library-info"><span>${escapeHtml(opts.number)}</span><span>${escapeHtml(opts.context ?? "")}</span></div></div>
    <span class="mn-library-actions">${iconButton({ label: "编辑题目", icon: "pencil", attrs: "data-edit" })}</span></div>`;
}

/** 需核对的当前题卡标题行。 */
function questionHead(item: { order: number; qid: string; paperId: string; sourceOrder: number }, extra = ""): string {
  const paper = papers.find(p => p.id === item.paperId)!;
  const question = questions[item.qid];
  return `<div class="mn-library-info"><span>P${String(item.order).padStart(2, "0")}</span><span>${escapeHtml(typeLabel(question.type))}</span><span>来源 ${escapeHtml(paper.title)} Q${item.sourceOrder}</span>${extra}</div>`;
}

function itemOf(pack: FixturePack, order: number) {
  return pack.items.find(entry => entry.order === order)!;
}

// ---------- S1 生成确认与回执（UI-R1-01 / AC-R1-01） ----------

function s1(): string {
  const bulk = `<div class="mn-library-bulk">${chip("已选 3 题")}${actionButton({ label: "练习 3 题", size: "sm", attrs: "disabled" })}${actionButton({ label: "生成重练包", variant: "primary", size: "sm", attrs: "data-practice-pack" })}${actionButton({ label: "取消选择", size: "sm" })}</div>
    <div class="mn-card mn-library-table hn-pick-demo">
      ${libraryRow({ number: "Q7", stem: questions["q-jia-007"].stem, context: "单选 · 示例卷一", checked: true })}
      ${libraryRow({ number: "Q15", stem: questions["q-jia-015"].stem, context: "填空 · 示例卷一", checked: true })}
      ${libraryRow({ number: "Q3", stem: questions["q-yi-003"].stem, context: "拼写 · 乙卷", checked: true })}
    </div>`;
  const confirm = modal({
    size: "lg",
    header: "生成重练包",
    body: `
      <p>已勾选 <strong>3 题</strong>，来自 <strong>2 张卷子</strong>。生成后可随时回到这里回填成绩。</p>
      ${dataTable({
        columns: [
          { key: "paper", label: "来源卷" },
          { key: "total", label: "全卷题数", align: "right" },
          { key: "picked", label: "本次选中", align: "right" },
        ],
        rows: papers.map(paper => ({ paper: escapeHtml(paper.title), total: `${paper.count} 题`, picked: `${paper.selected} 题` })),
        empty: "",
      })}
      <p class="mn-library-info">学生卷和答案解析卷保存在 ${escapeHtml("重练包/")} 目录，文件名按生成时间区分；学生卷不附答案。</p>`,
    footer: `${actionButton({ label: "取消" })}${actionButton({ label: "生成重练包", variant: "primary", attrs: "data-confirm" })}`,
  });
  const receipt = modal({
    size: "lg",
    header: "生成重练包",
    body: `
      <div class="mn-suggestion-row" role="status"><strong>已生成学生卷和答案解析卷</strong>
        <span>共 3 题：示例卷一 2 题、乙卷 1 题。保存在 ${escapeHtml("重练包/")} 目录。</span>
        ${actionButton({ label: "打开纸面回填", variant: "primary", attrs: "data-open-practice" })}${actionButton({ label: "回题库继续选题" })}</div>
      <p class="mn-library-info">勾选已清空，卷子范围仍为「全部卷子」。任一份文件写入失败时，已生成的文件会保留并提示重试。</p>`,
    footer: actionButton({ label: "关闭" }),
  });
  return `${view(`<div class="mn-page-head mn-library-page-head"><h1>题库</h1><div class="mn-library-coverage">${actionButton({ label: "纸面回填", size: "sm" })}${iconButton({ label: "新增题目", icon: "plus" })}</div></div>${bulk}`, 900)}${confirm}${receipt}`;
}

// ---------- S2 列表（UI-R1-02 / AC-R1-02） ----------

function s2(): string {
  const list = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填",
    body: `
      ${searchBox({ placeholder: "搜索学生卷文件名或路径", ariaLabel: "搜索学生卷文件名或路径" })}
      <p role="status">共 2 份，最新生成的在前</p>
      <div data-packs>
        <div class="mn-suggestion-row"><strong>${escapeHtml(packB.studentPath)}</strong>
          <span>${escapeHtml(formatTime(packB.generatedAt))} · 来自 乙卷、示例卷一 · 共 2 题 · 待回填 2 题</span>
          ${actionButton({ label: "回填成绩", variant: "primary" })}</div>
        <div class="mn-suggestion-row hn-stale-row"><strong>${escapeHtml(packA.studentPath)}</strong>
          <span>${escapeHtml(formatTime(packA.generatedAt))} · 来自 示例卷一、乙卷 · 共 3 题 · ${chip("失效 · 不计入待填")}</span>
          <span class="hn-reason">这个位置的文件属于 2026-01-05 重新生成的同名包，旧包身份不符，不能提交或补录。历史 3 次作答仍可查看。</span>
          ${actionButton({ label: "查看详情" })}${actionButton({ label: "转到对账", size: "sm" })}</div>
      </div>`,
  });
  const staleDetail = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填 · 旧包（只读）",
    body: `
      <p role="alert"><strong>文件身份与登记不符</strong>：这对路径已被同名新包使用。旧包不能补录或提交；草稿已保留，可核对后再决定是否重新生成。</p>
      ${stateCounts({ done: 3 })}
      ${dataTable({
        columns: [
          { key: "p", label: "包内题号" },
          { key: "type", label: TABLE_LABELS.type },
          { key: "responded", label: TABLE_LABELS.responded },
          { key: "result", label: TABLE_LABELS.result },
        ],
        rows: packAHistory.map(row => ({
          p: `P${String(row.order).padStart(2, "0")}`,
          type: row.type,
          responded: escapeHtml(row.responded),
          result: row.result === "答对" ? chip("答对") : chip("答错"),
        })),
        empty: "",
      })}
      <p class="mn-library-info">找不到文件的原因和恢复入口见「对账」；恢复唯一匹配后才能继续回填。</p>`,
    footer: `${actionButton({ label: "转到对账" })}${actionButton({ label: "关闭", attrs: "data-close" })}`,
  });
  return `${list}${staleDetail}`;
}

// ---------- S3 对账和历史（UI-R1-03 / AC-R1-03） ----------

function s3(): string {
  const reconcile = view(`
    <div class="mn-page-head mn-library-page-head"><h1>对账</h1><div class="mn-library-coverage">${actionButton({ label: "重新扫描", variant: "primary", size: "sm" })}</div></div>
    <p class="mn-library-info">登记 <span class="mn-num">3</span> 个重练包 · 可用 <span class="mn-num">2</span> 个 · 异常 <span class="mn-num">1</span> 个。对账只读检查，不移动、不删除文件。</p>
    <div class="mn-suggestion-row hn-stale-row"><strong>${escapeHtml(packA.studentPath)}</strong>
      <span>${chip("缺失")} 学生卷与答案解析卷都不在库内（可能被移出或重命名）</span>
      <span class="hn-reason">历史 3 次作答保留只读；找回文件后放回原位置即可恢复回填，不会重复计分。</span>
      ${actionButton({ label: "扫描文件", size: "sm" })}</div>
    <div class="mn-suggestion-row"><strong>${escapeHtml(packB.studentPath)}</strong>
      <span>${chip("正常")} 登记与文件身份一致，与旧包按生成时间区分</span>
      ${actionButton({ label: "查看详情", size: "sm" })}</div>`, 760);
  const history = modal({
    size: "lg",
    header: "作答记录",
    body: dataTable({
      columns: [
        { key: "order", label: TABLE_LABELS.order, width: "36px" },
        { key: "time", label: TABLE_LABELS.time, nowrap: true },
        { key: "type", label: TABLE_LABELS.type, width: "64px" },
        { key: "responded", label: TABLE_LABELS.responded },
        { key: "result", label: TABLE_LABELS.result, width: "96px" },
        { key: "scene", label: TABLE_LABELS.scene, width: "150px" },
      ],
      rows: [
        { order: "3", time: "2026-01-02 10:06", type: "拼写", responded: "necesary", result: chip("答错"), scene: "纸面回填 · 自动" },
        { order: "2", time: "2026-01-02 10:05", type: "填空", responded: "at", result: chip("答对"), scene: "纸面回填 · 自动" },
        { order: "1", time: "2025-12-11 09:30", type: "单选", responded: `<span class="hn-muted">${TABLE_LABELS.responded === "作答" ? "未记录" : "未记录"}</span>`, result: `${chip("答对")} ${chip("手动")}`, scene: "示例卷一 · 手动" },
      ],
      empty: "还没有作答记录",
    }),
  });
  return `${reconcile}${history}`;
}

// ---------- S4 并排对照（UI-R2-01 / AC-R2-01） ----------

function s4(): string {
  const q = questions["q-jia-007"];
  const stem = `<div class="mn-library-info"><span>单选</span><span>来源 示例卷一 Q7</span></div><p class="hn-stem">${escapeHtml(q.stem)}</p>`;
  const review = view(`
    <p class="mn-page-meta">今日复习 · 待重做 5</p>
    ${stem}
    ${answerSlot(q, "", { name: "review" })}
    <div class="hn-actions">${actionButton({ label: "暂停", size: "sm" })}${actionButton({ label: "翻页", size: "sm" })}${actionButton({ label: "提交答案", variant: "primary", size: "sm" })}</div>`, 340);
  const library = view(`
    <p class="mn-page-meta">题库 · 错题作答</p>
    ${stem}
    ${answerSlot(q, "", { name: "library" })}
    <div class="hn-actions">${actionButton({ label: "查看解析", size: "sm" })}${actionButton({ label: "作答记录", size: "sm" })}${actionButton({ label: "提交答案", variant: "primary", size: "sm" })}</div>`, 340);
  const practice = view(`
    <p class="mn-page-meta">纸面回填 · P01</p>
    ${stem}
    <p class="mn-library-info">你的作答已从学生卷读取：are → 显示为 B。可修改。</p>
    ${answerSlot(q, "B", { name: "practice" })}
    <div class="hn-actions">${actionButton({ label: "上一题", size: "sm", attrs: "disabled" })}${actionButton({ label: "下一题", size: "sm" })}${actionButton({ label: "提交答案（2 题）", variant: "primary", size: "sm" })}</div>`, 340);
  return `<div class="hn-grid3">${review}${library}${practice}</div>`;
}

// ---------- S5 录入（UI-R2-02 / AC-R2-02） ----------

function s5(): string {
  const counts = stateCounts({ unsent: 2, blank: 1 });
  const seg = (active: number, states: string[]) => queue(
    ["P01", "P02", "P03"].map((p, index) => ({ p, state: states[index], active: index === active - 1 })),
  );
  const p1 = itemOf(packA, 1);
  const p2 = itemOf(packA, 2);
  const p3 = itemOf(packA, 3);
  const panel = (activeP: number, body: string, extraFooter = "") => modal({
    size: "lg",
    className: "mn-practice-marks",
    header: `纸面回填 · 英语重练-2026-01-02-A`,
    body: `${counts}${seg(activeP, ["未提交", "待回填", "未提交"])}${body}
      <p class="mn-library-info">Enter 切到下一题，不会提交；数字键选择选项仅在选择题可用。</p>`,
    footer: `${actionButton({ label: "返回列表", size: "sm" })}${actionButton({ label: "上一题", size: "sm", attrs: activeP === 1 ? "disabled" : "" })}${actionButton({ label: "下一题", size: "sm", attrs: activeP === 3 ? "disabled" : "" })}${extraFooter}${actionButton({ label: "提交答案（2 题）", variant: "primary" })}`,
  });
  const q1 = questions[p1.qid];
  const q2 = questions[p2.qid];
  const q3 = questions[p3.qid];
  const p01 = panel(1, `
    ${questionHead(p1, chip("未提交"))}
    <p class="hn-stem">${escapeHtml(q1.stem)}</p>
    <p class="mn-library-info">你的作答 · 已从学生卷读取（are 显示为 B），可修改</p>
    ${answerSlot(q1, "B", { name: "p01" })}`);
  const p02 = panel(2, `
    ${questionHead(p2, chip("待回填"))}
    <p class="hn-stem">${escapeHtml(q2.stem)}</p>
    <p class="mn-library-info">你的作答 · 学生卷留了占位，还没有作答；补录或跳过都可以</p>
    ${answerSlot(q2, "", { name: "p02" })}`);
  const p03 = panel(3, `
    ${questionHead(p3, chip("未提交"))}
    <p class="hn-stem">${escapeHtml(q3.stem)}</p>
    <p class="mn-library-info">你的作答 · 已从学生卷读取，原样保留，提交后才判分</p>
    ${answerSlot(q3, "necesary", { name: "p03" })}`);
  return `${p01}${p02}${p03}`;
}

// ---------- S6 两值核对与关闭确认（UI-R2-03 / AC-R2-03） ----------

function s6(): string {
  const p2 = itemOf(packA, 2);
  const q2 = questions[p2.qid];
  const conflict = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填 · 英语重练-2026-01-02-A",
    body: `
      ${stateCounts({ check: 1, unsent: 1, blank: 1 })}
      ${queue([{ p: "P01", state: "未提交" }, { p: "P02", state: "需核对", active: true }, { p: "P03", state: "未提交" }])}
      ${questionHead(p2, chip("需核对"))}
      <p class="hn-stem">${escapeHtml(q2.stem)}</p>
      <p role="status">学生卷在打开后被修改过，与你填写的答案不同。选择保留哪一个，另一边不会丢失，可以再改。</p>
      <div class="hn-grid2">
        <div class="hn-value-card"><p class="mn-page-meta">学生卷</p><p class="hn-stem">at</p>${actionButton({ label: "用学生卷", size: "sm" })}</div>
        <div class="hn-value-card"><p class="mn-page-meta">你的作答</p><p class="hn-stem">in</p>${actionButton({ label: "用我的作答", size: "sm" })}</div>
      </div>
      <p class="mn-library-info">解决前这一题不会计入提交范围。</p>`,
    footer: `${actionButton({ label: "返回列表", size: "sm" })}${actionButton({ label: "下一题", size: "sm" })}${actionButton({ label: "提交答案（1 题）", variant: "primary" })}`,
  });
  const closeConfirm = modal({
    size: "sm",
    header: "关闭纸面回填？",
    body: `<p>有 <strong>1 个包</strong>里的 <strong>2 题</strong>作答还没提交。关闭后这些输入只保留在当前窗口，<strong>不会写入学生卷文件</strong>。</p><p class="mn-library-info">已提交的成绩不受影响，可从作答记录查看。</p>`,
    footer: `${actionButton({ label: "继续回填" })}${actionButton({ label: "放弃并关闭", variant: "danger" })}`,
  });
  return `${conflict}${closeConfirm}`;
}

// ---------- S7 提交前后（UI-R3-01 / AC-R3-01） ----------

function s7(): string {
  const confirm = modal({
    size: "sm",
    header: "提交答案？",
    body: `
      <p>本次提交 <strong>2 题</strong>：P01、P03。</p>
      <p>未作答 <strong>1 题</strong>：P02，提交后可补录。将按标准答案判分并记入作答记录，已提交的题不能修改。</p>
      <p class="mn-library-info">提交范围是整包的未提交题，包含当前列表中被筛掉的题。</p>`,
    footer: `${actionButton({ label: "返回" })}${actionButton({ label: "提交 2 题", variant: "primary" })}`,
  });
  const p1 = itemOf(packA, 1);
  const p3 = itemOf(packA, 3);
  const q1 = questions[p1.qid];
  const q3 = questions[p3.qid];
  const explain = (q: typeof q1) => collapsibleCard({
    id: `exp-${q.qid}`,
    className: "mn-library-answer-card",
    headLead: "解析",
    body: `<p>${escapeHtml(q.explain)}</p>`,
  });
  const result = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填 · 英语重练-2026-01-02-A",
    body: `
      <div class="mn-suggestion-row" role="status"><strong>已提交 2 题</strong><span>剩余待回填 1 题（P02）。已提交的题已锁定，只能查看。</span></div>
      ${stateCounts({ done: 2, blank: 1 })}
      <section class="mn-suggestion-row">
        ${questionHead(p1, `${chip("答对")}`)}
        <p class="hn-stem">${escapeHtml(q1.stem)}</p>
        ${answerSlot(q1, "B", { name: "r01", locked: true })}
        <div class="mn-library-info"><span>你的作答 are（B）</span><span>正确答案 B. are</span></div>
        ${explain(q1)}
      </section>
      <section class="mn-suggestion-row">
        ${questionHead(p3, `${chip("答错")}`)}
        <p class="hn-stem">${escapeHtml(q3.stem)}</p>
        <div class="mn-library-info"><span>你的作答 necesary</span><span>正确答案 necessary</span></div>
        ${explain(q3)}
      </section>`,
    footer: `${actionButton({ label: "返回列表", size: "sm" })}${actionButton({ label: "继续补录 P02", variant: "primary" })}`,
  });
  return `${confirm}${result}`;
}

// ---------- S8 阻止过期提交（UI-R3-02 / AC-R3-02） ----------

function s8(): string {
  const stale = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填 · 英语重练-2026-01-02-A",
    body: `
      <p role="alert"><strong>确认已失效，没有提交任何作答</strong>：题目 P02 的内容在确认后被修改过，需要重新核对后再提交。</p>
      ${stateCounts({ check: 1, unsent: 1, blank: 1 })}
      ${questionHead(itemOf(packA, 2), chip("需核对"))}
      <p class="hn-stem">${escapeHtml(questions["q-jia-015"].stem)}</p>
      <p class="mn-library-info">你的作答已保留：in</p>
      ${answerSlot(questions["q-jia-015"], "in", { name: "s8" })}
      <p class="mn-library-info">不会带着刚才的选择静默提交；标准答案或关联变化时同样需要重新确认。</p>`,
    footer: `${actionButton({ label: "返回列表", size: "sm" })}${actionButton({ label: "重新读取" })}${actionButton({ label: "重新生成重练包" })}`,
  });
  return `${stale}`;
}

// ---------- S9 两种失败（UI-R3-03 / AC-R3-03） ----------

function s9(): string {
  const failed = modal({
    size: "sm",
    header: "提交没有完成",
    body: `
      <p role="alert">写入作答记录时失败，本次 <strong>2 题都没有记录</strong>，复习计划没有变化。你的作答已保留，可以原地重试。</p>
      <p class="mn-library-info">已提交的题不会重复计分；重试前不会再次判分。</p>`,
    footer: `${actionButton({ label: "返回列表" })}${actionButton({ label: "重试 2 题", variant: "primary" })}`,
  });
  const recovering = modal({
    size: "sm",
    header: "已记录，等待同步",
    body: `
      <p role="status">P01、P03 的作答<strong>已记录</strong>（各 1 次，不会重复计分），复习计划同步还没有完成。</p>
      <p class="mn-library-info">重新打开这个包会自动核对并补齐；在完成前提交按钮保持停用，避免重复提交。</p>
      <p>${actionButton({ label: "提交答案（0 题）", variant: "primary", attrs: "disabled" })}</p>`,
    footer: `${actionButton({ label: "重新打开核验", variant: "primary" })}`,
  });
  return `${failed}${recovering}`;
}

// ---------- S10 来源与整卷（UI-R4-01 / AC-R4-01） ----------

function s10(): string {
  const source = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填 · 英语重练-2026-01-02-A",
    body: `
      <p class="mn-page-meta">来源（纯文字，学生卷内不含链接）</p>
      <div class="mn-suggestion-row"><strong>示例卷一</strong><span>本包选中 2 题 · 全卷 20 题</span>${actionButton({ label: "查看这 2 题", size: "sm" })}</div>
      <div class="mn-suggestion-row"><strong>乙卷</strong><span>本包选中 1 题 · 全卷 3 题</span>${actionButton({ label: "查看这 1 题", size: "sm" })}</div>
      <p class="mn-library-info">「在题库查看原卷」由插件定位并保留草稿；与直接打开原卷文件是两个入口。</p>`,
    footer: `${actionButton({ label: "返回回填", size: "sm" })}${actionButton({ label: "在题库查看原卷", variant: "primary" })}`,
  });
  const paperView = view(`
    <div class="mn-page-head mn-library-page-head"><h1>题库</h1><div class="mn-library-coverage">${actionButton({ label: "返回重练包 · 回到 P01", variant: "primary", size: "sm" })}</div></div>
    <div class="mn-library-bar"><button class="mn-scope-button" type="button"><span class="mn-scope-name">示例卷一</span><span class="mn-scope-count">20 题</span></button></div>
    <p class="mn-library-info">关联重练包：英语重练-2026-01-02-A（P01、P02 来自本卷）</p>
    ${libraryRow({ number: "Q6", stem: "He ___ to school every day.", context: "单选" })}
    ${libraryRow({ number: "Q7", stem: questions["q-jia-007"].stem, context: "单选 · 重练包 P01", current: true, checked: true })}
    ${libraryRow({ number: "Q8", stem: "Look! The children ___ on the playground.", context: "单选" })}
    ${libraryRow({ number: "Q15", stem: questions["q-jia-015"].stem, context: "填空 · 重练包 P02", current: true })}
    <p class="mn-library-info">列表只显示与本次定位相关的 4 题；全部 20 题在题目列表里仍可翻页查看，未选题不受影响。</p>`, 760);
  return `${source}${paperView}`;
}

// ---------- S11 空错与小屏（UI-R4-02 / AC-R4-02） ----------

function s11(): string {
  const empty = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填",
    body: `
      <p role="alert" class="hn-warnline">1 个登记的重练包缺少文件，原因和恢复入口见「对账」。</p>
      ${emptyState("暂无可回填的重练包", "在题库的题目列表勾选题目，点「生成重练包」。旧版重练包需要重新生成。",
        `${actionButton({ label: "生成重练包", variant: "primary" })}${actionButton({ label: "打开对账" })}`)}`,
  });
  const noMatch = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填",
    body: `
      ${searchBox({ placeholder: "搜索学生卷文件名或路径", ariaLabel: "搜索学生卷文件名或路径", value: "物理" })}
      <p role="status">没有匹配的重练包，请清空搜索（共 2 份，均未匹配）。</p>
      ${actionButton({ label: "清空搜索", size: "sm" })}`,
  });
  const loading = modal({
    size: "lg",
    className: "mn-practice-marks",
    header: "纸面回填",
    body: `<p role="status">正在读取重练包…</p><p class="mn-library-info">读取完成前不能提交，也不会误报为空库。</p>`,
  });
  return `${empty}${noMatch}${loading}`;
}

// ---------- 注册与导出 ----------

export const scenarios: Record<string, () => string> = {
  S1: s1,
  S2: s2,
  S3: s3,
  S4: s4,
  S5: s5,
  S6: s6,
  S7: s7,
  S8: s8,
  S9: s9,
  S10: s10,
  S11: s11,
};

export const scenarioMeta: Record<string, { title: string; ui: string; panels: string[] }> = {
  S1: { title: "生成确认与回执", ui: "UI-R1-01", panels: ["题库勾选条", "生成确认框", "生成回执"] },
  S2: { title: "列表与失效包", ui: "UI-R1-02", panels: ["纸面回填列表（含同名失效包）", "旧包详情（只读）"] },
  S3: { title: "对账与作答历史", ui: "UI-R1-03", panels: ["对账", "作答记录（手动/未记录）"] },
  S4: { title: "三入口同一控件", ui: "UI-R2-01", panels: ["今日复习", "题库错题作答", "纸面回填"] },
  S5: { title: "回填录入", ui: "UI-R2-02", panels: ["P01 回读选中", "P02 空占位", "P03 错拼未判"] },
  S6: { title: "两值核对与关闭确认", ui: "UI-R2-03", panels: ["学生卷与你的作答", "有损关闭确认"] },
  S7: { title: "提交前后", ui: "UI-R3-01", panels: ["提交确认", "结果区"] },
  S8: { title: "阻止过期提交", ui: "UI-R3-02", panels: ["失效确认与重新读取"] },
  S9: { title: "两种失败", ui: "UI-R3-03", panels: ["未入账可重试", "已记录待同步"] },
  S10: { title: "来源与整卷", ui: "UI-R4-01", panels: ["来源区", "题库指定卷定位"] },
  S11: { title: "空错与小屏", ui: "UI-R4-02", panels: ["空态与缺卷警示", "搜索无匹配", "加载态"] },
};
