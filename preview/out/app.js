(() => {
  // src/mistake-notebook/settings.ts
  var SAMPLE_JSON = JSON.stringify(
    [
      {
        stem: "The bridge ___ in 1998.",
        options: ["A. built", "B. was built", "C. is built", "D. has built"],
        answer: "B",
        student_answer: "A",
        explain: "\u8FC7\u53BB\u65F6\u95F4 + \u88AB\u52A8\u8BED\u6001\u3002",
        tags: ["\u82F1\u8BED/\u8BED\u6CD5/\u88AB\u52A8\u8BED\u6001"]
      },
      {
        stem: "\u673A\u4F1A (n.)",
        options: [],
        answer: "opportunity",
        student_answer: "oppertunity",
        explain: "op-por-tu-ni-ty",
        tags: ["\u82F1\u8BED/\u8BCD\u6C47/\u62FC\u5199"]
      }
    ],
    null,
    2
  );

  // src/mistake-notebook/utils.ts
  function normalizeText(value) {
    return String(value ?? "").replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 65248)).replace(/\u3000/g, " ").trim().replace(/\s+/g, " ").toLowerCase();
  }
  function normalizeChoice(value) {
    const normalized = normalizeText(value).replace(/[().[\]{}。、，,:;：；]/g, "").trim();
    const labeled = normalizeText(value).match(/^([a-z])[.、:)]\s*\S/);
    return (labeled?.[1] ?? normalized).toUpperCase();
  }
  function stripNumberPrefix(stem) {
    return String(stem || "").replace(/^\s*(q?\d+[\s.、:：)\]-]+)+/i, "").trim();
  }
  function questionDisplayTitle(stem) {
    const title = stripNumberPrefix(stem).replace(/\s+/g, " ").trim();
    return title || "\u672A\u547D\u540D\u9898\u76EE";
  }
  function escapeHtml(value) {
    return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function formatTime(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return timestamp;
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  function typeLabel(type) {
    return { single_choice: "\u5355\u9009", fill_blank: "\u586B\u7A7A", spelling: "\u62FC\u5199" }[type] || type;
  }

  // src/mistake-notebook/ui/components.ts
  function emptyState(title, detail, action = "") {
    return `<div class="mn-empty"><strong>${escapeHtml(title)}</strong>${detail ? `<p>${escapeHtml(detail)}</p>` : ""}${action}</div>`;
  }
  function searchBox(options) {
    const className = options.className ? ` ${options.className}` : "";
    const attrs = options.attrs ? ` ${options.attrs}` : "";
    const value = options.value ? ` value="${escapeHtml(options.value)}"` : "";
    return `<label class="mn-search-box${className}"><span class="mn-search-box-icon" data-icon="search" aria-hidden="true"></span><input type="search"${attrs}${value} placeholder="${escapeHtml(options.placeholder)}" aria-label="${escapeHtml(options.ariaLabel)}" autocomplete="off"></label>`;
  }
  var TABLE_LABELS = {
    order: "#",
    time: "\u65F6\u95F4",
    type: "\u9898\u578B",
    stem: "\u9898\u5E72",
    answer: "\u6807\u51C6\u7B54\u6848",
    responded: "\u4F5C\u7B54",
    result: "\u5224\u5206",
    topics: "\u77E5\u8BC6\u70B9",
    causes: "\u672C\u6B21\u9519\u56E0",
    pool: "\u5BFC\u5165\u65B9\u5F0F",
    title: "\u9519\u9898",
    links: "\u5173\u8054\u5377",
    status: "\u72B6\u6001",
    timeline: "\u4F5C\u7B54\u65F6\u95F4\u7EBF",
    due: "\u4E0B\u6B21\u590D\u4E60",
    action: "\u64CD\u4F5C",
    scene: "\u6765\u6E90 / \u5224\u5206"
  };
  function dataTable({ columns, rows, empty }) {
    const cellClasses = (column) => [column.mono ? "mn-mono" : "", column.align === "right" ? "mn-num" : "", column.nowrap ? "mn-nowrap" : "", column.cellClass || ""].filter(Boolean).join(" ");
    const head = columns.map((column) => `<th scope="col"${column.align === "right" ? ' class="mn-num"' : ""}>${escapeHtml(column.label)}</th>`).join("");
    const cols = columns.some((column) => column.width) ? `<colgroup>${columns.map((column) => `<col${column.width ? ` style="width:${escapeHtml(column.width)}"` : ""}>`).join("")}</colgroup>` : "";
    const body = rows.length ? rows.map((row) => {
      const cells = columns.map((column) => {
        const classes = cellClasses(column);
        const title = column.titleKey ? row[column.titleKey] : "";
        return `<td${classes ? ` class="${classes}"` : ""}${title ? ` title="${title}"` : ""}>${row[column.key] ?? ""}</td>`;
      });
      return `<tr>${cells.join("")}</tr>`;
    }).join("") : `<tr><td colspan="${columns.length}" class="mn-table-empty">${escapeHtml(empty)}</td></tr>`;
    return `<div class="mn-table-wrap"><table>${cols}<thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }
  function collapsibleCard(options) {
    const collapsed = options.collapsed === true;
    const classes = ["mn-card", "mn-collapse-card", "is-collapsible", options.variant === "nested" ? "mn-card--nested" : "", options.className || "", collapsed ? "is-collapsed" : ""].filter(Boolean).join(" ");
    const titleAttr = options.titleAttr ? ` title="${escapeHtml(options.titleAttr)}"` : "";
    return `<section class="${classes}" data-collapse-card="${escapeHtml(options.id)}">
    <div class="mn-card-head" data-card-head="${escapeHtml(options.id)}" role="heading" aria-level="2" tabindex="0" aria-expanded="${!collapsed}">
      ${options.title ? `<span class="mn-card-head-title"${titleAttr}>${options.title}</span>` : ""}
      ${options.headLead ? `<div class="mn-card-head-lead">${options.headLead}</div>` : ""}
      ${options.subtitle ? `<span class="mn-card-head-sub">${escapeHtml(options.subtitle)}</span>` : ""}
      ${options.actions ? `<div class="mn-card-head-actions" data-card-actions>${options.actions}</div>` : ""}
    </div>
    <div class="mn-card-body"${collapsed ? " hidden" : ""}>${options.body}</div>
  </section>`;
  }
  function actionButton(options) {
    const variant = options.variant === "primary" ? "mn-primary" : options.variant === "danger" ? "mn-danger-button" : "mn-subtle";
    const size = options.size === "sm" ? "mn-button-sm" : "mn-button-md";
    const className = options.className ? ` ${options.className}` : "";
    const attrs = options.attrs ? ` ${options.attrs}` : "";
    return `<button class="mn-button ${variant} ${size}${className}" type="button"${attrs}>${options.icon ? `<span data-icon="${escapeHtml(options.icon)}" aria-hidden="true"></span>` : ""}<span>${options.label}</span></button>`;
  }
  function iconButton(options) {
    const size = options.size === "sm" ? "mn-icon-button-sm" : "mn-icon-button-md";
    const className = options.className ? ` ${options.className}` : "";
    const attrs = options.attrs ? ` ${options.attrs}` : "";
    const title = escapeHtml(options.title || options.label);
    return `<button class="mn-link-button mn-icon-link ${size}${className}" type="button"${attrs} title="${title}" aria-label="${escapeHtml(options.label)}" data-icon="${escapeHtml(options.icon)}"></button>`;
  }

  // src/mistake-notebook/domain/grading.ts
  function choiceOptions(options) {
    const parsed = options.map((option, index) => {
      const match = option.trim().match(/^([A-ZＡ-Ｚａ-ｚ])[.、．:：)）]\s*(.*)$/i);
      if (match) return { key: normalizeChoice(match[1]), text: match[2] };
      return { key: String.fromCharCode(65 + index), text: option.trim() };
    });
    if (new Set(parsed.map((option) => option.key)).size === parsed.length) return parsed;
    return parsed.map(({ text }, index) => ({ key: String.fromCharCode(65 + index), text }));
  }
  function choiceKey(options, answer) {
    const value = normalizeText(answer);
    const option = choiceOptions(options).find((entry) => normalizeText(entry.text) === value);
    if (option && !/^[a-z]$/.test(value)) return option.key;
    return normalizeChoice(answer);
  }

  // preview/data.ts
  var papers = [
    { id: "paper_jia", title: "\u793A\u4F8B\u5377\u4E00", count: 20, selected: 2 },
    { id: "paper_yi", title: "\u4E59\u5377", count: 3, selected: 1 }
  ];
  var questions = {
    "q-jia-007": {
      qid: "q-jia-007",
      type: "single_choice",
      stem: "There ___ two books on the desk.",
      options: ["is", "are", "was"],
      answer: "are",
      explain: "\u4E3B\u8BED two books \u662F\u590D\u6570\uFF0C\u4E00\u822C\u73B0\u5728\u65F6\u7684 be \u52A8\u8BCD\u7528 are\u3002"
    },
    "q-jia-015": {
      qid: "q-jia-015",
      type: "fill_blank",
      stem: "I am interested ___ history and usually get up ___ six.",
      answer: "in\uFF0Cat",
      explain: "be interested in \u4E3A\u56FA\u5B9A\u642D\u914D\uFF1B\u5177\u4F53\u5230\u67D0\u65F6\u523B\u7528 at\u3002"
    },
    "q-yi-003": {
      qid: "q-yi-003",
      type: "spelling",
      stem: "\u6839\u636E\u4E2D\u6587\u63D0\u793A\u5199\u51FA\u82F1\u6587\u5355\u8BCD\uFF1A\u5FC5\u4E0D\u53EF\u5C11\u7684\uFF08\u5F62\u5BB9\u8BCD\uFF09",
      answer: "necessary",
      explain: "necessary\uFF1A\u5FC5\u4E0D\u53EF\u5C11\u7684\uFF0C\u6CE8\u610F\u4E2D\u95F4\u7684 c \u548C\u53CC s\u3002"
    }
  };
  var packA = {
    id: "practice_fixture_A",
    generatedAt: "2026-01-02T10:00:00.000Z",
    studentPath: "\u91CD\u7EC3\u5305/\u82F1\u8BED\u91CD\u7EC3-2026-01-02-A-\u5B66\u751F\u5377.md",
    answerPath: "\u91CD\u7EC3\u5305/\u82F1\u8BED\u91CD\u7EC3-2026-01-02-A-\u7B54\u6848\u89E3\u6790\u5377.md",
    items: [
      { order: 1, qid: "q-jia-007", paperId: "paper_jia", sourceOrder: 7 },
      { order: 2, qid: "q-jia-015", paperId: "paper_jia", sourceOrder: 15 },
      { order: 3, qid: "q-yi-003", paperId: "paper_yi", sourceOrder: 3 }
    ]
  };
  var packB = {
    id: "practice_fixture_B",
    generatedAt: "2026-01-05T09:12:00.000Z",
    studentPath: packA.studentPath,
    answerPath: packA.answerPath,
    items: [
      { order: 1, qid: "q-yi-003", paperId: "paper_yi", sourceOrder: 3 },
      { order: 2, qid: "q-jia-007", paperId: "paper_jia", sourceOrder: 7 }
    ]
  };
  var packAHistory = [
    { order: 1, type: "\u5355\u9009", responded: "are", result: "\u7B54\u5BF9" },
    { order: 2, type: "\u586B\u7A7A", responded: "at", result: "\u7B54\u5BF9" },
    { order: 3, type: "\u62FC\u5199", responded: "necesary", result: "\u7B54\u9519" }
  ];

  // preview/scenarios.ts
  function chip(text) {
    return `<span class="mn-plain-status">${escapeHtml(text)}</span>`;
  }
  function answerSlot(question, value, opts = { name: "p" }) {
    const disabled = opts.locked ? " disabled" : "";
    if (question.type !== "single_choice") {
      const placeholder = question.type === "spelling" ? "\u8F93\u5165\u82F1\u6587\u62FC\u5199" : "\u586B\u5165\u7F3A\u5C11\u7684\u8BCD";
      return `<span class="mn-root hn-inline-scope"><input class="mn-text-answer" data-slot="${opts.name}" type="text" placeholder="${placeholder}" aria-label="${placeholder}" value="${escapeHtml(value)}" autocomplete="off" autocapitalize="off"${disabled}></span>`;
    }
    const correct = choiceKey(question.options, question.answer);
    return `<span class="mn-root hn-inline-scope"><div class="mn-options">${choiceOptions(question.options).map(({ key, text }) => {
      const selected = value === key || !value && key === correct && opts.readFrom === key;
      const style = opts.locked ? key === correct ? "is-correct" : selected ? "is-wrong" : "is-dimmed" : selected ? "is-selected" : "";
      const mark = opts.locked ? key === correct ? chip("\u6B63\u786E\u7B54\u6848") : selected ? chip("\u4F60\u9009\u7684") : "" : "";
      return `<label class="mn-option ${style}"><input type="radio" name="mn-slot-${opts.name}" data-slot-option="${key}" value="${escapeHtml(key)}"${selected ? " checked" : ""}${disabled}${opts.locked ? "" : ` aria-keyshortcuts="${key === "A" ? 1 : key === "B" ? 2 : 3}"`}>
      <span class="mn-option-letter">${escapeHtml(key)}</span><span class="mn-option-copy">${escapeHtml(text)}</span>${mark}</label>`;
    }).join("")}</div></span>`;
  }
  function queue(items) {
    return `<span class="mn-root hn-inline-scope"><span class="mn-library-view-seg mn-practice-queue-demo" role="tablist" aria-label="\u5305\u5185\u9898\u53F7">${items.map((item) => `<button class="mn-text-seg-btn${item.active ? " is-active" : ""}" type="button" role="tab" aria-selected="${item.active ? "true" : "false"}"><span>${escapeHtml(item.p)}</span><span class="mn-text-seg-count">${escapeHtml(item.state)}</span></button>`).join("")}</span></span>`;
  }
  function stateCounts(counts) {
    const parts = [
      counts.done ? `\u5DF2\u56DE\u586B ${counts.done}` : "",
      counts.stale ? `\u5931\u6548 ${counts.stale}` : "",
      counts.check ? `\u9700\u6838\u5BF9 ${counts.check}` : "",
      counts.unsent ? `\u672A\u63D0\u4EA4 ${counts.unsent}` : "",
      counts.blank ? `\u5F85\u56DE\u586B ${counts.blank}` : ""
    ].filter(Boolean);
    return `<p class="mn-library-info mn-practice-state-demo">${parts.map(chip).join("")}${chip(`\u5171 ${(counts.done ?? 0) + (counts.stale ?? 0) + (counts.check ?? 0) + (counts.unsent ?? 0) + (counts.blank ?? 0)} \u9898`)}</p>`;
  }
  function modal(opts) {
    const size = opts.size ?? "md";
    return `<div class="hn-modal-stage"><div class="hn-modal-chrome"><div class="modal">
    <div class="modal-content"><div class="mn-modal mn-app-modal mn-app-modal--${size}${opts.className ? ` ${opts.className}` : ""}">
      <header class="mn-app-modal-head"><div class="mn-app-modal-title-row"><h2 class="mn-app-modal-title">${opts.header}</h2></div></header>
      <div class="mn-app-modal-body">${opts.body}</div>
      ${opts.footer ? `<footer class="mn-app-modal-foot">${opts.footer}</footer>` : ""}
    </div></div>
  </div></div></div>`;
  }
  function view(body, width = 720) {
    return `<div class="hn-view-stage" style="max-width:${width}px"><div class="mn-root">${body}</div></div>`;
  }
  function libraryRow(opts) {
    return `<div class="mn-library-row${opts.current ? " hn-current-row" : ""}" data-notebook-qid="${escapeHtml(opts.number)}">
    <input type="checkbox" aria-label="\u9009\u62E9${escapeHtml(opts.number)}"${opts.checked ? " checked" : ""}${opts.current ? " disabled" : ""}>
    <div><button class="mn-question-link" type="button">${escapeHtml(questionDisplayTitle(opts.stem))}</button>
    <div class="mn-library-info"><span>${escapeHtml(opts.number)}</span><span>${escapeHtml(opts.context ?? "")}</span></div></div>
    <span class="mn-library-actions">${iconButton({ label: "\u7F16\u8F91\u9898\u76EE", icon: "pencil", attrs: "data-edit" })}</span></div>`;
  }
  function questionHead(item, extra = "") {
    const paper = papers.find((p) => p.id === item.paperId);
    const question = questions[item.qid];
    return `<div class="mn-library-info"><span>P${String(item.order).padStart(2, "0")}</span><span>${escapeHtml(typeLabel(question.type))}</span><span>\u6765\u6E90 ${escapeHtml(paper.title)} Q${item.sourceOrder}</span>${extra}</div>`;
  }
  function itemOf(pack, order) {
    return pack.items.find((entry) => entry.order === order);
  }
  function s1() {
    const bulk = `<div class="mn-library-bulk">${chip("\u5DF2\u9009 3 \u9898")}${actionButton({ label: "\u7EC3\u4E60 3 \u9898", size: "sm", attrs: "disabled" })}${actionButton({ label: "\u751F\u6210\u91CD\u7EC3\u5305", variant: "primary", size: "sm", attrs: "data-practice-pack" })}${actionButton({ label: "\u53D6\u6D88\u9009\u62E9", size: "sm" })}</div>
    <div class="mn-card mn-library-table hn-pick-demo">
      ${libraryRow({ number: "Q7", stem: questions["q-jia-007"].stem, context: "\u5355\u9009 \xB7 \u793A\u4F8B\u5377\u4E00", checked: true })}
      ${libraryRow({ number: "Q15", stem: questions["q-jia-015"].stem, context: "\u586B\u7A7A \xB7 \u793A\u4F8B\u5377\u4E00", checked: true })}
      ${libraryRow({ number: "Q3", stem: questions["q-yi-003"].stem, context: "\u62FC\u5199 \xB7 \u4E59\u5377", checked: true })}
    </div>`;
    const confirm = modal({
      size: "lg",
      header: "\u751F\u6210\u91CD\u7EC3\u5305",
      body: `
      <p>\u5DF2\u52FE\u9009 <strong>3 \u9898</strong>\uFF0C\u6765\u81EA <strong>2 \u5F20\u5377\u5B50</strong>\u3002\u751F\u6210\u540E\u53EF\u968F\u65F6\u56DE\u5230\u8FD9\u91CC\u56DE\u586B\u6210\u7EE9\u3002</p>
      ${dataTable({
        columns: [
          { key: "paper", label: "\u6765\u6E90\u5377" },
          { key: "total", label: "\u5168\u5377\u9898\u6570", align: "right" },
          { key: "picked", label: "\u672C\u6B21\u9009\u4E2D", align: "right" }
        ],
        rows: papers.map((paper) => ({ paper: escapeHtml(paper.title), total: `${paper.count} \u9898`, picked: `${paper.selected} \u9898` })),
        empty: ""
      })}
      <p class="mn-library-info">\u5B66\u751F\u5377\u548C\u7B54\u6848\u89E3\u6790\u5377\u4FDD\u5B58\u5728 ${escapeHtml("\u91CD\u7EC3\u5305/")} \u76EE\u5F55\uFF0C\u6587\u4EF6\u540D\u6309\u751F\u6210\u65F6\u95F4\u533A\u5206\uFF1B\u5B66\u751F\u5377\u4E0D\u9644\u7B54\u6848\u3002</p>`,
      footer: `${actionButton({ label: "\u53D6\u6D88" })}${actionButton({ label: "\u751F\u6210\u91CD\u7EC3\u5305", variant: "primary", attrs: "data-confirm" })}`
    });
    const receipt = modal({
      size: "lg",
      header: "\u751F\u6210\u91CD\u7EC3\u5305",
      body: `
      <div class="mn-suggestion-row" role="status"><strong>\u5DF2\u751F\u6210\u5B66\u751F\u5377\u548C\u7B54\u6848\u89E3\u6790\u5377</strong>
        <span>\u5171 3 \u9898\uFF1A\u793A\u4F8B\u5377\u4E00 2 \u9898\u3001\u4E59\u5377 1 \u9898\u3002\u4FDD\u5B58\u5728 ${escapeHtml("\u91CD\u7EC3\u5305/")} \u76EE\u5F55\u3002</span>
        ${actionButton({ label: "\u6253\u5F00\u7EB8\u9762\u56DE\u586B", variant: "primary", attrs: "data-open-practice" })}${actionButton({ label: "\u56DE\u9898\u5E93\u7EE7\u7EED\u9009\u9898" })}</div>
      <p class="mn-library-info">\u52FE\u9009\u5DF2\u6E05\u7A7A\uFF0C\u5377\u5B50\u8303\u56F4\u4ECD\u4E3A\u300C\u5168\u90E8\u5377\u5B50\u300D\u3002\u4EFB\u4E00\u4EFD\u6587\u4EF6\u5199\u5165\u5931\u8D25\u65F6\uFF0C\u5DF2\u751F\u6210\u7684\u6587\u4EF6\u4F1A\u4FDD\u7559\u5E76\u63D0\u793A\u91CD\u8BD5\u3002</p>`,
      footer: actionButton({ label: "\u5173\u95ED" })
    });
    return `${view(`<div class="mn-page-head mn-library-page-head"><h1>\u9898\u5E93</h1><div class="mn-library-coverage">${actionButton({ label: "\u7EB8\u9762\u56DE\u586B", size: "sm" })}${iconButton({ label: "\u65B0\u589E\u9898\u76EE", icon: "plus" })}</div></div>${bulk}`, 900)}${confirm}${receipt}`;
  }
  function s2() {
    const list = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B",
      body: `
      ${searchBox({ placeholder: "\u641C\u7D22\u5B66\u751F\u5377\u6587\u4EF6\u540D\u6216\u8DEF\u5F84", ariaLabel: "\u641C\u7D22\u5B66\u751F\u5377\u6587\u4EF6\u540D\u6216\u8DEF\u5F84" })}
      <p role="status">\u5171 2 \u4EFD\uFF0C\u6700\u65B0\u751F\u6210\u7684\u5728\u524D</p>
      <div data-packs>
        <div class="mn-suggestion-row"><strong>${escapeHtml(packB.studentPath)}</strong>
          <span>${escapeHtml(formatTime(packB.generatedAt))} \xB7 \u6765\u81EA \u4E59\u5377\u3001\u793A\u4F8B\u5377\u4E00 \xB7 \u5171 2 \u9898 \xB7 \u5F85\u56DE\u586B 2 \u9898</span>
          ${actionButton({ label: "\u56DE\u586B\u6210\u7EE9", variant: "primary" })}</div>
        <div class="mn-suggestion-row hn-stale-row"><strong>${escapeHtml(packA.studentPath)}</strong>
          <span>${escapeHtml(formatTime(packA.generatedAt))} \xB7 \u6765\u81EA \u793A\u4F8B\u5377\u4E00\u3001\u4E59\u5377 \xB7 \u5171 3 \u9898 \xB7 ${chip("\u5931\u6548 \xB7 \u4E0D\u8BA1\u5165\u5F85\u586B")}</span>
          <span class="hn-reason">\u8FD9\u4E2A\u4F4D\u7F6E\u7684\u6587\u4EF6\u5C5E\u4E8E 2026-01-05 \u91CD\u65B0\u751F\u6210\u7684\u540C\u540D\u5305\uFF0C\u65E7\u5305\u8EAB\u4EFD\u4E0D\u7B26\uFF0C\u4E0D\u80FD\u63D0\u4EA4\u6216\u8865\u5F55\u3002\u5386\u53F2 3 \u6B21\u4F5C\u7B54\u4ECD\u53EF\u67E5\u770B\u3002</span>
          ${actionButton({ label: "\u67E5\u770B\u8BE6\u60C5" })}${actionButton({ label: "\u8F6C\u5230\u5BF9\u8D26", size: "sm" })}</div>
      </div>`
    });
    const staleDetail = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B \xB7 \u65E7\u5305\uFF08\u53EA\u8BFB\uFF09",
      body: `
      <p role="alert"><strong>\u6587\u4EF6\u8EAB\u4EFD\u4E0E\u767B\u8BB0\u4E0D\u7B26</strong>\uFF1A\u8FD9\u5BF9\u8DEF\u5F84\u5DF2\u88AB\u540C\u540D\u65B0\u5305\u4F7F\u7528\u3002\u65E7\u5305\u4E0D\u80FD\u8865\u5F55\u6216\u63D0\u4EA4\uFF1B\u8349\u7A3F\u5DF2\u4FDD\u7559\uFF0C\u53EF\u6838\u5BF9\u540E\u518D\u51B3\u5B9A\u662F\u5426\u91CD\u65B0\u751F\u6210\u3002</p>
      ${stateCounts({ done: 3 })}
      ${dataTable({
        columns: [
          { key: "p", label: "\u5305\u5185\u9898\u53F7" },
          { key: "type", label: TABLE_LABELS.type },
          { key: "responded", label: TABLE_LABELS.responded },
          { key: "result", label: TABLE_LABELS.result }
        ],
        rows: packAHistory.map((row) => ({
          p: `P${String(row.order).padStart(2, "0")}`,
          type: row.type,
          responded: escapeHtml(row.responded),
          result: row.result === "\u7B54\u5BF9" ? chip("\u7B54\u5BF9") : chip("\u7B54\u9519")
        })),
        empty: ""
      })}
      <p class="mn-library-info">\u627E\u4E0D\u5230\u6587\u4EF6\u7684\u539F\u56E0\u548C\u6062\u590D\u5165\u53E3\u89C1\u300C\u5BF9\u8D26\u300D\uFF1B\u6062\u590D\u552F\u4E00\u5339\u914D\u540E\u624D\u80FD\u7EE7\u7EED\u56DE\u586B\u3002</p>`,
      footer: `${actionButton({ label: "\u8F6C\u5230\u5BF9\u8D26" })}${actionButton({ label: "\u5173\u95ED", attrs: "data-close" })}`
    });
    return `${list}${staleDetail}`;
  }
  function s3() {
    const reconcile = view(`
    <div class="mn-page-head mn-library-page-head"><h1>\u5BF9\u8D26</h1><div class="mn-library-coverage">${actionButton({ label: "\u91CD\u65B0\u626B\u63CF", variant: "primary", size: "sm" })}</div></div>
    <p class="mn-library-info">\u767B\u8BB0 <span class="mn-num">3</span> \u4E2A\u91CD\u7EC3\u5305 \xB7 \u53EF\u7528 <span class="mn-num">2</span> \u4E2A \xB7 \u5F02\u5E38 <span class="mn-num">1</span> \u4E2A\u3002\u5BF9\u8D26\u53EA\u8BFB\u68C0\u67E5\uFF0C\u4E0D\u79FB\u52A8\u3001\u4E0D\u5220\u9664\u6587\u4EF6\u3002</p>
    <div class="mn-suggestion-row hn-stale-row"><strong>${escapeHtml(packA.studentPath)}</strong>
      <span>${chip("\u7F3A\u5931")} \u5B66\u751F\u5377\u4E0E\u7B54\u6848\u89E3\u6790\u5377\u90FD\u4E0D\u5728\u5E93\u5185\uFF08\u53EF\u80FD\u88AB\u79FB\u51FA\u6216\u91CD\u547D\u540D\uFF09</span>
      <span class="hn-reason">\u5386\u53F2 3 \u6B21\u4F5C\u7B54\u4FDD\u7559\u53EA\u8BFB\uFF1B\u627E\u56DE\u6587\u4EF6\u540E\u653E\u56DE\u539F\u4F4D\u7F6E\u5373\u53EF\u6062\u590D\u56DE\u586B\uFF0C\u4E0D\u4F1A\u91CD\u590D\u8BA1\u5206\u3002</span>
      ${actionButton({ label: "\u626B\u63CF\u6587\u4EF6", size: "sm" })}</div>
    <div class="mn-suggestion-row"><strong>${escapeHtml(packB.studentPath)}</strong>
      <span>${chip("\u6B63\u5E38")} \u767B\u8BB0\u4E0E\u6587\u4EF6\u8EAB\u4EFD\u4E00\u81F4\uFF0C\u4E0E\u65E7\u5305\u6309\u751F\u6210\u65F6\u95F4\u533A\u5206</span>
      ${actionButton({ label: "\u67E5\u770B\u8BE6\u60C5", size: "sm" })}</div>`, 760);
    const history = modal({
      size: "lg",
      header: "\u4F5C\u7B54\u8BB0\u5F55",
      body: dataTable({
        columns: [
          { key: "order", label: TABLE_LABELS.order, width: "36px" },
          { key: "time", label: TABLE_LABELS.time, nowrap: true },
          { key: "type", label: TABLE_LABELS.type, width: "64px" },
          { key: "responded", label: TABLE_LABELS.responded },
          { key: "result", label: TABLE_LABELS.result, width: "96px" },
          { key: "scene", label: TABLE_LABELS.scene, width: "150px" }
        ],
        rows: [
          { order: "3", time: "2026-01-02 10:06", type: "\u62FC\u5199", responded: "necesary", result: chip("\u7B54\u9519"), scene: "\u7EB8\u9762\u56DE\u586B \xB7 \u81EA\u52A8" },
          { order: "2", time: "2026-01-02 10:05", type: "\u586B\u7A7A", responded: "at", result: chip("\u7B54\u5BF9"), scene: "\u7EB8\u9762\u56DE\u586B \xB7 \u81EA\u52A8" },
          { order: "1", time: "2025-12-11 09:30", type: "\u5355\u9009", responded: `<span class="hn-muted">${TABLE_LABELS.responded === "\u4F5C\u7B54" ? "\u672A\u8BB0\u5F55" : "\u672A\u8BB0\u5F55"}</span>`, result: `${chip("\u7B54\u5BF9")} ${chip("\u624B\u52A8")}`, scene: "\u793A\u4F8B\u5377\u4E00 \xB7 \u624B\u52A8" }
        ],
        empty: "\u8FD8\u6CA1\u6709\u4F5C\u7B54\u8BB0\u5F55"
      })
    });
    return `${reconcile}${history}`;
  }
  function s4() {
    const q = questions["q-jia-007"];
    const stem = `<div class="mn-library-info"><span>\u5355\u9009</span><span>\u6765\u6E90 \u793A\u4F8B\u5377\u4E00 Q7</span></div><p class="hn-stem">${escapeHtml(q.stem)}</p>`;
    const review = view(`
    <p class="mn-page-meta">\u4ECA\u65E5\u590D\u4E60 \xB7 \u5F85\u91CD\u505A 5</p>
    ${stem}
    ${answerSlot(q, "", { name: "review" })}
    <div class="hn-actions">${actionButton({ label: "\u6682\u505C", size: "sm" })}${actionButton({ label: "\u7FFB\u9875", size: "sm" })}${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848", variant: "primary", size: "sm" })}</div>`, 340);
    const library = view(`
    <p class="mn-page-meta">\u9898\u5E93 \xB7 \u9519\u9898\u4F5C\u7B54</p>
    ${stem}
    ${answerSlot(q, "", { name: "library" })}
    <div class="hn-actions">${actionButton({ label: "\u67E5\u770B\u89E3\u6790", size: "sm" })}${actionButton({ label: "\u4F5C\u7B54\u8BB0\u5F55", size: "sm" })}${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848", variant: "primary", size: "sm" })}</div>`, 340);
    const practice = view(`
    <p class="mn-page-meta">\u7EB8\u9762\u56DE\u586B \xB7 P01</p>
    ${stem}
    <p class="mn-library-info">\u4F60\u7684\u4F5C\u7B54\u5DF2\u4ECE\u5B66\u751F\u5377\u8BFB\u53D6\uFF1Aare \u2192 \u663E\u793A\u4E3A B\u3002\u53EF\u4FEE\u6539\u3002</p>
    ${answerSlot(q, "B", { name: "practice" })}
    <div class="hn-actions">${actionButton({ label: "\u4E0A\u4E00\u9898", size: "sm", attrs: "disabled" })}${actionButton({ label: "\u4E0B\u4E00\u9898", size: "sm" })}${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848\uFF082 \u9898\uFF09", variant: "primary", size: "sm" })}</div>`, 340);
    return `<div class="hn-grid3">${review}${library}${practice}</div>`;
  }
  function s5() {
    const counts = stateCounts({ unsent: 2, blank: 1 });
    const seg = (active, states) => queue(
      ["P01", "P02", "P03"].map((p, index) => ({ p, state: states[index], active: index === active - 1 }))
    );
    const p1 = itemOf(packA, 1);
    const p2 = itemOf(packA, 2);
    const p3 = itemOf(packA, 3);
    const panel = (activeP, body, extraFooter = "") => modal({
      size: "lg",
      className: "mn-practice-marks",
      header: `\u7EB8\u9762\u56DE\u586B \xB7 \u82F1\u8BED\u91CD\u7EC3-2026-01-02-A`,
      body: `${counts}${seg(activeP, ["\u672A\u63D0\u4EA4", "\u5F85\u56DE\u586B", "\u672A\u63D0\u4EA4"])}${body}
      <p class="mn-library-info">Enter \u5207\u5230\u4E0B\u4E00\u9898\uFF0C\u4E0D\u4F1A\u63D0\u4EA4\uFF1B\u6570\u5B57\u952E\u9009\u62E9\u9009\u9879\u4EC5\u5728\u9009\u62E9\u9898\u53EF\u7528\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u5217\u8868", size: "sm" })}${actionButton({ label: "\u4E0A\u4E00\u9898", size: "sm", attrs: activeP === 1 ? "disabled" : "" })}${actionButton({ label: "\u4E0B\u4E00\u9898", size: "sm", attrs: activeP === 3 ? "disabled" : "" })}${extraFooter}${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848\uFF082 \u9898\uFF09", variant: "primary" })}`
    });
    const q1 = questions[p1.qid];
    const q2 = questions[p2.qid];
    const q3 = questions[p3.qid];
    const p01 = panel(1, `
    ${questionHead(p1, chip("\u672A\u63D0\u4EA4"))}
    <p class="hn-stem">${escapeHtml(q1.stem)}</p>
    <p class="mn-library-info">\u4F60\u7684\u4F5C\u7B54 \xB7 \u5DF2\u4ECE\u5B66\u751F\u5377\u8BFB\u53D6\uFF08are \u663E\u793A\u4E3A B\uFF09\uFF0C\u53EF\u4FEE\u6539</p>
    ${answerSlot(q1, "B", { name: "p01" })}`);
    const p02 = panel(2, `
    ${questionHead(p2, chip("\u5F85\u56DE\u586B"))}
    <p class="hn-stem">${escapeHtml(q2.stem)}</p>
    <p class="mn-library-info">\u4F60\u7684\u4F5C\u7B54 \xB7 \u5B66\u751F\u5377\u7559\u4E86\u5360\u4F4D\uFF0C\u8FD8\u6CA1\u6709\u4F5C\u7B54\uFF1B\u8865\u5F55\u6216\u8DF3\u8FC7\u90FD\u53EF\u4EE5</p>
    ${answerSlot(q2, "", { name: "p02" })}`);
    const p03 = panel(3, `
    ${questionHead(p3, chip("\u672A\u63D0\u4EA4"))}
    <p class="hn-stem">${escapeHtml(q3.stem)}</p>
    <p class="mn-library-info">\u4F60\u7684\u4F5C\u7B54 \xB7 \u5DF2\u4ECE\u5B66\u751F\u5377\u8BFB\u53D6\uFF0C\u539F\u6837\u4FDD\u7559\uFF0C\u63D0\u4EA4\u540E\u624D\u5224\u5206</p>
    ${answerSlot(q3, "necesary", { name: "p03" })}`);
    return `${p01}${p02}${p03}`;
  }
  function s6() {
    const p2 = itemOf(packA, 2);
    const q2 = questions[p2.qid];
    const conflict = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B \xB7 \u82F1\u8BED\u91CD\u7EC3-2026-01-02-A",
      body: `
      ${stateCounts({ check: 1, unsent: 1, blank: 1 })}
      ${queue([{ p: "P01", state: "\u672A\u63D0\u4EA4" }, { p: "P02", state: "\u9700\u6838\u5BF9", active: true }, { p: "P03", state: "\u672A\u63D0\u4EA4" }])}
      ${questionHead(p2, chip("\u9700\u6838\u5BF9"))}
      <p class="hn-stem">${escapeHtml(q2.stem)}</p>
      <p role="status">\u5B66\u751F\u5377\u5728\u6253\u5F00\u540E\u88AB\u4FEE\u6539\u8FC7\uFF0C\u4E0E\u4F60\u586B\u5199\u7684\u7B54\u6848\u4E0D\u540C\u3002\u9009\u62E9\u4FDD\u7559\u54EA\u4E00\u4E2A\uFF0C\u53E6\u4E00\u8FB9\u4E0D\u4F1A\u4E22\u5931\uFF0C\u53EF\u4EE5\u518D\u6539\u3002</p>
      <div class="hn-grid2">
        <div class="hn-value-card"><p class="mn-page-meta">\u5B66\u751F\u5377</p><p class="hn-stem">at</p>${actionButton({ label: "\u7528\u5B66\u751F\u5377", size: "sm" })}</div>
        <div class="hn-value-card"><p class="mn-page-meta">\u4F60\u7684\u4F5C\u7B54</p><p class="hn-stem">in</p>${actionButton({ label: "\u7528\u6211\u7684\u4F5C\u7B54", size: "sm" })}</div>
      </div>
      <p class="mn-library-info">\u89E3\u51B3\u524D\u8FD9\u4E00\u9898\u4E0D\u4F1A\u8BA1\u5165\u63D0\u4EA4\u8303\u56F4\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u5217\u8868", size: "sm" })}${actionButton({ label: "\u4E0B\u4E00\u9898", size: "sm" })}${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848\uFF081 \u9898\uFF09", variant: "primary" })}`
    });
    const closeConfirm = modal({
      size: "sm",
      header: "\u5173\u95ED\u7EB8\u9762\u56DE\u586B\uFF1F",
      body: `<p>\u6709 <strong>1 \u4E2A\u5305</strong>\u91CC\u7684 <strong>2 \u9898</strong>\u4F5C\u7B54\u8FD8\u6CA1\u63D0\u4EA4\u3002\u5173\u95ED\u540E\u8FD9\u4E9B\u8F93\u5165\u53EA\u4FDD\u7559\u5728\u5F53\u524D\u7A97\u53E3\uFF0C<strong>\u4E0D\u4F1A\u5199\u5165\u5B66\u751F\u5377\u6587\u4EF6</strong>\u3002</p><p class="mn-library-info">\u5DF2\u63D0\u4EA4\u7684\u6210\u7EE9\u4E0D\u53D7\u5F71\u54CD\uFF0C\u53EF\u4ECE\u4F5C\u7B54\u8BB0\u5F55\u67E5\u770B\u3002</p>`,
      footer: `${actionButton({ label: "\u7EE7\u7EED\u56DE\u586B" })}${actionButton({ label: "\u653E\u5F03\u5E76\u5173\u95ED", variant: "danger" })}`
    });
    return `${conflict}${closeConfirm}`;
  }
  function s7() {
    const confirm = modal({
      size: "sm",
      header: "\u63D0\u4EA4\u7B54\u6848\uFF1F",
      body: `
      <p>\u672C\u6B21\u63D0\u4EA4 <strong>2 \u9898</strong>\uFF1AP01\u3001P03\u3002</p>
      <p>\u672A\u4F5C\u7B54 <strong>1 \u9898</strong>\uFF1AP02\uFF0C\u63D0\u4EA4\u540E\u53EF\u8865\u5F55\u3002\u5C06\u6309\u6807\u51C6\u7B54\u6848\u5224\u5206\u5E76\u8BB0\u5165\u4F5C\u7B54\u8BB0\u5F55\uFF0C\u5DF2\u63D0\u4EA4\u7684\u9898\u4E0D\u80FD\u4FEE\u6539\u3002</p>
      <p class="mn-library-info">\u63D0\u4EA4\u8303\u56F4\u662F\u6574\u5305\u7684\u672A\u63D0\u4EA4\u9898\uFF0C\u5305\u542B\u5F53\u524D\u5217\u8868\u4E2D\u88AB\u7B5B\u6389\u7684\u9898\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE" })}${actionButton({ label: "\u63D0\u4EA4 2 \u9898", variant: "primary" })}`
    });
    const p1 = itemOf(packA, 1);
    const p3 = itemOf(packA, 3);
    const q1 = questions[p1.qid];
    const q3 = questions[p3.qid];
    const explain = (q) => collapsibleCard({
      id: `exp-${q.qid}`,
      className: "mn-library-answer-card",
      headLead: "\u89E3\u6790",
      body: `<p>${escapeHtml(q.explain)}</p>`
    });
    const result = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B \xB7 \u82F1\u8BED\u91CD\u7EC3-2026-01-02-A",
      body: `
      <div class="mn-suggestion-row" role="status"><strong>\u5DF2\u63D0\u4EA4 2 \u9898</strong><span>\u5269\u4F59\u5F85\u56DE\u586B 1 \u9898\uFF08P02\uFF09\u3002\u5DF2\u63D0\u4EA4\u7684\u9898\u5DF2\u9501\u5B9A\uFF0C\u53EA\u80FD\u67E5\u770B\u3002</span></div>
      ${stateCounts({ done: 2, blank: 1 })}
      <section class="mn-suggestion-row">
        ${questionHead(p1, `${chip("\u7B54\u5BF9")}`)}
        <p class="hn-stem">${escapeHtml(q1.stem)}</p>
        ${answerSlot(q1, "B", { name: "r01", locked: true })}
        <div class="mn-library-info"><span>\u4F60\u7684\u4F5C\u7B54 are\uFF08B\uFF09</span><span>\u6B63\u786E\u7B54\u6848 B. are</span></div>
        ${explain(q1)}
      </section>
      <section class="mn-suggestion-row">
        ${questionHead(p3, `${chip("\u7B54\u9519")}`)}
        <p class="hn-stem">${escapeHtml(q3.stem)}</p>
        <div class="mn-library-info"><span>\u4F60\u7684\u4F5C\u7B54 necesary</span><span>\u6B63\u786E\u7B54\u6848 necessary</span></div>
        ${explain(q3)}
      </section>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u5217\u8868", size: "sm" })}${actionButton({ label: "\u7EE7\u7EED\u8865\u5F55 P02", variant: "primary" })}`
    });
    return `${confirm}${result}`;
  }
  function s8() {
    const stale = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B \xB7 \u82F1\u8BED\u91CD\u7EC3-2026-01-02-A",
      body: `
      <p role="alert"><strong>\u786E\u8BA4\u5DF2\u5931\u6548\uFF0C\u6CA1\u6709\u63D0\u4EA4\u4EFB\u4F55\u4F5C\u7B54</strong>\uFF1A\u9898\u76EE P02 \u7684\u5185\u5BB9\u5728\u786E\u8BA4\u540E\u88AB\u4FEE\u6539\u8FC7\uFF0C\u9700\u8981\u91CD\u65B0\u6838\u5BF9\u540E\u518D\u63D0\u4EA4\u3002</p>
      ${stateCounts({ check: 1, unsent: 1, blank: 1 })}
      ${questionHead(itemOf(packA, 2), chip("\u9700\u6838\u5BF9"))}
      <p class="hn-stem">${escapeHtml(questions["q-jia-015"].stem)}</p>
      <p class="mn-library-info">\u4F60\u7684\u4F5C\u7B54\u5DF2\u4FDD\u7559\uFF1Ain</p>
      ${answerSlot(questions["q-jia-015"], "in", { name: "s8" })}
      <p class="mn-library-info">\u4E0D\u4F1A\u5E26\u7740\u521A\u624D\u7684\u9009\u62E9\u9759\u9ED8\u63D0\u4EA4\uFF1B\u6807\u51C6\u7B54\u6848\u6216\u5173\u8054\u53D8\u5316\u65F6\u540C\u6837\u9700\u8981\u91CD\u65B0\u786E\u8BA4\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u5217\u8868", size: "sm" })}${actionButton({ label: "\u91CD\u65B0\u8BFB\u53D6" })}${actionButton({ label: "\u91CD\u65B0\u751F\u6210\u91CD\u7EC3\u5305" })}`
    });
    return `${stale}`;
  }
  function s9() {
    const failed = modal({
      size: "sm",
      header: "\u63D0\u4EA4\u6CA1\u6709\u5B8C\u6210",
      body: `
      <p role="alert">\u5199\u5165\u4F5C\u7B54\u8BB0\u5F55\u65F6\u5931\u8D25\uFF0C\u672C\u6B21 <strong>2 \u9898\u90FD\u6CA1\u6709\u8BB0\u5F55</strong>\uFF0C\u590D\u4E60\u8BA1\u5212\u6CA1\u6709\u53D8\u5316\u3002\u4F60\u7684\u4F5C\u7B54\u5DF2\u4FDD\u7559\uFF0C\u53EF\u4EE5\u539F\u5730\u91CD\u8BD5\u3002</p>
      <p class="mn-library-info">\u5DF2\u63D0\u4EA4\u7684\u9898\u4E0D\u4F1A\u91CD\u590D\u8BA1\u5206\uFF1B\u91CD\u8BD5\u524D\u4E0D\u4F1A\u518D\u6B21\u5224\u5206\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u5217\u8868" })}${actionButton({ label: "\u91CD\u8BD5 2 \u9898", variant: "primary" })}`
    });
    const recovering = modal({
      size: "sm",
      header: "\u5DF2\u8BB0\u5F55\uFF0C\u7B49\u5F85\u540C\u6B65",
      body: `
      <p role="status">P01\u3001P03 \u7684\u4F5C\u7B54<strong>\u5DF2\u8BB0\u5F55</strong>\uFF08\u5404 1 \u6B21\uFF0C\u4E0D\u4F1A\u91CD\u590D\u8BA1\u5206\uFF09\uFF0C\u590D\u4E60\u8BA1\u5212\u540C\u6B65\u8FD8\u6CA1\u6709\u5B8C\u6210\u3002</p>
      <p class="mn-library-info">\u91CD\u65B0\u6253\u5F00\u8FD9\u4E2A\u5305\u4F1A\u81EA\u52A8\u6838\u5BF9\u5E76\u8865\u9F50\uFF1B\u5728\u5B8C\u6210\u524D\u63D0\u4EA4\u6309\u94AE\u4FDD\u6301\u505C\u7528\uFF0C\u907F\u514D\u91CD\u590D\u63D0\u4EA4\u3002</p>
      <p>${actionButton({ label: "\u63D0\u4EA4\u7B54\u6848\uFF080 \u9898\uFF09", variant: "primary", attrs: "disabled" })}</p>`,
      footer: `${actionButton({ label: "\u91CD\u65B0\u6253\u5F00\u6838\u9A8C", variant: "primary" })}`
    });
    return `${failed}${recovering}`;
  }
  function s10() {
    const source = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B \xB7 \u82F1\u8BED\u91CD\u7EC3-2026-01-02-A",
      body: `
      <p class="mn-page-meta">\u6765\u6E90\uFF08\u7EAF\u6587\u5B57\uFF0C\u5B66\u751F\u5377\u5185\u4E0D\u542B\u94FE\u63A5\uFF09</p>
      <div class="mn-suggestion-row"><strong>\u793A\u4F8B\u5377\u4E00</strong><span>\u672C\u5305\u9009\u4E2D 2 \u9898 \xB7 \u5168\u5377 20 \u9898</span>${actionButton({ label: "\u67E5\u770B\u8FD9 2 \u9898", size: "sm" })}</div>
      <div class="mn-suggestion-row"><strong>\u4E59\u5377</strong><span>\u672C\u5305\u9009\u4E2D 1 \u9898 \xB7 \u5168\u5377 3 \u9898</span>${actionButton({ label: "\u67E5\u770B\u8FD9 1 \u9898", size: "sm" })}</div>
      <p class="mn-library-info">\u300C\u5728\u9898\u5E93\u67E5\u770B\u539F\u5377\u300D\u7531\u63D2\u4EF6\u5B9A\u4F4D\u5E76\u4FDD\u7559\u8349\u7A3F\uFF1B\u4E0E\u76F4\u63A5\u6253\u5F00\u539F\u5377\u6587\u4EF6\u662F\u4E24\u4E2A\u5165\u53E3\u3002</p>`,
      footer: `${actionButton({ label: "\u8FD4\u56DE\u56DE\u586B", size: "sm" })}${actionButton({ label: "\u5728\u9898\u5E93\u67E5\u770B\u539F\u5377", variant: "primary" })}`
    });
    const paperView = view(`
    <div class="mn-page-head mn-library-page-head"><h1>\u9898\u5E93</h1><div class="mn-library-coverage">${actionButton({ label: "\u8FD4\u56DE\u91CD\u7EC3\u5305 \xB7 \u56DE\u5230 P01", variant: "primary", size: "sm" })}</div></div>
    <div class="mn-library-bar"><button class="mn-scope-button" type="button"><span class="mn-scope-name">\u793A\u4F8B\u5377\u4E00</span><span class="mn-scope-count">20 \u9898</span></button></div>
    <p class="mn-library-info">\u5173\u8054\u91CD\u7EC3\u5305\uFF1A\u82F1\u8BED\u91CD\u7EC3-2026-01-02-A\uFF08P01\u3001P02 \u6765\u81EA\u672C\u5377\uFF09</p>
    ${libraryRow({ number: "Q6", stem: "He ___ to school every day.", context: "\u5355\u9009" })}
    ${libraryRow({ number: "Q7", stem: questions["q-jia-007"].stem, context: "\u5355\u9009 \xB7 \u91CD\u7EC3\u5305 P01", current: true, checked: true })}
    ${libraryRow({ number: "Q8", stem: "Look! The children ___ on the playground.", context: "\u5355\u9009" })}
    ${libraryRow({ number: "Q15", stem: questions["q-jia-015"].stem, context: "\u586B\u7A7A \xB7 \u91CD\u7EC3\u5305 P02", current: true })}
    <p class="mn-library-info">\u5217\u8868\u53EA\u663E\u793A\u4E0E\u672C\u6B21\u5B9A\u4F4D\u76F8\u5173\u7684 4 \u9898\uFF1B\u5168\u90E8 20 \u9898\u5728\u9898\u76EE\u5217\u8868\u91CC\u4ECD\u53EF\u7FFB\u9875\u67E5\u770B\uFF0C\u672A\u9009\u9898\u4E0D\u53D7\u5F71\u54CD\u3002</p>`, 760);
    return `${source}${paperView}`;
  }
  function s11() {
    const empty = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B",
      body: `
      <p role="alert" class="hn-warnline">1 \u4E2A\u767B\u8BB0\u7684\u91CD\u7EC3\u5305\u7F3A\u5C11\u6587\u4EF6\uFF0C\u539F\u56E0\u548C\u6062\u590D\u5165\u53E3\u89C1\u300C\u5BF9\u8D26\u300D\u3002</p>
      ${emptyState(
        "\u6682\u65E0\u53EF\u56DE\u586B\u7684\u91CD\u7EC3\u5305",
        "\u5728\u9898\u5E93\u7684\u9898\u76EE\u5217\u8868\u52FE\u9009\u9898\u76EE\uFF0C\u70B9\u300C\u751F\u6210\u91CD\u7EC3\u5305\u300D\u3002\u65E7\u7248\u91CD\u7EC3\u5305\u9700\u8981\u91CD\u65B0\u751F\u6210\u3002",
        `${actionButton({ label: "\u751F\u6210\u91CD\u7EC3\u5305", variant: "primary" })}${actionButton({ label: "\u6253\u5F00\u5BF9\u8D26" })}`
      )}`
    });
    const noMatch = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B",
      body: `
      ${searchBox({ placeholder: "\u641C\u7D22\u5B66\u751F\u5377\u6587\u4EF6\u540D\u6216\u8DEF\u5F84", ariaLabel: "\u641C\u7D22\u5B66\u751F\u5377\u6587\u4EF6\u540D\u6216\u8DEF\u5F84", value: "\u7269\u7406" })}
      <p role="status">\u6CA1\u6709\u5339\u914D\u7684\u91CD\u7EC3\u5305\uFF0C\u8BF7\u6E05\u7A7A\u641C\u7D22\uFF08\u5171 2 \u4EFD\uFF0C\u5747\u672A\u5339\u914D\uFF09\u3002</p>
      ${actionButton({ label: "\u6E05\u7A7A\u641C\u7D22", size: "sm" })}`
    });
    const loading = modal({
      size: "lg",
      className: "mn-practice-marks",
      header: "\u7EB8\u9762\u56DE\u586B",
      body: `<p role="status">\u6B63\u5728\u8BFB\u53D6\u91CD\u7EC3\u5305\u2026</p><p class="mn-library-info">\u8BFB\u53D6\u5B8C\u6210\u524D\u4E0D\u80FD\u63D0\u4EA4\uFF0C\u4E5F\u4E0D\u4F1A\u8BEF\u62A5\u4E3A\u7A7A\u5E93\u3002</p>`
    });
    return `${empty}${noMatch}${loading}`;
  }
  var scenarios = {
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
    S11: s11
  };
  var scenarioMeta = {
    S1: { title: "\u751F\u6210\u786E\u8BA4\u4E0E\u56DE\u6267", ui: "UI-R1-01", panels: ["\u9898\u5E93\u52FE\u9009\u6761", "\u751F\u6210\u786E\u8BA4\u6846", "\u751F\u6210\u56DE\u6267"] },
    S2: { title: "\u5217\u8868\u4E0E\u5931\u6548\u5305", ui: "UI-R1-02", panels: ["\u7EB8\u9762\u56DE\u586B\u5217\u8868\uFF08\u542B\u540C\u540D\u5931\u6548\u5305\uFF09", "\u65E7\u5305\u8BE6\u60C5\uFF08\u53EA\u8BFB\uFF09"] },
    S3: { title: "\u5BF9\u8D26\u4E0E\u4F5C\u7B54\u5386\u53F2", ui: "UI-R1-03", panels: ["\u5BF9\u8D26", "\u4F5C\u7B54\u8BB0\u5F55\uFF08\u624B\u52A8/\u672A\u8BB0\u5F55\uFF09"] },
    S4: { title: "\u4E09\u5165\u53E3\u540C\u4E00\u63A7\u4EF6", ui: "UI-R2-01", panels: ["\u4ECA\u65E5\u590D\u4E60", "\u9898\u5E93\u9519\u9898\u4F5C\u7B54", "\u7EB8\u9762\u56DE\u586B"] },
    S5: { title: "\u56DE\u586B\u5F55\u5165", ui: "UI-R2-02", panels: ["P01 \u56DE\u8BFB\u9009\u4E2D", "P02 \u7A7A\u5360\u4F4D", "P03 \u9519\u62FC\u672A\u5224"] },
    S6: { title: "\u4E24\u503C\u6838\u5BF9\u4E0E\u5173\u95ED\u786E\u8BA4", ui: "UI-R2-03", panels: ["\u5B66\u751F\u5377\u4E0E\u4F60\u7684\u4F5C\u7B54", "\u6709\u635F\u5173\u95ED\u786E\u8BA4"] },
    S7: { title: "\u63D0\u4EA4\u524D\u540E", ui: "UI-R3-01", panels: ["\u63D0\u4EA4\u786E\u8BA4", "\u7ED3\u679C\u533A"] },
    S8: { title: "\u963B\u6B62\u8FC7\u671F\u63D0\u4EA4", ui: "UI-R3-02", panels: ["\u5931\u6548\u786E\u8BA4\u4E0E\u91CD\u65B0\u8BFB\u53D6"] },
    S9: { title: "\u4E24\u79CD\u5931\u8D25", ui: "UI-R3-03", panels: ["\u672A\u5165\u8D26\u53EF\u91CD\u8BD5", "\u5DF2\u8BB0\u5F55\u5F85\u540C\u6B65"] },
    S10: { title: "\u6765\u6E90\u4E0E\u6574\u5377", ui: "UI-R4-01", panels: ["\u6765\u6E90\u533A", "\u9898\u5E93\u6307\u5B9A\u5377\u5B9A\u4F4D"] },
    S11: { title: "\u7A7A\u9519\u4E0E\u5C0F\u5C4F", ui: "UI-R4-02", panels: ["\u7A7A\u6001\u4E0E\u7F3A\u5377\u8B66\u793A", "\u641C\u7D22\u65E0\u5339\u914D", "\u52A0\u8F7D\u6001"] }
  };

  // preview/harness.ts
  var icons = {
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>'
  };
  function injectIcons(root) {
    root.querySelectorAll("[data-icon]").forEach((span) => {
      const name = span.dataset.icon ?? "";
      const path = icons[name];
      if (!path) return;
      span.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
    });
  }
  function boot() {
    const params = new URLSearchParams(location.search);
    const metaKey = document.querySelector('meta[name="scenario"]')?.content ?? "S1";
    const key = (params.get("s") ?? metaKey).toUpperCase();
    const theme = params.get("theme") === "dark" ? "dark" : "light";
    if (theme === "dark") document.body.classList.add("theme-dark");
    const meta = scenarioMeta[key] ?? { title: key, ui: "", panels: [] };
    const reportHeight = () => {
      document.title = `${key} ${meta.title} \xB7 PRAC2 \u6837\u7A3F \xB7 h=${document.body.scrollHeight}`;
    };
    reportHeight();
    const head = document.getElementById("hn-head");
    head.innerHTML = `<strong>${key} ${meta.title}</strong><span>\u5F15\u7528 ${meta.ui} \xB7 \u5408\u6210\u5360\u4F4D\u6570\u636E \xB7 \u771F\u5B9E\u7EC4\u4EF6\u4E0E\u6837\u5F0F \xB7 \u6837\u7A3F\u5206\u652F\u4E0D\u5408\u5165\u4EA7\u54C1</span><span class="hn-head-panels">${meta.panels.join(" / ")}</span>`;
    const mount = document.getElementById("mount");
    const render = scenarios[key];
    mount.innerHTML = render ? render() : `<p>\u672A\u77E5\u573A\u666F ${key}</p>`;
    injectIcons(mount);
    if (params.get("focus")) {
      const first = mount.querySelector("input[type=search], input[type=text], input[type=radio]");
      first?.focus();
    }
    window.addEventListener("load", reportHeight);
  }
  document.addEventListener("DOMContentLoaded", boot);
})();
