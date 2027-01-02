import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = join(root, "src/mistake-notebook");
const stylesRoot = join(sourceRoot, "styles");
const cssFiles = readdirSync(stylesRoot).filter((file) => file.endsWith(".css"));
const css = new Map(cssFiles.map((file) => [file, readFileSync(join(stylesRoot, file), "utf8")]));
const businessCss = [...css.entries()].filter(([file]) => file !== "tokens.css").map(([, body]) => body).join("\n");
const allCss = [...css.values()].join("\n");
const view = readFileSync(join(sourceRoot, "view.ts"), "utf8");
const domainReviewQueue = readFileSync(join(sourceRoot, "domain/review-queue.ts"), "utf8");
const domainQuestionSearch = readFileSync(join(sourceRoot, "domain/question-search.ts"), "utf8");
const analysisCards = readFileSync(join(sourceRoot, "ui/analysis-cards.ts"), "utf8");
const components = readFileSync(join(sourceRoot, "ui/components.ts"), "utf8");
const answerCard = readFileSync(join(sourceRoot, "ui/answer-card.ts"), "utf8");
const modals = readFileSync(join(sourceRoot, "ui/modals.ts"), "utf8");
const markdown = readFileSync(join(sourceRoot, "adapters/markdown.ts"), "utf8");
const pluginMain = readFileSync(join(sourceRoot, "main.ts"), "utf8");
const settings = readFileSync(join(sourceRoot, "settings.ts"), "utf8");
const settingsTab = readFileSync(join(sourceRoot, "settings-tab.ts"), "utf8");
const smokeScript = readFileSync(join(root, "tests/obsidian-ui-smoke.mjs"), "utf8");
// 界面文案来源包含设置页与示例正文：示例会被原样贴进导入框并出现在预览表格里。
const topicManager = ["topic-manager", "topic-questions"].map(name => readFileSync(join(sourceRoot, "ui", name + ".ts"), "utf8")).join("\n");
const topicEditor = readFileSync(join(sourceRoot, "ui/topic-editor.ts"), "utf8");
const library = ["question-library", "library-scope", "practice-session", "practice-answer", "library-answers", "library-search", "library-topics", "topic-suggestions", "question-editor", "topic-connection"].map(name => readFileSync(join(sourceRoot, "ui", name + ".ts"), "utf8")).join("\n");
const backupPanel = readFileSync(join(sourceRoot, "ui/backup-panel.ts"), "utf8");
const libraryScope = readFileSync(join(sourceRoot, "ui/library-scope.ts"), "utf8");
const knowledgeLearning = readFileSync(join(sourceRoot, "ui/knowledge-learning.ts"), "utf8");
const uiSource = [view, components, answerCard, modals, analysisCards, topicManager, topicEditor, library].join("\n");
const uiTextSource = [uiSource, settings, settingsTab].join("\n");

function declarations(body, property) {
  return [...body.matchAll(new RegExp(`(?:^|[;{])\\s*${property}\\s*:\\s*([^;]+)`, "g"))].map((match) => match[1].trim());
}

// 逐条取 CSS 规则的选择器与声明体，供"按类名/按属性"的结构化断言使用。
function rules(body) {
  return [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, block]) => ({ selector: selector.replace(/\/\*[\s\S]*?\*\//g, "").trim(), block }))
    .filter((rule) => rule.selector && !rule.selector.startsWith("@"));
}

function listTsSources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return listTsSources(full);
    return entry.name.endsWith(".ts") ? [full] : [];
  });
}

// 全部 TS 源码（含 adapters/domain），内联样式与文案都受界面规范约束。
const tsSources = listTsSources(sourceRoot).map((file) => [relative(sourceRoot, file).split("\\").join("/"), readFileSync(file, "utf8")]);

test("字阶只能引用 12/14/16/18 四档令牌", () => {
  const allowed = new Set(["var(--mn-font-xs)", "var(--mn-font-sm)", "var(--mn-font-md)", "var(--mn-font-lg)", "var(--mn-font-stat)", "var(--mn-font-card-title)", "var(--mn-font-task)", "inherit"]);
  for (const [file, body] of css) {
    for (const value of declarations(body, "font-size")) {
      assert.ok(allowed.has(value), `${file} 存在非法字阶：${value}`);
    }
  }
  const tokens = css.get("tokens.css");
  assert.match(tokens, /--mn-font-xs:\s*12px/);
  assert.match(tokens, /--mn-font-sm:\s*14px/);
  assert.match(tokens, /--mn-font-md:\s*16px/);
  assert.match(tokens, /--mn-font-lg:\s*18px/);
  assert.match(tokens, /--mn-font-stat:\s*24px/);

  // font 简写会把字号夹带进来，只能用于继承。
  for (const [file, body] of css) {
    for (const value of declarations(body, "font")) {
      assert.equal(value, "inherit", `${file} 的 font 简写只能写 inherit，否则绕过字阶令牌：${value}`);
    }
  }

  // 模板里的内联样式同样不能自带字号、字体与颜色。
  for (const [file, body] of tsSources) {
    for (const match of body.matchAll(/style="([^"]*)"/g)) {
      assert.doesNotMatch(match[1], /\bfont-size\b|\bfont-family\b|\b(?:background|color)\s*:|\bborder-radius\b/, `${file} 的内联样式绕过令牌：${match[1]}`);
    }
  }
});

test("卡片、控件与弹窗圆角使用 cheeses 尺度", () => {
  const tokens = css.get("tokens.css");
  assert.match(tokens, /--mn-radius:\s*10px/);
  assert.match(tokens, /--mn-radius-sm:\s*6px/);
  assert.match(tokens, /--mn-control-radius:\s*6px/);
  assert.match(tokens, /--mn-modal-radius:\s*10px/);

  // 白名单而非黑名单：圆角只认令牌，加上纯圆点与无圆角。
  const allowed = new Set([
    "var(--mn-radius)",
    "var(--mn-radius-sm)",
    "var(--mn-control-radius)",
    "var(--mn-button-radius)",
    "var(--mn-code-radius)",
    "var(--mn-modal-radius)",
    "var(--mn-radius-pill)",
    "0",
    "50%",
    "inherit",
  ]);
  const properties = ["border-radius", "border-top-left-radius", "border-top-right-radius", "border-bottom-left-radius", "border-bottom-right-radius"];
  for (const [file, body] of css) {
    for (const property of properties) {
      for (const value of declarations(body, property)) {
        for (const atom of value.split(/[\s/]+/).filter(Boolean)) {
          assert.ok(allowed.has(atom), `${file} 的 ${property} 出现未收口尺度：${atom}（${value}）`);
        }
      }
    }
  }
});

test("边框、焦点环与阴影只能引用单源令牌", () => {
  const allowedBorders = new Set(["var(--mn-line)", "var(--mn-line-strong)", "var(--mn-line-dotted)", "var(--mn-line-transparent)", "0"]);
  for (const property of ["border", "border-top", "border-right", "border-bottom", "border-left"]) {
    for (const value of declarations(businessCss, property)) {
      assert.ok(allowedBorders.has(value), `${property} 未走令牌：${value}`);
    }
  }

  // border-color 同样只能取令牌色，不能就地写颜色。
  const allowedBorderColors = new Set(["var(--mn-border)", "var(--mn-border-strong)", "var(--mn-accent)", "transparent"]);
  for (const value of declarations(businessCss, "border-color")) {
    assert.ok(allowedBorderColors.has(value), `border-color 未走令牌：${value}`);
  }
  for (const value of declarations(businessCss, "border-width")) {
    assert.equal(value, "0", `border-width 未走令牌：${value}`);
  }

  // 焦点环此前是裸的 2px solid accent，现在必须走令牌。
  const allowedOutlines = new Set(["var(--mn-focus-ring)", "var(--mn-focus-ring-soft)", "none", "0"]);
  for (const value of declarations(businessCss, "outline")) {
    assert.ok(allowedOutlines.has(value), `outline 未走令牌：${value}`);
  }
  for (const value of declarations(businessCss, "outline-offset")) {
    assert.equal(value, "var(--mn-focus-ring-offset)", `outline-offset 未走令牌：${value}`);
  }

  for (const value of declarations(businessCss, "box-shadow")) {
    assert.ok(["var(--mn-shadow)", "var(--mn-inset-shadow)", "var(--mn-card-shadow)", "var(--mn-card-shadow-hover)"].includes(value), `阴影未走令牌：${value}`);
  }

  const tokens = css.get("tokens.css");
  assert.match(tokens, /--mn-focus-ring:\s*2px solid var\(--mn-accent\)/, "tokens.css 缺少焦点环令牌");
  assert.match(tokens, /--mn-focus-ring-soft:\s*2px solid var\(--mn-accent-soft\)/, "tokens.css 缺少柔和焦点环令牌");
  assert.match(tokens, /--mn-focus-ring-offset:\s*2px/, "tokens.css 缺少焦点环偏移令牌");
});

test("状态零彩底且无左侧装饰竖条", () => {
  assert.doesNotMatch(allCss, /background:\s*color-mix\(in srgb, var\(--mn-(?:success|danger|warning)/);
  assert.doesNotMatch(allCss, /color-mix\([^)]*var\(--mn-(?:success|danger|warning)/);
  assert.doesNotMatch(allCss, /\.mn-(?:question-card|stat)::before/);
  assert.doesNotMatch(allCss, /border-left:[^;]*(?:accent|danger)/);
  // 状态色只能落在圆点上，不得作为卡片、胶囊、列表项等容器的底色。
  const containers = /\.mn-(?:pill|card|stat|bank-row|question-card|paper-item|paper-list|cleared-row|round-list|empty|badge|tab)\b/;
  for (const [file, body] of css) {
    for (const [, selector, declarations] of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!containers.test(selector)) continue;
      const fill = declarations.match(/background(?:-color)?\s*:\s*([^;]+)/);
      if (fill) assert.doesNotMatch(fill[1], /var\(--mn-(?:success|danger|warning)/, `${file} 的 ${selector.trim()} 用状态色做底：${fill[1].trim()}`);
    }
  }
  assert.match(components, /mn-plain-status/);
  assert.doesNotMatch(components, /<i aria-hidden="true"><\/i>/);
});

test("可读文字不使用最弱文字色", () => {
  assert.doesNotMatch(allCss, /--mn-faint/);
  // 分隔线、悬停底色这类低对比令牌不得当作正文颜色。
  const weak = new Set(["var(--mn-border)", "var(--mn-border-strong)", "var(--mn-line)", "var(--mn-line-strong)", "var(--mn-hover)"]);
  for (const [file, body] of css) {
    for (const value of declarations(body, "color")) {
      assert.ok(!weak.has(value), `${file} 用低对比令牌当文字色：${value}`);
    }
  }
});

test("界面与随卷 Markdown 禁止中点和装饰符号", () => {
  assert.doesNotMatch(uiTextSource, /[·↔✓✗→]/);
  assert.doesNotMatch(markdown, /·/);
  assert.doesNotMatch(allCss, /[·↔✓✗→]/);
});

test("主导航承担唯一页名，答题区不使用重复页头和说明条", () => {
  assert.doesNotMatch(uiSource, /pageHeading|mn-eyebrow|mn-judge-hint/);
  assert.doesNotMatch(view, /<article class="mn-card mn-question-card/);
});

test("读取与后台扫描失败都有就近重试", () => {
  assert.match(view, /mn-retry-load/);
  assert.match(view, /renderScanError/);
  assert.match(view, /this\.scanError = error instanceof Error/);
});

test("错题本独立注册，启动和冒烟只使用自己的数据目录", () => {
  const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const sample = join(root, "obsidian-sample-vault");
  const enabled = JSON.parse(readFileSync(join(sample, ".obsidian/community-plugins.json"), "utf8"));
  assert.equal(manifest.id, "mistake-notebook");
  assert.deepEqual(enabled.filter(id => id.endsWith(manifest.id)), [manifest.id]);
  assert.match(settings, /DEFAULT_DATA_FOLDER = "\.mistake-notebook\/english-srs"/);
  const loading = pluginMain.slice(pluginMain.indexOf("async loadSettings()"), pluginMain.indexOf("async updateSettings("));
  assert.match(loading, /\.\.\.DEFAULT_SETTINGS, \.\.\.saved/);
  assert.doesNotMatch(loading, /vault\.adapter|saveData\(/);
  const folders = readdirSync(sample).filter(name => existsSync(join(sample, name, "english-srs")));
  assert.deepEqual(folders, [`.${manifest.id}`]);
  assert.deepEqual([...smokeScript.matchAll(/obsidian-sample-vault\/(\.[^/"\s]+)\/english-srs/g)].map(match => match[1]), [`.${manifest.id}`]);
});

test("视觉冒烟还原样例库后关闭恢复期确认框", () => {
  assert.match(
    smokeScript,
    /function restoreVault\(\) \{[\s\S]*?\.mn-confirm-modal \[data-cancel\]/,
    "视觉冒烟恢复会短暂删除原卷，必须关闭过期清理确认框",
  );
});

test("插件卸载时关闭自己的确认框", () => {
  assert.match(
    pluginMain,
    /onunload\(\): void \{[\s\S]*?\.mn-confirm-modal \[data-cancel\]/,
    "确认框独立于视图生命周期，插件卸载必须取消未决危险操作",
  );
});

test("导入草稿覆盖、清空和离开都有守卫", () => {
  assert.match(view, /importDirty/);
  assert.match(view, /replaceImportDraft/);
  assert.match(view, /clearImportDraft/);
  assert.match(view, /保留草稿并离开/);
  assert.match(modals, /class ConfirmActionModal/);
});

test("确认框执行中防关闭，失败保留上下文", () => {
  const learning = readFileSync(join(sourceRoot, "ui/knowledge-learning.ts"), "utf8");
  assert.match(modals, /private busy = false;/);
  assert.match(modals, /close\(\): void \{\s*if \(this\.busy\) return;/);
  assert.match(modals, /await this\.onConfirm\(\);/);
  assert.match(modals, /aria-live="polite"/);
  assert.match(modals, /正在执行，请勿关闭弹窗。/);
  assert.match(modals, /执行失败：/);
  assert.match(css.get("modals.css"), /\.mn-confirm-status\.is-error \{/);
  assert.equal([...view.matchAll(/return this\.run\(async \(\) => \{/g)].length, 5);
  assert.equal([...view.matchAll(/\}, "throw"\);/g)].length, 4);
  assert.equal([...view.matchAll(/pruneOrphanAttempts/g)].length, 0, "旧孤儿清理入口必须移除");
  assert.match(pluginMain, /return this\.store\.removeDeletedPaper/);
  assert.match(topicManager, /"合并", \(\) => this\.commit/);
  assert.match(learning, /\(\) => this\.createNote\(\)/);
  assert.match(learning, /\(\) => this\.adoptNote\(path\)/);
});

test("按钮样式选择器必须压过 Obsidian 宿主默认 button 规则", () => {
  // 按钮类名从模板里现取，新增按钮类不需要同步维护名单。
  const buttonClasses = new Set();
  for (const [, body] of tsSources) {
    for (const match of body.matchAll(/<button[^>]*class="([^"]+)"/g)) {
      for (const name of match[1].split(/\s+/)) {
        if (/^[a-z][\w-]*$/i.test(name)) buttonClasses.add(name);
      }
    }
  }
  assert.ok(buttonClasses.has("mn-button") && buttonClasses.has("mn-tab"), "未能从模板中识别按钮类名");

  for (const [file, body] of css) {
    for (const rule of rules(body)) {
      for (const part of rule.selector.split(",")) {
        const selector = part.trim();
        if (!selector) continue;
        const usesButtonClass = [...buttonClasses].some((name) => new RegExp(`\\.${name}(?![\\w-])`).test(selector));
        const usesButtonElement = /(^|[\s>+~])button(?![\w-])/.test(selector);
        if (!usesButtonClass && !usesButtonElement) continue;
        assert.match(selector, /^\.mn-(?:root|modal)\b/, `${file} 存在未限定 .mn-root/.mn-modal 的按钮规则：${selector}`);
      }
    }
  }

  assert.match(css.get("shell.css"), /\.mn-root button\.mn-tab\s*\{/);
  assert.match(css.get("shell.css"), /\.mn-root button\.mn-tab \{[^}]*font-weight: 600/, "主导航页签默认需要加粗");
  assert.match(css.get("notebook.css"), /\.mn-root button\.mn-paper-trigger \{[^}]*height: var\(--mn-control-height-sm\)[^}]*font-size: var\(--mn-font-sm\)/, "卷子名标头应与全局 32px 控件和 14px 字号对齐");
  assert.match(css.get("notebook.css"), /\.mn-stem-text \{[^}]*font-size: var\(--mn-font-md\)/, "随卷题干应使用全局 16px 正文字阶，不得放大到 18px");
  assert.match(css.get("components.css"), /\.mn-root button\.mn-button,\s*\.mn-modal button\.mn-button\s*\{/);
  assert.match(css.get("components.css"), /\.mn-root button\.mn-paper-item\s*\{/);
  assert.match(css.get("components.css"), /\.mn-root button\.mn-link-button,\s*\.mn-root button\.mn-question-link\s*\{/);
  assert.match(css.get("components.css"), /\.mn-root \.mn-task-index,/);
});

test("页面与随卷 Markdown 不暴露块 ID、内联字段等底层标记", () => {
  assert.doesNotMatch(uiSource, /#\^/);
  assert.doesNotMatch(uiSource, /local_block_id/);
  // 结构化模板把 qid、paper_id 与 Block ID 写进隐藏契约，阅读视图不展示这些字段。
  assert.match(markdown, /mistake-notebook-question|mistake-notebook-review/);
  assert.match(markdown, /\^nb-\$\{link\.local_block_id\}/);
  assert.match(markdown, /questionHeading/);
  assert.match(markdown, /<%\s*\.\.\.\s*%>|Templater/);
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  assert.match(store, /hasTemplaterTag/);
  assert.match(store, /renderWithTemplater/);
});

test("纯图标按钮具备统一说明，复习队列直接显示题号", () => {
  // 导入页清空按钮已改为带文字的「清空内容」，不应再使用纯图标按钮。
  const iconButtons = [...view.matchAll(/<button[^>]*class="[^"]*mn-icon-button[^"]*"[^>]*>/g)].map((match) => match[0]);
  assert.equal(iconButtons.length, 0, `不应再出现纯图标 mn-icon-button：${iconButtons.join(" | ")}`);

  // 复习队列左侧直接显示题号，不再渲染无用的防误勾问号按钮。
  assert.match(view, /class="mn-task-index">\$\{question\.question_no\}/);
  assert.doesNotMatch(view, /data-guard|mn-guard-check|mn-guard-modal|ReviewGuardModal/, "复习队列不应再渲染防误勾问号按钮");
  assert.doesNotMatch(allCss, /\.mn-guard-|\.mn-has-tooltip/);
});

test("按钮统一走共享组件，标签完整展示并支持搜索与分页", () => {
  const components = readFileSync(join(sourceRoot, "ui/components.ts"), "utf8");
  assert.match(components, /export function actionButton\(/, "缺少共享动作按钮组件 actionButton");
  assert.match(components, /export function iconButton\(/, "缺少共享图标按钮组件 iconButton");
  assert.match(css.get("components.css"), /\.mn-root button\.mn-button,\s*\.mn-modal button\.mn-button \{[^}]*height: var\(--mn-button-height\)/, "动作按钮高度必须走统一令牌");
  assert.match(css.get("components.css"), /\.mn-root button\.mn-button\.mn-button-sm,[\s\S]*?height: var\(--mn-button-height-sm\)/, "补充按钮需走统一的紧凑高度档位");
  assert.match(css.get("components.css"), /\.mn-card\.is-dropdown-open[\s\S]*?overflow: visible/, "卡片内下拉浮层不能被卡片 overflow 裁切");
  assert.match(view, /searchable: true/, "标签筛选下拉缺少搜索");
  assert.match(analysisCards, /data-analysis-tag-search/, "薄弱知识点缺少搜索框");
  assert.match(analysisCards, /data-analysis-tag-page/, "薄弱知识点缺少分页按钮");
  assert.match(analysisCards, /pagerHtml\(/, "薄弱知识点缺少共享分页条");
  assert.doesNotMatch(css.get("analysis.css"), /\.mn-weak-leaf \{[^}]*text-overflow: ellipsis/, "知识点叶子名称不能再省略截断");
});

test("题库合并为单列表，行内只保留题干与灰字来源", () => {
  assert.match(library, /view: "list" \| "notebook"/);
  assert.match(library, /class="mn-library-row"/);
  assert.match(library, /class="mn-question-link"/);
  assert.match(library, /class="mn-library-info"/);
  assert.doesNotMatch(library, /data-library-mode|notebookCardHtml|mn-field-row/);
  assert.match(library, /data-manage-topics/);
  assert.match(library, /data-library-view="list"/);
  assert.match(library, /data-library-view="notebook"/);
  assert.doesNotMatch(library, /class="mn-question-type|statusPill\(|resultStatus\(/);
  assert.match(css.get("library.css"), /\.mn-library-row \{/);
});

test("本次错因标签点击后完整同步选中态", () => {
  const start = topicEditor.indexOf("const renderCauses = () => {");
  const end = topicEditor.indexOf("custom.onkeydown", start);
  assert.ok(start > 0 && end > start, "找不到错因标签渲染逻辑");
  const causes = topicEditor.slice(start, end);

  assert.match(causes, /aria-pressed="\$\{this\.causes\.includes\(name\)\}"/, "错因标签缺少可访问选中态");
  assert.match(causes, /choices\.onclick[\s\S]*renderCauses\(\);/, "错因点击必须重绘完整选中态");
  assert.doesNotMatch(causes, /choices\.onclick[\s\S]*button\.setAttribute\("aria-pressed"/, "错因点击不能只更新单个按钮属性");
});

test("颜色字面量与派生色只能出现在令牌源", () => {
  const literal = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
  for (const [file, body] of css) {
    if (file === "tokens.css") continue;
    assert.doesNotMatch(body, literal, `${file} 混入颜色字面量，应改为引用令牌`);
    assert.doesNotMatch(body, /color-mix\(/, `${file} 就地派生颜色，应改为引用令牌`);
  }
  assert.doesNotMatch(uiTextSource, literal, "界面源码混入颜色字面量，应改为引用令牌类名");
});

test("三张表的列名来自同一常量且不手写表头", () => {
  assert.match(components, /export const TABLE_LABELS/);

  // 表头、空态与单元格只能由 dataTable 生成，模板里不得再手写 table。
  for (const [file, body] of [["view.ts", view], ["ui/modals.ts", modals]]) {
    assert.doesNotMatch(body, /<table[\s>]/, `${file} 手写了 table，应改用 dataTable`);
    assert.doesNotMatch(body, /<th[\s>]/, `${file} 手写了表头，应改用 TABLE_LABELS`);
    assert.doesNotMatch(body, /class="mn-table-empty"/, `${file} 手写了空态，应交给 dataTable`);
  }
  assert.equal((view.match(/dataTable\(/g) || []).length, 1, "view.ts 只应保留导入预览 1 处 dataTable 调用");
  assert.equal((modals.match(/dataTable\(/g) || []).length, 1, "modals.ts 应有 1 处 dataTable 调用");

  const labelsStart = components.indexOf("export const TABLE_LABELS");
  const tableLabels = components.slice(labelsStart, components.indexOf("} as const;", labelsStart));
  const label = (key) => {
    const match = tableLabels.match(new RegExp(`\\b${key}:\\s*"([^"]+)"`));
    assert.ok(match, `TABLE_LABELS 缺少 ${key}`);
    return match[1];
  };
  assert.equal(label("result"), "判分", "判对错列必须统一叫「判分」");
  assert.equal(label("due"), "下次复习", "排程列必须统一叫「下次复习」");
  assert.equal(label("responded"), "作答", "学生作答列必须统一叫「作答」");
  assert.doesNotMatch(view + modals, /"结果"/, "旧列名「结果」不得回流");

  // 表格尺寸单源：宽度走令牌，弹窗不得另写 min-width。
  assert.match(css.get("components.css"), /min-width: var\(--mn-table-min\)/, "表格宽度应引用 --mn-table-min");
  assert.match(css.get("tokens.css"), /--mn-table-min:\s*680px/, "tokens.css 缺少 --mn-table-min");
  assert.doesNotMatch(css.get("modals.css"), /min-width/, "弹窗不得单独覆盖表格宽度");
  assert.match(css.get("components.css"), /table-layout: fixed/, "表格应使用固定列宽布局");
});

test("学习分析只保留成效、诊断与行动，复盘错题库只放错题队列", () => {
  const analysisStart = view.indexOf("private overviewCard");
  const analysisEnd = view.indexOf("private async vaultContent");
  assert.ok(analysisStart > 0 && analysisEnd > analysisStart, "找不到学习分析模板");
  const analysis = view.slice(analysisStart, analysisEnd) + analysisCards;
  assert.match(analysis, /mn-analysis-canvas/, "学习分析缺少按天趋势");
  assert.match(analysis, /mn-analysis-tag-card/, "学习分析缺少知识点诊断");
  assert.match(analysis, /collapsibleCard\(\{\s*id: "analysis-overview",\s*headLead: metricTabs,[\s\S]*?actions: rangeTabs/, "作答统计标头左侧放指标页签、右侧放区间页签");
  assert.match(analysis, /class="mn-text-seg mn-overview-metrics"[\s\S]*?data-trend="\$\{item\.key\}"[\s\S]*?aria-pressed="\$\{this\.trendMetric === item\.key\}"/, "指标改为下划线页签并暴露选中状态");
  assert.match(analysis, /class="mn-text-seg mn-overview-ranges"[\s\S]*?data-analysis-range="\$\{days\}"[\s\S]*?aria-pressed="\$\{this\.analysisRange === days\}"/, "区间改为下划线页签并暴露选中状态");
  assert.doesNotMatch(analysis, /trendSummary|mn-chart-head|mn-trend-caption|aria-labelledby="mn-trend-caption"/, "作答统计不再放三张趋势数值卡与图例标题");
  assert.doesNotMatch(analysis, /mn-kpi-grid|mn-kpi-value|作答总数|学习活跃|连续打卡|待优先处理/, "作答统计不再堆 KPI 卡片");
  assert.doesNotMatch(analysis, /data-analysis-jump|data-analysis-start-review/, "分析页不再放待优先处理 KPI 或全量开始复习主入口");
  assert.match(analysis, /mountAnswerTrendChart\(/, "作答统计应挂载 Chart.js 折线图");
  assert.match(analysis, /mn-chart-empty[\s\S]*还没有作答记录[\s\S]*data-analysis-home/, "无数据时应显示引导浮层与回今日复习的次引导");
  assert.match(analysis, /去导入卷子[\s\S]*?data-analysis-import/, "题库为空时应引导导入第一份卷子");

  assert.doesNotMatch(css.get("analysis.css"), /\.mn-analysis-toolbar/, "时间筛选器不再作为页面级顶部工具栏");
  assert.match(analysis, /mn-analysis-action-card/, "学习分析缺少复习行动");
  assert.doesNotMatch(analysis, /mn-pulse|mn-day-detail|mn-lane|buildLane|laneInsights/, "学习分析仍残留重复热力图或逐题泳道逻辑");

  // 分析页整体不得再出现「第 N 次」式表格；复盘错题库也不得回潮概览与轮次。
  assert.doesNotMatch(analysis, /dataTable\(/, "学习分析不应再放表格");
  assert.match(view, /this\.analysisCards\.mount\(/, "工作台缺少双卡片挂载");
  assert.doesNotMatch(analysisCards, /mountTagBar|destroy\(\): void/, "薄弱知识点不再挂载条形图");
  assert.doesNotMatch(analysis, /forgettingCurve|mn-curve-card|mn-analysis-policy|mn-complete-round/, "低价值理论图表、策略编辑和轮次操作不应留在学习分析");
  const tabsBlock = view.slice(view.indexOf("const TABS"), view.indexOf("export class MistakeNotebookView"));
  assert.doesNotMatch(tabsBlock, /id: "import"|id: "bank"/, "导入与旧队列不得占主导航页签");
  assert.match(tabsBlock, /id: "notebook", label: "题库"/, "题库应整合卷子与错题本");
  assert.match(tabsBlock, /id: "review", label: "学习分析"/, "主导航应包含「学习分析」名词页签");
  assert.match(view, /actionButton\(\{ label: (?:t\()?"导入卷子"\)?, variant: "primary", icon: "plus", className: "mn-nav-import", attrs: 'data-tab="import"' \}\)/, "导入卷子主按钮应放在主导航右侧");
  assert.doesNotMatch(view, /iconButton\(\{ icon: "(chart-line|database)"/, "顶栏不再放学习分析与数据文件图标按钮");
  assert.doesNotMatch(view, /data-tab="vault"/, "数据文件不再占主导航");
  assert.doesNotMatch(view, /private renderBank\(/, "错题队列已合并进今日复习，不再保留独立页面");
  const homeStart = view.indexOf("private renderHome");
  const home = view.slice(homeStart, view.indexOf("private setImportStep"));
  assert.doesNotMatch(home, /本轮概览|最近轮次|轮次完成记录/, "今日复习回潮了轮次/概览，应放到学习分析");
  assert.doesNotMatch(home, /mn-policy-fields/, "复习策略属于学习分析，不应留在今日复习");
  assert.match(home, /mn-text-seg[\s\S]*data-bank-tab="\$\{tab\.key\}"/, "今日复习应用下划线页签切换状态");
  assert.match(home, /key: "review"[\s\S]*key: "scheduled"[\s\S]*key: "leech"[\s\S]*key: "mastered"[\s\S]*key: "archived"/, "今日复习状态页签顺序应为待复习、巩固中、多次答错、已掌握、已归档");
  assert.match(home, /collapsibleCard\(\{\s*id: "home-bank",\s*title: `\$\{activeTab\.label\}/, "今日复习待复习列表应使用统一可折叠卡片标头");

  assert.match(domainQuestionSearch, /question\.title,/);
  assert.match(domainQuestionSearch, /\.\.\.question\.options,/);
  assert.match(domainQuestionSearch, /question\.answer,/);
  assert.match(domainQuestionSearch, /question\.explain,/);
  assert.match(domainQuestionSearch, /\.\.\.causes,/);
  assert.match(view, /搜题干、选项、答案、解析、错因、卷子名…/);
  assert.match(library, /搜题干、选项、答案、解析、错因、卷子名…/);

  // 脉冲与行动卡片的样式必须在样式目录里落地，不允许只写结构。
  assert.match(allCss, /\.mn-analysis-action-card/, "下一步复习卡片缺少样式");
  assert.match(analysisCards, /taskRow\(\{\s*tag: "button"[\s\S]*?className: "mn-analysis-action-row"/, "优先处理应复用共享 taskRow 组件");
  assert.match(readFileSync(join(sourceRoot, "ui/components.ts"), "utf8"), /export function taskRow\(/, "缺少共享待办任务行组件 taskRow");
  // 学习分析只放重点（反复错 + 巩固到期），并给分组直接开练入口。
  assert.match(analysis, /data-analysis-item/, "学习分析缺少题目详情入口");
  assert.match(analysis, /data-priority-practice/, "学习分析缺少分组直接练入口");
  assert.match(analysis, /data-analysis-tag-practice/, "薄弱知识点缺少练这组入口");
  assert.doesNotMatch(analysis, /顽固错题/, "顽固错题旧称呼不得回潮");
  assert.doesNotMatch(analysis, /mn-analysis-start-review|当前待复习/, "学习分析又重复了今日复习的全量列或开始复习按钮");
  assert.doesNotMatch(analysis, /错题队列|mn-analysis-go-bank/, "优先处理卡片不再显示「错题队列」入口");
  assert.doesNotMatch(analysis, /实时待办，不受时间范围影响/, "优先处理标头不再保留副标题文案");
  assert.match(analysisCards, /data-priority-tab="leech"[\s\S]*?data-priority-tab="returned"/, "优先处理需要两个分组");
  assert.match(analysisCards, /data-priority-page/, "优先处理需要支持查看完整题单");
  assert.match(analysisCards, /data-tag-metric="wrong"[\s\S]*?data-tag-metric="rate"/, "知识点需要支持次数和错误率切换");
  assert.match(analysisCards, /setAttribute\("aria-pressed"/, "分段控件应公开选中状态");
  assert.doesNotMatch(analysisCards, /mountTagBar|recentResults|mn-analysis-recent/, "薄弱知识点不再挂条形图，优先复习不写最近 5 次明细");
  assert.doesNotMatch(allCss, /\.mn-analysis-tag-bar/, "知识点条形图相关样式应清理干净");

  // 第二步：开始复习移标题行右上角，筛选收进筛选弹层（知识点树 + 搜索 + 已选标签 + 计数）。
  assert.match(view, /mn-nav-import[\s\S]*?mn-nav-review[\s\S]*?data-home-primary/, "开始复习应位于顶栏导入卷子按钮右侧");
  assert.match(home, /filterPopover\(\{[\s\S]*?id: "mn-home-filter"/, "今日复习缺少筛选弹层入口");
  assert.match(home, /data-home-applied/, "筛选弹层缺少已选小标签容器");
  assert.match(home, /data-home-point/, "筛选弹层缺少知识点树选项");
  assert.match(allCss, /\.mn-root button\.mn-text-seg-btn\.is-active::after \{[^}]*opacity: 1/, "下划线页签缺少选中态主题色下划线");
  assert.doesNotMatch(home, /mn-stat-grid|mn-tag-dropdown|mn-bank-search-row/, "旧状态卡、标签下拉与常驻搜索框应清理干净");
});

test("巩固间隔按艾宾浩斯阶梯逐次拉长", () => {
  const scheduler = readFileSync(join(sourceRoot, "domain/scheduler.ts"), "utf8");
  assert.match(scheduler, /export function consolidationIntervalDays/, "缺少间隔扩张函数");
  assert.match(scheduler, /2 \*\* step/, "间隔没有按次数翻倍");
  assert.match(scheduler, /Math\.min\([^)]*60\)/, "间隔缺少上限保护");
  assert.equal((scheduler.match(/consolidationIntervalDays\(config, card\.schedule\.streak\)/g) || []).length, 2, "两处巩固排期都应走扩张间隔");
});

test("全卷已分类时仍可复核，导入成功后触发自动分类", () => {
  assert.match(library, /AI 给题目分类/);
  assert.match(library, /this\.missing\.length \? "missing" : "review"/);
  assert.match(library, /review \|\| this\.suggestions\.length \? "" : "checked"/);
  assert.match(view, /await this\.store\.importPaper[\s\S]*?this\.topicAnalysis\.start\(result\.paper\.id\)/);
  assert.match(settingsTab, /new TopicConnectionModal/);
});

test("AI 整理只展示当前操作，核对时禁止空选保存", () => {
  const dialog = readFileSync(join(sourceRoot, "ui/topic-suggestions.ts"), "utf8");
  assert.match(dialog, /manual = this\.manual \|\| !configured/);
  assert.match(dialog, /manual \? paste : model/);
  assert.match(dialog, /this\.drafts\[this\.mode\] = raw\.value/);
  assert.match(dialog, /preview\.disabled = !raw\.value\.trim\(\)/);
  assert.match(dialog, /submit\.disabled = count === 0/);
  assert.match(dialog, /已排除 \$\{sameCurrent\.length\} 条与现分类相同的建议/);
  assert.match(dialog, /JSON\.stringify\(entry\.tags\) !== currentKey\(entry\)/);
});

test("数据文件页提供只读对账入口", () => {
  assert.match(view, /type VaultMode =\s*\| "reconcile"/);
  assert.match(view, /\["reconcile", "对账"\]/);
  assert.match(view, /private reconciliationHtml\(report: ReconciliationReport\)/);
  assert.match(view, /结果纯现算，不落库/);
  assert.match(view, /store\.reconcile\(\)/);
  assert.match(allCss, /\.mn-reconcile-counts \{/);
});

test("界面和模板使用用户能理解的名称", () => {
  const templates = ["原卷模板.md", "随卷错题本模板.md"].map(file =>
    readFileSync(join(root, "obsidian-sample-vault/07-模板/错题本", file), "utf8"));
  const chart = readFileSync(join(sourceRoot, "ui/analysis-chart.ts"), "utf8");
  const visible = [uiTextSource, chart, ...templates].join("\n").replace(/<!--[^]*?-->|^\s*(?:\/\/|\/\*|\*|console\.).*$/gm, "");
  assert.doesNotMatch(visible, /保鲜|漂移|试查|存档摘录|防腐化|落盘|题目池|待消除|已消除|独立勾判|实时待办|作答流水|真源文件|到期重现|检查解析|反复错|标答/);
});

test("知识点管理、导入提示和错因编辑入口贯通", () => {
  assert.doesNotMatch(analysisCards, /data-manage-topics/, "管理知识点入口不再放在学习分析");
  assert.match(library, /data-manage-topics/, "管理知识点入口保留在题库");
  assert.match(topicManager, /data-find-topic/);
  assert.match(topicEditor, /extends SuggestModal/);
  assert.match(view, /writeText\(importPrompt\(this.state, this.importFormat\)/);
  assert.match(view, /TABLE_LABELS.topics/);
  assert.match(answerCard, /submitted \? "" : .<details class="mn-topic-reveal"/);
  assert.match(view, /session.attemptId = attempt.attempt_id/);
  assert.match(modals, /data-edit-cause/);
  assert.match(modals, /data-edit-topic/);
});

test("学习分析骨架对齐成效、诊断与行动", () => {
  // 从分析页渲染开始到结束，覆盖成效、诊断和行动的全部模板。
  const analysisStart = view.indexOf("private overviewCard");
  const analysis = view.slice(analysisStart, view.indexOf("private async vaultContent")) + analysisCards;
  for (const marker of ["data-analysis-range", "mn-analysis-canvas", "mn-analysis-tag-card", "mn-analysis-action-card", "data-analysis-tag-practice", "data-priority-practice"]) {
    assert.match(analysis, new RegExp(marker), `学习分析缺少 ${marker}`);
  }
  assert.doesNotMatch(analysis, /mn-kpi-grid|mn-kpi-value|作答总数|学习活跃|连续打卡/, "学习分析不再放 KPI 卡片");
  assert.match(analysis, /\[7, 30, 90\]/, "区间控件必须固定为 7/30/90 三档");
  assert.doesNotMatch(analysis, /dataTable\(/, "学习分析不得用表格承载图表");

  assert.doesNotMatch(analysis, /mn-lane|buildLane|laneInsights/, "学习分析又加回逐题泳道");

  // 概览统计口径在 domain 里算，模板只负责画。
  const domainAnalysis = readFileSync(join(sourceRoot, "domain/analysis.ts"), "utf8");
  for (const fn of ["export function rangeStats", "export function dailySeries", "export function previousSeries"]) {
    assert.match(domainAnalysis, new RegExp(fn), `domain/analysis.ts 缺少 ${fn}`);
  }

  // 折线图的画布容器与 Chart.js 配置必须落地。
  assert.match(allCss, /\.mn-chart-stage \{[^}]*aspect-ratio: 720 \/ 210/, "折线图画布按原型 720:210 自适应高度");
  assert.match(allCss, /\.mn-analysis-canvas \{[^}]*width: 100%/, "折线图画布应撑满容器");
  assert.match(allCss, /\.mn-overview-card > \.mn-card-head \{[^}]*border-bottom: 0/, "概览卡标头下划线由页签组各自承担");
  const chart = readFileSync(join(sourceRoot, "ui/analysis-chart.ts"), "utf8");
  assert.doesNotMatch(chart, /type: "bar"|mountTagBar/, "知识点条形图已移除，只保留作答趋势折线图");
  assert.match(chart, /type: "line"/, "作答统计应使用 Chart.js 折线图");
  assert.match(chart, /tension: 0,/, "折线图改为原型直线折线");
  assert.doesNotMatch(chart, /borderDash|cubicInterpolationMode|mn-area-mean|日均|label: "均值"/, "折线图不再保留平滑曲线、均值虚线或日均图例");
  assert.match(chart, /borderColor: colors\.text,[\s\S]*?backgroundColor: colors\.area,[\s\S]*?fill: true/, "折线走主文字色并铺 5% 同色平涂面积");
  assert.match(chart, /label: rate \? "每日正确率" : wrong \? "每日答错" : "每日作答"/, "三条指标仍共用同一折线系列");
  assert.match(chart, /id: "mnDayGuide"[\s\S]*?beforeDatasetsDraw[\s\S]*?lineTo\(x, bottom\)/, "选中日在图上画强调色竖线");
  assert.match(chart, /pointRadius[\s\S]*?isSelected\(context\.dataIndex\) \? 5\.5 : 3/, "选中日期圆点放大");
  assert.match(chart, /pointBackgroundColor: pointFill,[\s\S]*?pointBorderColor: pointStroke/, "普通点白底强调色描边，选中点强调色填充");
  assert.match(chart, /color: \(context\) => isSelected\(context\.index\) \? colors\.text : colors\.muted[\s\S]*?weight: isSelected\(context\.index\) \? 600 : 400/, "选中日日期加粗变深");
  assert.match(chart, /display: false,\s*stepSize: scaleMax \/ 2/, "Y 轴隐藏数字并保留三条横向网格");
  assert.match(chart, /backgroundColor: colors\.inverseBg,[\s\S]*?titleColor: colors\.inverseFg/, "浮层改为反色小卡");
  assert.match(chart, /"今天"/, "日期轴今天显示为今天");
  assert.match(analysis, /作答次数[\s\S]*答错次数[\s\S]*正确率[\s\S]*data-trend="\$\{item\.key\}"/, "作答统计需要三个可选指标");
  assert.doesNotMatch(analysis, /mn-pulse|mn-day-detail|mn-curve|forgettingCurve|mn-policy-fields|mn-round-list/, "学习分析不应回到热力图、当天明细、理论曲线、策略编辑或轮次日志");
  assert.doesNotMatch(analysis, /统计至/, "量值实时现算且跨天自动重算，分析页不应再显示统计截止日期文案");
});

test("数据实时刷新：监听数据目录文件变化并处理跨天", () => {
  assert.match(view, /this\.app\.vault\.on\("modify"/, "缺少数据目录文件变动监听");
  assert.match(view, /this\.app\.vault\.on\("rename"/, "缺少数据目录文件重命名监听");
  assert.match(view, /pollDataChanges/, "缺少点目录文件的 stat 轮询兜底");
  assert.match(view, /scheduleDayRollover/, "缺少跨天自动重算");
  assert.match(view, /lastRenderedDay !== todayString\(\)/, "后台扫描未检测跨天");
});

test("数字与入口文案自解释：不许出现裸分数，同一动作只用一个词", () => {
  // 曾经在错题队列里写 `2/2`、标题右侧写 `3 / 6`，用户看不懂分子分母，问「这是啥」。
  assert.doesNotMatch(view + modals, /还需答对/, "无用文案「还需答对 N 次」不得回潮");
  assert.doesNotMatch(view, /remaining_appearances}\$\{[^}]*\}/, "队列行内不得再出现裸分数或剩余次数");
  assert.doesNotMatch(view, /筛出 \$\{rows\.length\} 题/, "待复习列表标头不再重复展示筛选计数");
  // 状态页签本身就是筛选控件，点页签切换筛选，不再在下拉选项里重复计数。
  assert.match(view, /data-bank-tab="\$\{tab\.key\}"/, "待复习页签应是可点筛选控件");
  assert.match(view, /key: "leech", label: "多次答错"/, "多次答错页签应是可点筛选控件");
  assert.doesNotMatch(view, /待作答|待重现|顽固错题/, "旧状态称呼不得回潮");
  assert.doesNotMatch(view, /累计答错 \$\{card\.schedule\.lapses\} 次/, "题目状态行又堆解释性次数");

  // 作答记录、查看原卷、原卷、错题本笔记统一为图标按钮，靠 aria-label/title 提供一致名称。
  const historyButtons = (view + answerCard).match(/iconButton\(\{ icon: "history", label: (?:t\()?"作答记录"\)?/g) || [];
  assert.match(answerCard, /data-session-history[\s\S]*?data-history=/, "复习与题库都需要作答记录入口");
  assert.ok(historyButtons.length >= 2, "作答记录图标入口少于 2 处，模板可能被改坏");
  assert.doesNotMatch(view + answerCard, />作答记录<|>查看原卷<|>错题本笔记<|>原卷</, "文档与记录按钮仍残留文字，应只保留图标");
  assert.doesNotMatch(view, /<select\b/, "原生 select 必须替换为统一封装的 mn-dropdown");
  assert.match(view, /private dropdownHtml\(/, "缺少统一封装的自定义下拉列表");
  assert.match(view, /className: "mn-vault-paper-dropdown"/, "卷子选择器应使用自定义下拉列表");
  assert.match(view, /filterPopover\(\{/, "筛选应使用统一筛选弹层组件");
  assert.doesNotMatch(view, /mn-tag-dropdown/, "标签筛选已收进筛选弹层，不再保留常驻下拉");
});

test("今日复习合并错题队列，只保留主入口和文件契约", () => {
  const homeStart = view.indexOf("private renderHome");
  const homeEnd = view.indexOf("private setImportStep");
  assert.ok(homeStart > 0 && homeEnd > homeStart, "找不到今日复习模板");
  const home = view.slice(homeStart, homeEnd);
  assert.doesNotMatch(home, /mn-home-hero|mn-home-kicker|今天先完成待复习题/, "首页大卡片应删除，只保留开始复习按钮");
  assert.match(home, /mn-text-seg/, "首页缺少下划线状态页签");
  assert.match(home, /filterPopover\(\{[\s\S]*?id: "mn-home-filter"/, "首页缺少筛选弹层");
  assert.match(view, /class="mn-header-actions"[\s\S]*?mn-nav-import[\s\S]*?data-home-primary/, "开始复习按钮应位于顶栏导入卷子右侧");
  assert.doesNotMatch(home, /mn-home-title|今日复习<\/h2>/, "今日复习页不再重复渲染页名标题，页名由主导航承担");
  assert.doesNotMatch(css.get("components.css"), /\.mn-home-title\b/, "重复页名标题的样式应整链清理");
  const bankCard = home.slice(home.indexOf('id: "home-bank"'), home.indexOf('id: "home-bank"') + 320);
  assert.doesNotMatch(bankCard, /actions:/, "待复习列表标头不再放筛选与开始复习");
  assert.equal((home.match(/variant: "primary"/g) || []).length, 1, "今日复习每屏只允许一个实心主按钮");
  assert.doesNotMatch(home, /mn-home-stats|mn-home-grid|mn-home-papers|mn-home-next|最近卷子|data-home-paper|data-home-next|mn-home-queue/, "首页仍堆叠旧队列块或重复统计");
  assert.match(allCss, /\.mn-task-row \{[^}]*flex-wrap: wrap[^}]*padding: 5px 8px/, "待办任务行应统一走紧凑行距");
  assert.match(view, /taskRow\(\{\s*className: "mn-bank-row"/, "待复习列表应复用共享 taskRow 组件");
  assert.match(allCss, /\.mn-root \.mn-task-index,[\s\S]*?\.mn-modal \.mn-task-index \{[^}]*min-width: 20px[^}]*white-space: nowrap/, "待办任务行左侧应只显示题号数字");
  assert.match(allCss, /\.mn-task-src \{[^}]*order: 3[^}]*margin-left: 24px/, "待办任务行来源需要缩进到正文下方");
  assert.doesNotMatch(allCss + home + analysisCards, /mn-task-due|mn-analysis-tag-chip/, "题干行不应夹带到期状态或知识点标签");
  assert.match(allCss, /\.mn-root button\.mn-button\.mn-nav-import \{[^}]*height: var\(--mn-control-height-sm\)/, "主导航导入主按钮需要与工具图标同高");
  assert.match(allCss, /\.mn-root button\.mn-button\.mn-nav-import\.is-active \{[^}]*background: var\(--mn-surface-alt\)/, "导入页激活时导入按钮应降为次级态");
  assert.match(view, /mn-nav-import"\)\) \{[\s\S]*?mn-primary[\s\S]*?mn-subtle/, "导入页激活时需要切换导入按钮的主次态");

  const importStart = view.indexOf("private renderImport");
  const importEnd = view.indexOf("private renderLibrary");
  const importView = view.slice(importStart, importEnd);
  assert.doesNotMatch(importView, /mn-import-contract|文件路径与模板|data-import-path=/, "导入页不应再显示文件路径与模板区块");
  assert.match(importView, /mn-import-current/, "导入页缺少读取选中的文件入口");
  assert.match(importView, /mn-import-editor-bar/, "导入页缺少文本框头部工具栏");
  assert.match(importView, /data-import-format="text"[\s\S]*?data-import-format="json"/, "导入页缺少纯文本 / JSON 格式切换");
  assert.match(importView, /actionButton\(\{ label: (?:t\()?"填入示例"\)?[^}]*id="mn-sample-fill"/, "导入页缺少按格式填入示例按钮");
  assert.match(importView, /actionButton\(\{ label: (?:t\()?"清空内容"\)?[^}]*id="mn-import-clear"/, "导入页清空按钮需要带文字");
  assert.doesNotMatch(importView, /mn-sample-pipe|mn-sample-json|文本示例|JSON 示例/, "示例按钮应合并为按格式填入示例");
  assert.match(importView, /collapsibleCard\(\{\s*id: "import-card",\s*title: (?:t\()?"导入卷子"\)?,[\s\S]*?body: `<div class="mn-import-stepper"[\s\S]*?\$\{importControls\}[\s\S]*?mn-import-step-content/, "导入步骤条应位于统一卡片标头之下最顶部");
  assert.match(importView, /const importControls = this\.importStep === 1 \? `[\s\S]*?mn-card-toolbar[\s\S]*?mn-import-markdown-source[\s\S]*?` : ""/, "第 2 步起需要隐藏导入控件");
  assert.doesNotMatch(importView, /mn-import-md-path|mn-import-path|读取路径|填写 Vault 内的 Markdown 路径/, "导入页不应再显示 Markdown 路径输入");
  assert.equal(existsSync(join(sourceRoot, "ui/cover.ts")), false, "复习封面模块应已删除");
  assert.doesNotMatch(view, /mn-review-cover|mn-cover-|data-cover-|review-cover/, "复习会话不应再渲染封面、切换或上传入口");
  assert.doesNotMatch(allCss, /mn-review-cover|mn-cover-|--mn-cover-/, "封面样式与令牌应整链清理");
  assert.match(readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8"), /reconcileMissingPapers/, "确认删除后应同步清理题库索引");
  assert.match(view, /isTrackedPaperFile|allowTrackedPaper/, "原卷文件删除或移走时应触发重新核对");
  assert.match(view, /needsPaper && this\.state\.papers\.length \? this\.dropdownHtml/, "数据文件页没有卷子时不应渲染空白卷子下拉框");
  assert.match(view.slice(view.indexOf("private async renderVaultContent")), /this\.hydrateIcons\(\);/, "数据文件页异步渲染后需要补水合图标");
  assert.match(readFileSync(join(sourceRoot, "domain/parser.ts"), "utf8"), /format: "MARKDOWN"/, "解析器缺少 Markdown 输入格式");
  assert.match(readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8"), /const rawSourcePath = sourcePath\.trim\(\);\s*const normalizedSourcePath = rawSourcePath \? normalizePath\(rawSourcePath\) : ""/, "空导入来源不应被 normalizePath 成根路径");
});


test("题目详情复用共享弹窗并补齐选项与标签信息", () => {
  const modalTs = readFileSync(join(sourceRoot, "ui/modals.ts"), "utf8");
  const modalCss = css.get("modals.css");
  assert.match(modalTs, /function renderOptions\(question: Question\)/, "题目详情缺少选项渲染");
  assert.match(modalTs, /mn-detail-options/, "单选题未展示选项内容");
  assert.match(modalTs, /renderDetailTags\(question\.tags\)/, "题目详情标签未拆为独立文字入口");
  assert.match(modalTs, /<h2 class="mn-app-modal-title">详情<\/h2>/, "题目详情标头只保留「详情」");
  assert.doesNotMatch(modalTs, /mn-detail-kicker|mn-detail-heading/, "详情标头不应重复标题、题号和状态");
  assert.match(modalTs, /data-detail-topic=/, "详情知识点缺少学习卡入口");
  assert.doesNotMatch(modalCss, /\.mn-detail-tag-cause/, "错因标签不得再带独立底色");
  assert.match(modalCss, /\.mn-modal button\.mn-detail-tag \{[^}]*background: transparent/, "详情知识点应为纯文字可点入口");
  assert.doesNotMatch(modalTs, /<details class="mn-detail-answer"/, "答案与解析不再用嵌套 details 卡片");
  assert.doesNotMatch(modalCss, /\.mn-detail-paper \{[^}]*[^-]height:/, "关联卷子行必须自适应高度，禁止固定死高度");
  assert.match(modalTs, /data-detail-original=/, "关联卷子缺少打开原卷文件的入口");
});

test("字体与间距遵循统一尺度", () => {
  for (const [file, body] of css) {
    assert.doesNotMatch(body, /font-size\s*:\s+(?!var\()/, `${file} 出现未走令牌的字号`);
  }
  const weights = new Set([...allCss.matchAll(/font-weight:\s*(\d+)/g)].map((match) => match[1]));
  for (const weight of weights) {
    assert.ok(["400", "500", "600"].includes(weight), `字体字重出现规范外的 ${weight}`);
  }
  for (const [, selector, declarations] of allCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const props = declarations.match(/(?:^|;)\s*(?:padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?|gap|row-gap|column-gap)\s*:\s*([^;]+)/g) || [];
    for (const decl of props) {
      for (const token of decl.match(/\d+px/g) || []) {
        const px = Number(token.replace("px", ""));
        if (px % 2 === 1) {
          assert.ok(px === 1 || (px === 5 && selector.includes("mn-task-row")), `间距偏离 2px 节奏：${selector.trim()} -> ${decl.trim()}`);
        }
      }
    }
  }
});

test("全局模块卡片统一为标准标头加可点击收起", () => {
  for (const id of ["home-bank", "import-card", "import-papers", "analysis-overview", "analysis-tags", "analysis-priority", "vault-card"]) {
    assert.match(view + analysisCards, new RegExp(`collapsibleCard\\(\\{[\\s\\S]*?id: "${id}"`), `页面卡片 ${id} 未走统一可折叠卡片`);
  }
  assert.match(view, /bindCollapsibleCards\(this\.bodyEl/, "主视图缺少统一卡片折叠事件绑定");
  const modalTs = readFileSync(join(sourceRoot, "ui/modals.ts"), "utf8");
  assert.match(modalTs, /class AppModal extends Modal/, "弹窗缺少共享 AppModal 外壳");
  assert.match(modalTs, /class QuestionDetailModal extends AppModal/, "题目详情未复用共享弹窗壳");
  assert.match(modalTs, /mn-app-modal-head[\s\S]*?mn-app-modal-body[\s\S]*?mn-app-modal-foot/, "AppModal 缺少固定顶栏 / 滚动正文 / 可选底栏三段插槽");
  assert.doesNotMatch(modalTs, /collapsibleCard\(|bindCollapsibleCards\(/, "弹窗内不应再嵌套可折叠卡片");
  assert.match(css.get("components.css"), /\.mn-card-head \{[^}]*cursor: pointer/, "卡片标头需要可点击指针");
  assert.match(css.get("components.css"), /\.mn-card-head-title \{[^}]*font-size: var\(--mn-font-card-title\)[^}]*font-weight: 600/, "卡片标头字号字重应保持统一");
  assert.match(css.get("tokens.css"), /--mn-font-card-title:\s*14px/, "卡片标头应使用 14px 令牌");
  assert.match(css.get("components.css"), /\.mn-card-head \{[^}]*display: flex[^}]*align-items: center[^}]*gap: 8px[^}]*min-height: 46px[^}]*padding: 0 14px/, "卡片标头需保持统一行高与布局");
  assert.doesNotMatch(css.get("components.css"), /\.mn-card-head-icon/, "模块卡片标头不再渲染前置小图标");
  assert.match(css.get("components.css"), /\.mn-card-head-lead \{[^}]*display: flex[^}]*align-items: center/, "卡片标头支持左侧自定义页签区");
  assert.doesNotMatch(readFileSync(join(sourceRoot, "ui/components.ts"), "utf8"), /mn-card-head-icon/, "模块卡片标头不得回流前置小图标");
  assert.match(css.get("components.css"), /\.mn-card-head-actions \{[^}]*gap: 2px/, "标头操作区需使用 2px 间距");
  assert.match(css.get("components.css"), /\.mn-card-body \{[^}]*--mn-body-pad-y: 12px[^}]*padding: var\(--mn-body-pad-y\) 14px[^}]*overflow: hidden/, "卡片正文需使用 12px/14px 内边距");
  const cardHelperTs = readFileSync(join(sourceRoot, "ui/components.ts"), "utf8");
  assert.match(cardHelperTs, /role="heading" aria-level="2"[\s\S]*?mn-card-head-title/, "卡片标头需具备 heading 语义与标题");
  assert.doesNotMatch(cardHelperTs, /data-icon="\$\{escapeHtml\(icon\)\}"/, "卡片标头不再输出前置图标");
  assert.doesNotMatch(cardHelperTs, /data-card-toggle|mn-card-collapse/, "卡片标头不再渲染独立的折叠箭头按钮，点击标头即可收起");
  const cardHelper = readFileSync(join(sourceRoot, "ui/components.ts"), "utf8");
  assert.match(cardHelper, /CARD_EASE = "cubic-bezier\(0\.42, 0, 0\.58, 1\)"/, "卡片折叠缓动需使用统一曲线");
  assert.match(cardHelper, /body\.animate\([\s\S]*?fill: "forwards"/, "卡片收起/展开需使用 WAAPI 高度透明度动画");
  assert.doesNotMatch(css.get("components.css"), /\.mn-card-collapse/, "折叠箭头按钮的样式应一并删除");
});

test("复习作答回路：键盘作答、提交后保留选项与反馈补齐关键信息", () => {
  const main = readFileSync(join(sourceRoot, "main.ts"), "utf8");
  const sessionStart = view.indexOf("private renderReviewSession(): void {");
  const sessionEnd = view.indexOf("private submitReviewAnswer(");
  assert.ok(sessionStart > 0 && sessionEnd > sessionStart, "找不到 renderReviewSession");
  const session = view.slice(sessionStart, sessionEnd);

  // 作答键盘走视图作用域，不额外注册 document 级按键监听。
  assert.match(view, /import \{[^}]*\bScope\b[^}]*\} from "obsidian"/, "view 需要引入 Obsidian Scope");
  assert.match(view, /this\.scope = new Scope\(this\.app\.scope\)/, "复习快捷键需要绑定视图作用域");
  assert.match(view, /this\.scope\?\.register\(null, null/, "需要注册作用域按键处理");
  assert.match(view, /handleReviewShortcut/, "缺少复习会话按键处理器");
  assert.match(view, /document\.querySelector\("\.modal-container"\)/, "有弹窗打开时不得拦截复习按键");
  assert.match(view, /this\.bodyEl\?\.querySelector\("\.mn-dropdown\.is-open"\)/, "下拉打开时不得拦截复习按键");
  // 提交后保留选项并标注对错，不再整块移除答题区。
  assert.match(session, /renderAnswerCard\(/, "复习会话必须真实调用共享 renderAnswerCard");
  assert.match(session, /bindAnswerCard\(/, "复习会话必须真实调用共享 bindAnswerCard");
  assert.doesNotMatch(answerCard, /submitted \? "" : `<div class="mn-answer-field">/, "提交后不应移除答题区");
  assert.match(answerCard, /<div class="mn-answer-field">\$\{answerField\(fields\)\}<\/div>/, "答题区应始终渲染");
  assert.match(answerCard, /is-correct/, "提交后正确答案需要正确态样式");
  assert.match(answerCard, /is-wrong/, "提交后错选项需要错误态样式");
  assert.match(answerCard, /is-dimmed/, "提交后其余选项需要淡化样式");
  assert.match(answerCard, /mn-option-mark/, "选项右侧需要对错文字标记");
  assert.doesNotMatch(answerCard + session, /last_student_answer/, "作答前不应把上次作答当标签展示");
  assert.match(answerCard, /data-session-answer/, "共享作答卡需保留会话作答标记");
  assert.match(answerCard, /data-lib-answer/, "共享作答卡需保留题库作答标记");
  assert.match(answerCard, /data-lib-answer-row/, "共享作答卡需保留题库作答行标记");
  assert.match(answerCard, /export function bindAnswerCard/, "共享作答卡需导出键盘绑定");
  assert.match(answerCard, /export function selectAnswerChoice[\s\S]*?is-selected/, "共享选项选择需更新 is-selected");

  // 反馈区：结论、完整选项文本、上次作答、下次复习。
  assert.match(answerCard, /mn-feedback-verdict/, "反馈缺少答对/答错结论");
  const editorButton = css.get("knowledge.css").match(/\.mn-annotation button\.mn-button\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(editorButton, /color:\s*var\(--mn-accent\)/, "透明背景上的编辑按钮应沿用共享文字色，深色下强调色对比度不足");
  assert.match(answerCard, /mn-feedback-schedule/, "反馈缺少下次复习排程");
  assert.match(view, /下次复习：/, "反馈需要给出下次复习时间");
  assert.match(view, /已掌握，不再安排复习/, "答对已掌握的题不应显示下次复习日期");
  assert.match(answerCard, /上次作答 /, "上次作答应只在反馈区补充");
  assert.match(answerCard, /function answerText\(question: Question, answer: string[\s\S]*?choiceKey\([\s\S]*?choiceOptions\(/, "反馈需要把答案字母补成完整选项文本");

  // 会话头：题号、题型与来源卷；操作区：键盘提示与快捷键角标。
  assert.match(answerCard, /第 \$\{question\.question_no\} 题/, "会话卡片缺少题号");
  assert.match(answerCard, /mn-session-source/, "会话卡片缺少来源卷名");
  assert.match(session, /mn-session-hint/, "操作区缺少键盘提示");
  // 快捷键提示只放在操作区左侧，按钮内部不再塞角标，保证主次按钮版式一致。
  assert.doesNotMatch(components, /shortcut\?: string|mn-kbd/, "actionButton 不应在按钮内部渲染快捷键角标");
  assert.doesNotMatch(session, /shortcut: "⏎"/, "主按钮不应带快捷键角标");
  assert.match(css.get("components.css"), /\.mn-kbd \{[^}]*padding: 0 6px/, "快捷键提示缺少样式");
  assert.doesNotMatch(css.get("components.css"), /\.mn-kbd[^{]*button|button[^{]*\.mn-kbd/, "快捷键样式不应覆盖按钮内部");
  assert.match(css.get("notebook.css"), /\.mn-option\.is-correct \{/, "缺少选项正确态样式");
  assert.match(css.get("notebook.css"), /\.mn-option\.is-wrong \{/, "缺少选项错误态样式");
  assert.match(css.get("notebook.css"), /\.mn-option\.is-dimmed \{/, "缺少选项淡化样式");
  assert.match(css.get("notebook.css"), /\.mn-feedback-schedule \{[^}]*border-top: var\(--mn-line\)/, "下次复习行需要用分隔线收尾");

  // 提交前先记住旧作答，再由判分覆盖。
  const submitStart = view.indexOf("private submitReviewAnswer(");
  const submitEnd = view.indexOf("private advanceReviewSession(");
  const submit = view.slice(submitStart, submitEnd);
  const capture = submit.indexOf("const previousAnswer");
  assert.ok(capture > 0 && capture < submit.indexOf("this.store.judge("), "需要在判分前捕获上次作答");
  assert.match(submit, /session\.previousAnswer = previousAnswer/, "提交后需要把上次作答写入会话状态");

  // 命令面板入口。
  assert.match(main, /id: "start-review"/, "缺少命令面板「开始今日复习」入口");
  assert.match(main, /view\.startReviewSession\(\)/, "命令应调用 startReviewSession");
  assert.match(view, /^  startReviewSession\(items\?: ReviewSessionItem\[\]\): void \{/m, "startReviewSession 需要对命令入口与子集入口开放");
});


test("首页入口一致与直达练习：默认待复习、搜索、设置收口与分组开练", () => {
  const main = readFileSync(join(sourceRoot, "main.ts"), "utf8");
  const settingsTab = readFileSync(join(sourceRoot, "settings-tab.ts"), "utf8");
  const modalTs = readFileSync(join(sourceRoot, "ui/modals.ts"), "utf8");
  const homeStart = view.indexOf("private renderHome");
  const home = view.slice(homeStart, view.indexOf("private setImportStep"));
  assert.match(view, /private bankStatus: QueueFilter = "review"/, "首页默认筛选必须是待复习队列");
  assert.match(home, /queueCounts\(this\.state, index\)/, "首页状态卡必须走统一队列计数");
  assert.match(home, /filterQueueRows\(this\.state, this\.bankStatus, "all", this\.bankQuery, index\)/, "首页列表必须走统一队列筛选");
  assert.match(home, /belongsTo\(tag, this\.bankTag\)/, "首页知识点筛选需按层级匹配");
  assert.match(home, /itemsForRows\(this\.state, rows, index\)/, "首页开始复习必须使用当前可见列表");
  assert.match(view, /开始复习（(?:\$\{startCount\}|\{count\}) 题）/, "开始复习主按钮必须标明当前题数");
  assert.match(home, /filterPopover\(\{/, "首页题干搜索应收在筛选弹层里");
  assert.match(home, /data-home-search-clear/, "筛选无结果缺少清空入口");
  assert.match(home, /待复习[\s\S]*巩固中[\s\S]*多次答错[\s\S]*已掌握[\s\S]*已归档/, "首页状态页签文案未统一为短名词");
  assert.match(home, /data-card-archive/, "今日复习缺少复习卡归档入口");
  assert.match(home, /data-card-restore/, "已归档列表缺少恢复入口");
  assert.match(view, /private async setCardArchived\(qid: string, archived: boolean\)/, "归档与恢复必须走同一入口");
  assert.match(view, /await this\.store\.setCardArchived\(qid, archived, revision\)/, "归档恢复需要携带页面版本");
  assert.match(modalTs, /onToggleArchive\?:/, "题目详情缺少归档恢复回调");
  assert.match(modalTs, /data-detail-archive[\s\S]*data-detail-restore/, "题目详情缺少归档与恢复动作");
  assert.match(library, /toggleArchive: \(qid: string, archived: boolean\) => void/, "题库列表缺少归档恢复契约");
  assert.match(library, /data-card-archive[\s\S]*data-card-restore/, "题库列表缺少归档与恢复入口");
  assert.doesNotMatch(view, /data-tab="vault"/, "数据文件不得继续占用顶栏");
  assert.match(settingsTab, /打开数据文件/, "插件设置页缺少数据文件入口");
  assert.match(main, /async openDataFiles\(\): Promise<void>/, "插件缺少打开数据文件的方法");

  assert.match(view, /private openQuestionDetail\(/, "题目详情缺少统一打开入口");
  assert.match(view, /onStartPractice:/, "题目详情未接入练这题");
  assert.match(modalTs, /data-detail-practice/, "详情弹窗缺少练这题按钮");
  assert.match(modalTs, /该题未关联卷子/, "无关联卷子时缺少禁用提示");
  assert.match(view, /开始新练习？[\s\S]*将结束当前复习，保留已提交的作答/, "已有会话时切换练习范围缺少确认");
  assert.match(analysisCards, /actions\.practice\(tagQueueItems\(state, analysisTagPractice\)/, "薄弱知识点未按标签子集开练");
  assert.match(analysisCards, /actions\.practice\(priorityQueueItems\(state, this\.bucket, today\)/, "优先处理分组未按子集开练");
});

test("题库与复盘库搜索共用同一全字段口径", () => {
  assert.match(domainQuestionSearch, /export function matchesQuestionSearch/, "缺少共享搜索判定");
  assert.match(domainQuestionSearch, /question\.stem[\s\S]*question\.options[\s\S]*question\.answer[\s\S]*question\.explain/, "共享搜索必须覆盖题目本体字段");
  assert.match(domainQuestionSearch, /topics\(question\.tags\)/, "共享搜索必须覆盖知识点");
  assert.match(domainQuestionSearch, /knowledge\.causes/, "共享搜索必须覆盖错因");
  assert.match(domainReviewQueue, /matchesQuestionSearch\(state, question, needle/, "复盘库必须走共享搜索");
  assert.match(library, /matchesQuestionSearch\(state, question, this\.query/, "题库必须走共享搜索");
  assert.doesNotMatch(domainReviewQueue, /question\.answer[\s\S]*question\.explain[\s\S]*topics\(question\.tags\)[\s\S]*causesFor/, "复盘库不得保留独立搜索字段数组");
  assert.doesNotMatch(library, /question\.answer[\s\S]*question\.explain[\s\S]*topics\(question\.tags\)[\s\S]*questionPapers\.get\(question\.qid\)\][\s\S]*some\(text/, "题库不得保留独立搜索字段数组");
});

test("删除恢复登记有显式入口、危险确认和只按条合并契约", () => {
  const main = readFileSync(join(sourceRoot, "main.ts"), "utf8");
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  const transaction = readFileSync(join(sourceRoot, "adapters/transaction.ts"), "utf8");
  const domainDeletion = readFileSync(join(sourceRoot, "domain/deletion-recovery.ts"), "utf8");
  assert.match(domainDeletion, /export function createDeletedPaperRecord/, "缺少删除快照函数");
  assert.match(domainDeletion, /export function planDeletedPaperRestore/, "缺少恢复预检");
  assert.match(domainDeletion, /不能覆盖|不覆盖|占用/, "冲突必须明示");
  assert.match(transaction, /"deletion_registry"/, "删除登记必须纳入事务恢复");
  assert.match(transaction, /删除恢复登记/, "保存回执必须写明删除登记范围");
  assert.match(store, /async removeDeletedPaper\(path: string, paperId: string, sourceVersion = ""\)/, "删除登记缺少来源版本");
  assert.match(store, /async restoreDeletedPaper\(record: DeletedPaperRecord, expectedFolder = this\.dataFolder, choice\?: RestoreChoice\)/, "缺少显式恢复入口");
  assert.match(domainDeletion, /plan\.messages\.length \|\| \(!plan\.valid && !choice\)\) throw/, "恢复前必须阻断无效预检，有差异须带选择");
  assert.match(domainDeletion, /choice\.version !== plan\.version\) throw/, "写盘前必须核对预览版本");
  assert.match(store, /records\.flatMap\(item => item === current \? restored\.leftover \?\? \[\] : item\)/, "恢复后应按条处理登记，未采用版本保留");
  const review = readFileSync(join(sourceRoot, "ui/restore-review.ts"), "utf8");
  assert.match(review, /<input type="checkbox" data-use-deleted-progress>/, "覆盖复习进度必须默认不选");
  assert.match(review, /保留当前版本并恢复/, "差异弹窗必须写明保留当前版本");
  assert.match(view, /\["deleted", "删除恢复"\]/, "数据文件页缺少恢复入口");
  assert.match(view, /this\.store\.listDeletedPapers\(\)/, "恢复列表必须读取登记真身");
  assert.match(view, /data-deleted-restore/, "缺少恢复按钮");
  assert.match(view, /恢复「(?:\$\{record\.paper\.title\}|\{title\})」？/, "恢复必须危险确认");
  assert.match(view, /不覆盖任何冲突内容/, "确认文案必须写明冲突保护");
  assert.match(view, /deletion_registry\.json/, "数据指纹应跟踪恢复登记");
  assert.match(main, /removeDeletedPaper\(path, paper\.id, this\.manifest\.version\)/, "删除登记必须记录插件版本");
  assert.match(css.get("review.css"), /\.mn-deletion-item \{/, "恢复列表缺少样式");
});

test("导入撤销有显式入口、危险确认和审计保护", () => {
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  const transaction = readFileSync(join(sourceRoot, "adapters/transaction.ts"), "utf8");
  const importUndo = readFileSync(join(sourceRoot, "domain/import-undo.ts"), "utf8");
  const main = readFileSync(join(sourceRoot, "main.ts"), "utf8");
  assert.match(importUndo, /export function createImportUndoRecord/, "缺少导入撤销快照");
  assert.match(importUndo, /export function planImportUndo/, "缺少撤销预检");
  assert.match(importUndo, /attempts_kept/, "必须明示保留作答范围");
  assert.match(transaction, /"import_registry"/, "导入登记必须纳入事务恢复");
  assert.match(transaction, /导入撤销登记/, "保存回执必须写明导入登记范围");
  assert.match(transaction, /generated_at\?: string/, "导入登记必须携带同一生成时间");
  assert.match(store, /generatePaperMarkdown\(this\.state, paper, template, pending\.generatedAt\)/, "原卷落盘必须复用导入生成时间");
  assert.match(store, /generateNotebookMarkdown\(\s*this\.state,\s*paper,\s*template,\s*updatedAt,?\s*\)/, "随卷错题本落盘必须复用导入生成时间");
  assert.match(store, /generated_at: timestamp/, "撤销登记和文件渲染必须共用生成时间");
  assert.match(store, /async listImportUndos\(\)/, "缺少撤销列表");
  assert.match(store, /async undoImport\(record: ImportUndoRecord\)/, "缺少显式撤销入口");
  assert.match(store, /planImportUndo\(this\.state, current, files, deletions\.records, registry\.undone, registry\.records\)/, "撤销前必须核对真身与文件");
  assert.match(store, /records\.filter\(item => item\.import_id !== current\.import_id\)/, "撤销后应按条移除登记");
  assert.match(store, /isUndoingImportPath\(path: string\): boolean/, "撤销删文件必须登记临时路径");
  assert.match(main, /if \(this\.store\.isUndoingImportPath\(path\)\) return;/, "撤销删除不得误触发原卷清理确认");
  assert.match(importUndo, /原卷已被修改，已阻止撤销/, "原卷冲突必须给出完整文案");
  assert.match(importUndo, /随卷错题本已被修改，已阻止撤销/, "错题本冲突必须给出完整文案");
  assert.match(importUndo, /messages\.filter\(Boolean\)\.join\((?:"；"|t\("；"\))\)/, "冲突错误不能包含空段");
  assert.match(view, /\["imported", "导入撤销"\]/, "数据文件页缺少导入撤销入口");
  assert.match(view, /最近导入撤销/, "导入页缺少最近撤销说明");
  assert.match(view, /导入于 (?:\$\{escapeHtml\(formatTime\(record\.created_at\)\)\}|\{time\})/, "导入页撤销卡必须显示导入时间");
  assert.match(view, /data-import-undo/, "缺少导入撤销按钮");
  assert.match(view, /撤销「(?:\$\{record\.paper\.title\}|\{title\})」导入？/, "撤销必须危险确认");
  assert.match(view, /保留 (?:\$\{plan\.attempts_kept\}|\{attempts\}) 条作答/, "确认文案必须写明作答历史保留");
  assert.match(view, /作答历史只增不覆写/, "撤销不得伪装成历史删除");
});

test("复习卡归档可恢复，队列与持久化保持同一状态口径", () => {
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  const scheduler = readFileSync(join(sourceRoot, "domain/scheduler.ts"), "utf8");
  assert.match(scheduler, /export function applyArchived\(card: Card, timestamp = nowIso\(\)\): void/, "缺少可恢复归档状态迁移");
  assert.match(scheduler, /export function restoreArchived\(card: Card, date: string, timestamp = nowIso\(\)\): void/, "缺少按日期现算的恢复状态迁移");
  assert.match(store, /async setCardArchived\(qid: string, archived: boolean, expectedRevision\?: number\): Promise<void> \{[\s\S]*?expectedRevision !== this\.workflowRevision[\s\S]*?await this\.persist\(\{ \.\.\.this\.state, cards \}, \[qid\]\)/, "归档恢复需要并发版本守卫并持久化同步随卷错题本");
});

test("共享题卡保留真实输入，解析预览与提交结果分离，组合键不误交", async () => {
  const bundle = await build({
    entryPoints: [join(sourceRoot, "ui/answer-card.ts")], bundle: true, write: false, format: "esm",
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
  const { renderAnswerCard, bindAnswerCard, answerGroup } = await import("data:text/javascript;base64," + source);
  const question = { qid: "q1", type: "fill_blank", stem: "A ___", answer: "cat", explain: "名词" };
  const options = { question, groupName: answerGroup(), value: "", actionsHtml: "",
    header: { kind: "library", id: "solve-q1", number: "#1", context: "卷一", collapsed: false } };
  assert.doesNotMatch(renderAnswerCard(options), /mn-session-feedback|cat|名词/);
  assert.doesNotMatch(renderAnswerCard({ ...options, reveal: true }), /mn-feedback-verdict/);
  for (const answer of ["[cat]", "[独立勾对]"]) {
    const html = renderAnswerCard({ ...options, reveal: true, result: { answer, correct: false } });
    assert.ok(html.includes('value="' + answer + '"'));
    assert.ok(html.includes("<strong>" + answer + "</strong>"));
    assert.match(html, /答错了/);
  }
  const manual = renderAnswerCard({ ...options, result: { answer: "[独立勾对]", correct: true, manual: true } });
  assert.match(manual, /手动标记答对/);
  assert.doesNotMatch(manual, /\[独立勾对\]/);
  const choice = { ...question, type: "single_choice", options: ["A. cat", "B. dog"], answer: "A" };
  const headers = [options.header, { kind: "review", source: "卷一", annotationHtml: "" }];
  const legacy = { ...options, header: headers[1], result: { answer: "[独立勾错]", correct: false, manual: undefined } };
  assert.match(renderAnswerCard(legacy), /手动标记答错/);
  assert.doesNotMatch(renderAnswerCard(legacy), /\[独立勾错\]/);
  const typed = { ...legacy, result: { ...legacy.result, manual: false } };
  assert.match(renderAnswerCard(typed), /value="\[独立勾错\]"/);
  const names = new Set();
  for (const header of headers) {
    const empty = { ...choice, options: ["A.", "B. dog"], answer: "B" };
    assert.doesNotMatch(renderAnswerCard({ ...options, header, question: empty }), / checked|is-selected/);
    const card = { ...options, question: choice, header, groupName: answerGroup(), value: "B" };
    const before = renderAnswerCard(card);
    assert.doesNotMatch(before, /is-correct|is-wrong|mn-option-mark|mn-session-feedback|名词/);
    const groups = [...before.matchAll(/type="radio" name="([^"]+)"/g)].map(match => match[1]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0], groups[1]);
    names.add(groups[0]);
    const after = renderAnswerCard({ ...card, result: { answer: "B", correct: false } });
    assert.match(after, /mn-option is-wrong[^>]*><input [^>]*value="B" checked disabled/);
    assert.match(after, /mn-option is-correct[^>]*><input [^>]*value="A" disabled/);
    assert.match(after, /你的作答[\s\S]*<strong>B\. dog<\/strong>[\s\S]*正确答案[\s\S]*<strong>A\. cat<\/strong>/);
    assert.match(after, /解析[\s\S]*名词/);
  }
  assert.equal(names.size, 2, "同题在两处挂载时单选分组必须独立");
  const review = { type: "radio", dataset: { sessionAnswer: "q1" } };
  const library = { type: "radio", dataset: { libAnswer: "q1" } };
  const submissions = [];
  bindAnswerCard({ querySelectorAll: () => [review, library] }, () => {}, input => submissions.push(input));
  const enter = { key: "Enter", preventDefault() {} };
  review.onkeydown(enter); // 复习单选的 Enter 由视图 Scope 处理。
  for (const flag of ["ctrlKey", "altKey", "metaKey", "isComposing", "defaultPrevented"]) {
    library.onkeydown({ ...enter, [flag]: true });
  }
  assert.equal(submissions.length, 0);
  library.onkeydown(enter);
  assert.deepEqual(submissions, [library]);
});

test("会话控制与完成闭环：跳过、暂停续播、完成汇总与手动已掌握", () => {
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  const scheduler = readFileSync(join(sourceRoot, "domain/scheduler.ts"), "utf8");
  const sessionStart = view.indexOf("private renderReviewSession(): void {");
  const sessionEnd = view.indexOf("private submitReviewAnswer(");
  const session = view.slice(sessionStart, sessionEnd);
  const homeStart = view.indexOf("private renderHome");
  const home = view.slice(homeStart, view.indexOf("private setImportStep"));

  // S1 跳过本题与 S4 已掌握入口放在作答前操作区，按钮顺序保持主次。
  assert.match(session, /label: (?:t\()?"已掌握"\)?/, "缺少手动已掌握按钮文案");
  assert.match(session, /标记答对[\s\S]*标记答错[\s\S]*跳过本题[\s\S]*\$\{masteredControl\}[\s\S]*提交答案/, "作答前操作区按钮顺序不符合标记答对、标记答错、跳过本题、已掌握、提交答案");
  assert.match(session, /data-session-skip/, "缺少跳过本题按钮标记");
  assert.match(session, /data-session-master/, "缺少手动已掌握按钮标记");
  assert.match(view, /private skipReviewSessionItem\(\): void \{[\s\S]*?session\.outcomes\[item\.qid\] = "skipped"[\s\S]*?moveToNextReviewItem\(\)/, "跳过本题需要记 skipped 并推进");
  const skipStart = view.indexOf("private skipReviewSessionItem(): void {");
  const skipEnd = view.indexOf("private confirmManualMastery(): void {");
  const skip = view.slice(skipStart, skipEnd);
  assert.doesNotMatch(skip, /this\.store\.judge/, "跳过本题不得判分");
  assert.doesNotMatch(skip, /completeRound/, "跳过本题不得落轮次记录");

  // S2 暂停与续播：会话顶栏暂停、切页签自动暂停、首页续播卡片与降级主按钮。
  assert.match(session, /data-session-pause/, "会话顶栏缺少暂停按钮");
  assert.match(session, /data-session-finish/, "会话顶栏缺少结束复习入口");
  assert.match(session, /mn-session-progress[\s\S]*?aria-valuenow="\$\{current\}"/, "会话顶栏缺少进度条");
  assert.match(view, /private persistActiveSession\(\): boolean/, "缺少会话快照持久化");
  assert.match(view, /REVIEW_SESSION_STORAGE_KEY \+ ":" \+ store\.dataFolder/, "快照按数据目录隔离");
  assert.match(view, /preferences\.write\(this\.sessionKey, toReviewSessionSnapshot\(/, "会话快照需要写入当前库的存储键");
  assert.match(view, /private loadPausedSession\(\): void/, "缺少暂停快照恢复");
  assert.match(view, /private resumeReviewSession\(\): void/, "缺少续播入口");
  const requestTabStart = view.indexOf("private requestTab(tab: MainTab): void {");
  const requestTabEnd = view.indexOf("private replaceImportDraft(");
  const requestTab = view.slice(requestTabStart, requestTabEnd);
  assert.match(requestTab, /if \(this\.reviewSession\) \{\s*this\.pauseReviewSession\(tab, false\);\s*return;\s*\}/, "切换页签需要自动暂停而不是结束会话");
  assert.doesNotMatch(requestTab, /结束当前复习？/, "切换页签不应再弹结束当前复习确认");
  assert.match(home, /collapsibleCard\(\{\s*id: "home-resume",\s*title: (?:t\()?"继续上次复习"\)?/, "首页续播需要复用统一可折叠卡片");
  assert.match(home, /data-home-resume/, "首页缺少继续复习主按钮");
  assert.match(home, /继续复习（第 (?:\$\{paused\.index \+ 1\} \/ \$\{paused\.items\.length\}|\{current\} \/ \{total\}) 题）/, "续播按钮需要标明进度");
  assert.match(home, /data-home-discard/, "首页缺少放弃本轮入口");
  assert.match(view, /const subtle = Boolean\(this\.pausedSession\);[\s\S]*?classList\.toggle\("mn-subtle", subtle\)/, "存在暂停快照时顶栏开始复习需降级为次级按钮");
  assert.match(view, /放弃上次复习并开始？/, "有暂停快照时直接开始新复习需要先确认");
  assert.match(view, /private confirmDiscardPausedSession\(\): void/, "放弃本轮需要确认流程");
  assert.match(view, /if \(tab === "import"\) this\.importStep = 1;[\s\S]*?this\.render\(\);\s*\}\s*\n\s*private confirmDiscardPausedSession/, "暂停后切到导入页应回到导入首页");
  assert.match(view, /if \(this\.reviewSession\) this\.persistActiveSession\(\);/, "关闭视图时需要保存当前会话快照");

  // S3 完成汇总与错题再练。
  assert.match(view, /private async commitFinishedSession\(/, "缺少统一完成落点");
  assert.match(view, /const wrongItems = wrongRetryItems\(this\.state, session\);/, "完成汇总需要计算错题重练子集");
  assert.match(view, /if \(summary\.processed > 0\) \{\s*this\.reviewSummary = \{ summary, wrongItems, session \};/, "有处理结果才进入汇总，并保留本轮会话给 K04 / K05");
  assert.match(view, /await this\.store\.completeRound\(\);/, "有作答时沿用现有 completeRound 写轮次");
  assert.match(view, /private renderReviewSummary\(\): void/, "缺少完成汇总页面");
  assert.match(view, /class="mn-receipt"[\s\S]*?mn-receipt-title">(?:\$\{t\("本轮复习"\)\}|本轮复习)[\s\S]*?mn-receipt-line[\s\S]*?本轮共练/, "完成汇总需要按原型实现本轮复习小票");
  assert.doesNotMatch(view, /mn-receipt-stamp|本轮复习小票/, "汇总不再保留日期、印章与旧标题");
  assert.match(view, /data-summary-retry/, "汇总缺少错题再练按钮");
  assert.match(view, /错题再练一遍（(?:\$\{wrongItems\.length\}|\{count\}) 题）/, "错题再练按钮需要标明题数");
  assert.match(view, /data-summary-home/, "汇总缺少返回今日复习按钮");
  assert.match(view, /this\.bindOne\("\[data-summary-retry\]", "click", \(\) => this\.startReviewSubset\(wrongItems\)\)/, "错题再练需要只启动答错子集");
  assert.doesNotMatch(view, /id: "review-summary"[\s\S]{0,200}?mn-summary-card/, "完成汇总不再使用旧本轮成绩卡片");

  // S4 手动已掌握走独立写盘，不伪造 Attempt / 判分流水。
  assert.match(view, /new ConfirmActionModal\(\s*this\.app,\s*(?:t\()?"标记为已掌握？"\)?/, "手动已掌握需要确认弹窗");
  assert.match(view, /await this\.store\.markMastered\(currentItem\.qid, this\.reviewActionRevision\);/, "确认后需要携带页面版本调用 markMastered");
  assert.match(store, /async markMastered\(qid: string, expectedRevision\?: number\): Promise<void> \{[\s\S]*?expectedRevision !== this\.workflowRevision[\s\S]*?applyManualMastered\(card, nowIso\(\)\)[\s\S]*?await this\.persist\(\{ \.\.\.this\.state, cards \}, \[qid\]\)/, "markMastered 需要并发版本守卫并持久化同步随卷错题本");
  const masterStart = store.indexOf("async markMastered(qid: string, expectedRevision?: number): Promise<void> {");
  const masterEnd = store.indexOf("async completeRound(): Promise<RoundLog | null> {");
  const master = store.slice(masterStart, masterEnd);
  assert.doesNotMatch(master, /attempts|daily_log|rounds\.jsonl|judge\(/, "手动已掌握不得写判分与轮次流水");
  assert.match(scheduler, /export function applyManualMastered\(card: Card, timestamp = nowIso\(\)\): JudgeTransition/, "缺少手动已掌握的状态迁移函数");
  assert.match(scheduler, /card\.status = "mastered";[\s\S]*?card\.schedule\.remaining_appearances = 0;/, "手动已掌握需要移出待复习并停排");

  // 样式与文案约束：新增卡片与汇总数字走令牌，不使用禁用字符。
  assert.match(css.get("notebook.css"), /\.mn-receipt-line \{[^}]*border-bottom: var\(--mn-line-dotted\)/, "缺少汇总小票分项虚线");
  assert.doesNotMatch(css.get("notebook.css"), /\.mn-receipt-stamp \{/, "汇总印章样式应整链清理");
  assert.match(css.get("notebook.css"), /\.mn-session-progress \{/, "缺少会话顶部进度条样式");
  assert.doesNotMatch(allCss, /\.mn-summary-grid \{|\.mn-summary-cell \{/, "旧汇总统计网格样式应清理");
  assert.match(css.get("notebook.css"), /\.mn-resume-body \{/, "缺少续播卡片样式");
  assert.doesNotMatch(uiTextSource, /[·↔✓✗→]/, "新增文案不得使用禁用字符");
});

test("重练卷来源复用题库跳转、选卷器和作答会话", () => {
  const sources = readFileSync(join(sourceRoot, "ui/practice-sources.ts"), "utf8");
  assert.match(sources, /practiceSources\(state, pack\)/);
  assert.match(library, /actions\.viewPaper\(current\(\)\.item\.paperId, current\(\)\.qid\)/);
  assert.match(view, /viewPaper: \(id, qid\) => this\.jumpToNotebook\(id, qid\)/);
  assert.match(library, /session\.activate\(back\.pack, true\)/);
  assert.match(library, /new ScopePicker\(app,[\s\S]*?inspect: actions\.inspectPacks/);
  assert.match(libraryScope, /item\.status === "missing"[\s\S]*?data-forget-practice/, "缺失重练卷才提供已删除操作");
  assert.match(libraryScope, /item\.status === "available"[\s\S]*?data-delete-practice/, "可用重练卷才删除那一对文件");
  assert.doesNotMatch(libraryScope, /status === "conflict"[\s\S]*?data-forget-practice|status === "unknown"[\s\S]*?data-delete-practice/, "冲突或无法核验的登记不能静默删除");
  assert.match(library, /removePack: actions\.removePack/);
  assert.match(view, /removePack: \(id\) => this\.store\.removePracticePackage\(id\)/);
  assert.match(library, /pack\.items\.some\(item => item\.paperId === paperId\)/);
  const questionLibrary = readFileSync(join(sourceRoot, "ui/question-library.ts"), "utf8");
  const answer = readFileSync(join(sourceRoot, "ui/practice-answer.ts"), "utf8");
  assert.match(questionLibrary, /scopeButton\(/, "题库应使用共用 scopeButton");
  assert.match(answer, /scopeButton\(/, "作答会话应使用共用 scopeButton");
  assert.equal((questionLibrary.match(/new ScopePicker\(/g) || []).length, 1, "题库内 ScopePicker 只能构造一次");
  assert.doesNotMatch(sources, /sources\.map/, "来源组件不得平铺重练卷来源");
  assert.match(sources, /sources\.find\(item => item\.paperId === paperId\)/, "来源只取当前题原卷");
});

test("UI/UX 第二步：题库一列、筛选与入口收口", () => {
  assert.doesNotMatch(library, /<h1>|<h2>/, "题库页不再重复渲染页名标题，页名由主导航承担");
  assert.match(library, /mn-library-page-head[\s\S]*?data-new-question/, "新增题目入口保留在题库操作行");
  assert.doesNotMatch(css.get("library.css"), /\.mn-library-page-head h1\b/, "重复页名标题的样式应整链清理");
  assert.match(library, /mn-library-view-seg[\s\S]*?data-library-view/, "题库看法应为文字分段控件");
  assert.doesNotMatch(library, /data-library-mode/, "四种看法页签不得回潮");
  assert.match(library, /data-manage-topics/, "管理知识点入口应保留在筛选弹层");
  assert.match(library, /data-filter-clear/);
  assert.match(library, /data-filter-done/);
  assert.match(library, /data-scope/);
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  assert.doesNotMatch(library + view + store, /data-paper-marks|PracticePicker|openPracticePacks|submitPracticeMarks/);
  const practice = readFileSync(join(sourceRoot, "ui", "practice-answer.ts"), "utf8");
  assert.match(practice, /return renderAnswerCard\(\{/);
  assert.equal((library.match(/new ScopePicker\(/g) || []).length, 1);
  assert.match(practice, /scopeButton\(/);
  assert.match(practice, /bindAnswerCard\(host,/);
  assert.doesNotMatch(practice, /data-lib-submit|data-lib-reveal|\.judge\(/);
  assert.match(library, /session\.activate\(result, true\)/);
  assert.match(library, /if \(whole\) void session\.activate\(pack, true\)/);
  assert.match(library, /data-search-toggle/);
  assert.match(library, /data-applied/);
  assert.match(library, /data-batch-manual/, "勾选题目后批量条应提供手动标注知识点");
  assert.match(library, /const batch = selected\.size \? [\s\S]*?data-batch-manual[\s\S]*?data-batch-cancel/, "手动标注只在勾选题目后出现");
  const answers = readFileSync(join(sourceRoot, "ui/library-answers.ts"), "utf8");
  assert.match(answers, /return renderAnswerCard\(\{[\s\S]*?kind: "library"/, "错题作答必须调用共享题卡");
  assert.match(answers, /bindAnswerCard\(root,/, "错题作答必须绑定共享输入");
  assert.match(answerCard, /mn-library-answer-card/);
  assert.doesNotMatch(answers + view, /<label class="mn-option|<div class="mn-session-feedback/, "题卡输入与反馈只在共享模块渲染");
  assert.match(library, /data-lib-submit/);
  assert.match(library, /label: "解析", variant: "subtle", attrs: `data-lib-reveal="\$\{qid\}"`/, "提交前解析入口应只叫解析");
  assert.doesNotMatch(library, /不会，先看解析/, "解析入口不得保留六字旧文案");
  assert.match(library, /if \(button\.dataset\.libReveal && !draft\?\.attempt\)/, "解析只展开信息，不得当作已提交作答");
  assert.match(library, /data-search-clear/);
  assert.doesNotMatch(library, /data-annotate|更多操作/, "旧逐题标注与更多菜单应移除");
  assert.match(library, /filterPopover\(\{[\s\S]*?id: "mn-lib-filter"[\s\S]*?showQuery: false/, "题库搜索不应在筛选弹层内重复出现");
  assert.match(topicEditor, /class ManualTopicModal/, "缺少批量手动标注弹窗");
  const manualBlock = topicEditor.slice(topicEditor.indexOf("class ManualTopicModal"));
  assert.doesNotMatch(manualBlock, /data-add-topic|TopicPicker|新建知识点/, "手动标注弹窗不应再新建知识点");
  assert.match(topicManager, /menu.addItem.*重命名或移动[\s\S]*menu.addItem.*合并到…/, "目录操作统一收进菜单");
  assert.match(topicManager, /data-topic-menu/);
  assert.doesNotMatch(topicManager, /data-topic-rename|data-topic-merge|data-practice-topic|历史错误率|buildReviewQueue|待复习/, "管理页只展示题目和管理操作");
  assert.match(topicManager, /data-topic-ai[\s\S]*new TopicSuggestions\(this.app, missing, catalog\(this.state\)/, "AI 分类复用未分类题确认流程");
  assert.match(topicManager, /data-topic-multi[\s\S]*this.batch.hidden = !multi/);
  assert.match(topicManager, /createEl\("details", \{ cls: "mn-topic-paper"/);
  assert.match(css.get("knowledge.css"), /@container topic-manager[\s\S]*is-directory-open/, "窄屏目录按需展开");
  assert.doesNotMatch(uiTextSource + readFileSync(join(root, "README.md"), "utf8"), /AI 整理知识点|复制 AI 整理提示词/, "旧 AI 文案应有零残留");
  assert.match(settingsTab, /导入后自动分类/, "设置行应改名导入后自动分类");
  assert.doesNotMatch(allCss, /mn-dropdown-chevron/, "下拉箭头样式应清理");
  assert.doesNotMatch(view, /chevrons-up-down|chevron-down|mn-dropdown-chevron/, "排序、筛选与卡片头部不显示下拉箭头");
  assert.match(components, /export function filterPopover/, "缺少共享筛选弹层组件");
  assert.match(components, /export function appliedFilterTags/, "缺少共享已选筛选标签组件");
});

test("批量、后台分析和清理保护有用户可见边界", () => {
  const batch = readFileSync(join(sourceRoot, "ui/batch.ts"), "utf8");
  const manager = readFileSync(join(sourceRoot, "ui/topic-manager.ts"), "utf8");
  assert.match(batch, /export async function runBatch/, "批量操作需要保留成功和失败分组");
  assert.match(batch, /export function batchResultMessage/, "批量部分失败需要汇总文案");
  assert.match(library, /runBatch[\s\S]*data-batch-remove[\s\S]*batchResultMessage/, "批量移出分类要追踪部分失败");
  assert.match(topicEditor, /data-batch-status[\s\S]*runBatch[\s\S]*batchResultMessage/, "批量标注要保留失败项并说明原因");
  assert.match(library, /data-ai-cancel[\s\S]*analysis\.cancel/, "后台 AI 分析要提供取消入口");
  assert.match(manager, /data-topic-node-menu[\s\S]*ContextMenu[\s\S]*F10/, "知识点目录菜单要有键盘等价入口");
  assert.match(view, /aria-busy/, "主视图忙碌状态要可感知");
  assert.match(view, /复制备份/, "数据文件复制入口要标明备份语义");
  assert.match(view, /data-vault-summary/, "复制备份前要显示范围说明条");
  assert.match(view, /备份范围：[\s\S]*时间范围：/, "备份说明要包含对象数量和时间范围");
  assert.match(css.get("review.css"), /\.mn-vault-summary \{/, "备份范围说明条要有统一样式");
  assert.doesNotMatch(view, /可先取消并点上方「复制备份」|清理无主作答/, "禁止清理无主作答旧入口");
});

test("构建脚本：单一 esbuild 上下文与 watch 白名单", () => {
  const config = readFileSync(join(root, "esbuild.config.mjs"), "utf8");
  const contexts = config.match(/esbuild\.context\(/g) ?? [];
  assert.equal(contexts.length, 1, "构建脚本只允许出现一个 esbuild.context 入口");
  assert.match(config, /manifest\.json/, "构建上下文要处理 manifest.json");
  assert.match(config, /watchFiles/, "watch 模式要声明 watchFiles");
  assert.doesNotMatch(config, /data\.json/, "构建不得触碰 data.json");
});

test("静态UI门禁：主观题、只读与题库行为不退化", () => {
  const answerCard = readFileSync(join(sourceRoot, "ui/answer-card.ts"), "utf8");
  assert.match(answerCard, /if \(isTextarea\) return;/, "主观textarea的Enter不得触发onEnter");
  const viewSource = readFileSync(join(sourceRoot, "view.ts"), "utf8");
  assert.match(viewSource, /question\.type === "subjective"\) return;/, "视图subjective未提交时要屏蔽快捷键");
  assert.match(viewSource, /question\.type === "subjective" && !submitted \? "" :/, "subjective未提交时要隐藏Enter提示");
  const library = readFileSync(join(sourceRoot, "ui/library-answers.ts"), "utf8");
  assert.match(library, /judge_mode === "manual_mark"/, "题库空答手判模式要透传");
  assert.match(library, /参考答案/, "题库要包含隐藏的参考答案");
  assert.match(library, /查看参考答案/, "题库要提供查看参考答案入口");
  const practice = readFileSync(join(sourceRoot, "ui/practice-answer.ts"), "utf8");
  assert.match(practice, /row\.readOnly \? "readonly"/, "旧包只读行不得有输入状态");
  assert.match(practice, /hideInput: readOnly/, "只读行要隐藏输入框");
  assert.match(practice, /practiceAnswerKeyReady\(rows\)/, "解析卷入口按全部可判题是否入账");
  assert.match(practice, /practiceEnterAction\(Boolean\(row\?\.attempt\)\)/);
  assert.match(practice, /data-practice-submit/);
  assert.match(practice, /practiceFileAnswers\(/, "交回只读取学生卷已填答案");
  assert.doesNotMatch(practice, /\(\) => move\(1\)\)/);
  assert.doesNotMatch(practice, /data-lib-submit|data-lib-reveal|\.judge\(/);
});

test("重练交回确认等待保存完成", () => {
  const practiceSession = readFileSync(join(sourceRoot, "ui/practice-session.ts"), "utf8");
  const practice = readFileSync(join(sourceRoot, "ui/practice-answer.ts"), "utf8");
  assert.doesNotMatch(practiceSession, /"确认交回",\s*\(\)\s*=>\s*\{\s*void commit\(\);\s*\}/,
    "确认回调不得包成 void，保存完成前确认框会提前关闭");
  assert.match(practiceSession, /"确认交回",\s*commit\)/, "确认回调必须直接传返回 Promise 的 commit");
  assert.match(practice, /onSettled:[\s\S]*?return move\(1\);[\s\S]*?focusAnswer\(host\);/,
    "当前题提交完成并重绘后必须推进到下一题，最后一题保持焦点");
});

test("完整备份独立入口覆盖导出、预检、幂等导回与危险确认", () => {
  assert.match(view, /\["backup", "备份"\]/, "数据文件页要有独立备份模式");
  assert.match(backupPanel, /导出完整备份/, "备份面板要有一键导出");
  assert.match(backupPanel, /选择备份文件[\s\S]*type="file"/, "备份面板要能选择本地文件");
  assert.match(backupPanel, /previewBackupImport/, "备份文件必须先预检");
  assert.match(backupPanel, /确认导回/, "预检后要提供显式导回入口");
  assert.match(backupPanel, /isActionableBackupPlan\(this\.plan\)/, "无可新增数据时不能确认导回");
  assert.match(backupPanel, /ConfirmActionModal[\s\S]*导回备份/, "导回必须显式确认");
  assert.match(backupPanel, /不覆盖冲突/, "预检说明必须写明冲突不覆盖");
  assert.match(backupPanel, /const confirmedPlan = this\.plan;[\s\S]*const raw = this\.raw;/, "确认回调要绑定触发时的预检计划与原文");
  assert.match(backupPanel, /importRaw\(raw, confirmedPlan\)/, "确认导回必须传入绑定的原文与计划");
  assert.match(backupPanel, /this\.plan = null;[\s\S]*await this\.previewRaw\(\);/, "导入失败要清除旧计划并重新预检展示最新差异");
  assert.match(backupPanel, /backup\.exported_at[\s\S]*counts\.assets/, "导出后要显示对象数量与时间");
  assert.match(css.get("backup.css"), /\.mn-backup-actions \{/, "备份面板样式应进独立文件");
  assert.match(css.get("index.css"), /@import "\.\/backup\.css";/, "备份样式要经 index.css 挂载");
});

test("UI/UX 第三步：分析页口径联动与全列表自适应分页", () => {
  const paging = readFileSync(join(sourceRoot, "ui/paging.ts"), "utf8");
  const analysisChart = readFileSync(join(sourceRoot, "ui/analysis-chart.ts"), "utf8");
  const chip = readFileSync(join(sourceRoot, "ui/question-library.ts"), "utf8");
  assert.match(paging, /export const DEFAULT_PAGE_SIZE = 10/, "全站统一固定每页 10 条");
  assert.match(paging, /export function pageTokens/, "分页组件提供标准页码与省略号序列");
  assert.match(paging, /if \(slice\.pages <= 1\) return ""/, "单页时隐藏分页条");
  assert.doesNotMatch(paging, /mn-pager-size|每页 \{count\} 条/, "分页条不再展示每页 N 条提示");
  assert.match(paging, /上一页[\s\S]*?下一页/, "多页时给出纯文字上一页下一页");
  assert.doesNotMatch(paging, /chevron|data-icon/, "分页条不得使用箭头图标");

  assert.match(view, /this\.resizeObserver = new ResizeObserver\(\(\) => this\.scheduleRelayout\(\)\)/, "主视图用 ResizeObserver 监听容器高度变化");
  assert.match(view, /bindCollapsibleCards\(this\.bodyEl, this\.collapsedCards, \(\) => \{[\s\S]*?this\.scheduleRelayout\(460\)/, "卡片折叠后重算当前页条数");
  assert.match(view, /const slice = paginate\(rows, this\.homePager\)/, "今日复习列表固定每页 10 条分页");
  assert.match(view, /pagerHtml\("data-home-page", slice\)/, "今日复习列表显示分页条");
  assert.match(chip, /paginate\(listed, this\.pageState\)/, "题库列表固定每页 10 条分页");
  assert.match(chip, /paginate\(rows, this\.pageState\)/, "错题作答与题库共用同一固定分页");
  assert.doesNotMatch(chip, /PageMetrics|rowMetrics/, "分页不再依赖行高度量");
  assert.match(chip, /pagerHtml\("data-lib-page", slice\)/, "题库列表显示分页条");
  assert.doesNotMatch(chip, /显示更多|data-more|private limit/, "题库不再用固定 50 条显示更多");
  assert.match(topicManager, /paginate\(this\.rows, this\.pageState\)/, "知识点管理固定每页 10 条分页");
  assert.match(topicManager, /pagerHtml\("data-topic-page", slice\)/, "知识点管理显示分页条");
  assert.doesNotMatch(topicManager, /显示更多/, "知识点管理不再用显示更多");
  assert.match(topicManager, /addEventListener\("resize"/, "知识点管理弹窗随窗口高度重算条数并保留勾选");

  assert.match(analysisCards, /data-weak-sort-toggle/, "薄弱知识点排序收为文字下拉");
  assert.match(analysisCards, /role="menuitemradio"[\s\S]*?data-tag-metric="wrong"[\s\S]*?data-tag-metric="rate"/, "排序菜单使用 menuitemradio 且无箭头图标");
  assert.match(analysisCards, /data-tag-search-toggle[\s\S]*?aria-expanded/, "薄弱知识点搜索改为图标展开");
  assert.match(analysisCards, /parentPath\(item\.tag\)/, "薄弱行显示灰字上级路径");
  assert.match(analysisCards, /class="mn-weak-practice"[\s\S]*?练 \$\{count\} 题/, "薄弱行给无框练 N 题入口");
  assert.match(analysisCards, /selectedDay \|\| addDays\(today, 1 - days\)[\s\S]*?const end = selectedDay \|\| today/, "薄弱口径随近 7/30/90 或所选日期切换");
  assert.match(analysisCards, /data-clear-analysis-day/, "当日口径标签可清除");
  assert.match(analysisCards, /data-priority-tab="active" data-tip="仍在复习且答错过的题"[\s\S]*?待复习[\s\S]*?data-priority-tab="leech" data-tip="累计答错达到阈值的题"[\s\S]*?累计答错[\s\S]*?data-priority-tab="returned" data-tip="巩固中且到期该复习的题"[\s\S]*?巩固到期/, "优先复习页签悬停说明规则");
  assert.match(analysisCards, /private bucket: PriorityBucket = "active"/, "优先复习默认显示仍在复习的错题");
  assert.match(analysisCards, /analysisItem\)[\s\S]*?actions\.practice\(itemsForRows\(state, \[row\]\)\)/, "优先复习点题目直接进入该题作答");
  assert.doesNotMatch(analysisCards, /data-manage-topics|最近 5 次|mn-analysis-recent|练这题/, "分析页移除管理入口、最近 5 次明细与练这题按钮");
  assert.match(analysisChart, /export interface TrendPick[\s\S]*?pickable: boolean/, "折线图提供日期点选回调");
  assert.match(analysisChart, /export function pointAt[\s\S]*?getValueForPixel\(x\)/, "点选按横坐标落到最近日期");
  assert.match(analysisChart, /canvas\.addEventListener\("click", onCanvasClick\)[\s\S]*?canvas\.addEventListener\("mousemove", onCanvasMove\)/, "画布整列监听点击并更新悬停指针");
  assert.doesNotMatch(analysisChart, /onClick: \(event, _elements, chart\)/, "不再依赖 Chart.js 圆点命中触发点选");
  assert.match(view, /const pickable = this\.analysisRange <= 30;/, "仅近 7/30 天可点日期，近 90 天不可点");
  assert.match(view, /this\.selectedDay = null;[\s\S]*?this\.analysisCards\.resetTagPage\(\)/, "切换时间范围或指标时清除当日口径并回到第一页");
  assert.match(allCss, /\.mn-pager \{/, "缺少共享分页条样式");
  assert.match(allCss, /\.mn-root button\.mn-weak-practice \{/, "缺少薄弱行无框练习按钮样式");
  assert.match(allCss, /\.mn-root \.mn-analysis-tools button\.mn-seg-btn\[data-tip\]::after/, "缺少优先复习页签规则浮层样式");
});

test("知识点学习 K01–K08：共享学习卡、四入口、换题语义、笔记保护与样式令牌", () => {
  const learning = readFileSync(join(sourceRoot, "ui/knowledge-learning.ts"), "utf8");
  const domain = readFileSync(join(sourceRoot, "domain/knowledge-learning.ts"), "utf8");
  const knowledgeNotes = readFileSync(join(sourceRoot, "domain/knowledge-notes.ts"), "utf8");
  const store = readFileSync(join(sourceRoot, "adapters/store.ts"), "utf8");
  const learningCss = css.get("knowledge-learning.css");
  const feedbackStart = view.indexOf("private renderReviewSession(): void {");
  const feedback = view.slice(feedbackStart, view.indexOf("private submitReviewAnswer("));

  // K01 四入口都走同一个 openLearning → KnowledgeLearningModal，不各自复制布局。
  assert.match(learning, /export class KnowledgeLearningModal extends AppModal/, "学习卡必须复用 AppModal");
  assert.match(learning, /size: "lg", className: "mn-learn"/, "学习卡使用 lg 档");
  assert.match(view, /private openLearning\(/, "缺少学习卡统一入口");
  assert.match(view, /const revision = this\.store\.stateRevision;[\s\S]*?isStale: \(\) => folder !== this\.store\.dataFolder \|\| revision !== this\.store\.stateRevision/, "换题过期判断必须用业务版本，不用对象身份");
  for (const source of ["review", "receipt", "topic", "detail"]) {
    assert.match(view, new RegExp(`source: "${source}"`), `缺少 ${source} 来处的学习入口`);
  }
  assert.match(feedback, /annotationRow\(question, this\.state\.knowledge, attemptId, submitted\)/, "答题反馈区只在提交后暴露学习入口");
  assert.match(topicEditor, /data-learn-topic/, "提交后知识点名要成为可访问的学习入口");
  assert.match(view, /"\[data-learn-topic\]", "click", \(button, event\) => \{\s*event\.stopPropagation\(\);\s*if \(!this\.reviewSession\?\.submitted\) return;/, "未提交时不得打开学习材料");
  assert.match(view, /data-summary-topic/, "本轮小票缺少本轮错过的知识点入口");
  assert.match(view, /receiptTopics\(this\.state, session\)/, "小票分组必须从本轮会话派生");
  assert.match(view, /missed\.slice\(0, 3\)/, "小票默认最多三项");
  assert.match(view, /data-summary-topics-more/, "其余项要可展开");
  assert.match(view, /exclude: processedQids\(session\)/, "从汇总进入要排除整轮出现过的题");
  assert.doesNotMatch(analysisCards, /data-analysis-tag-learn/, "分析页不额外提供学习入口");
  assert.doesNotMatch(topicManager, /data-topic-note/, "管理页笔记入口应合并到学习卡");
  assert.match(analysisCards, /actions\.practice\(tagQueueItems\(state, analysisTagPractice\)/, "原「练 N 题」直达练习必须保留");
  assert.match(topicManager, /data-topic-learn/, "知识点管理缺少学习入口");
  assert.match(topicManager, /label: "笔记".*data-topic-learn.*知识点笔记/, "管理页以笔记为学习卡唯一入口");
  assert.match(topicManager, /this\.learning = this\.learn\(path,\s*host,\s*returnToManager\)/, "管理入口未接到嵌入式学习卡");
  assert.doesNotMatch(topicManager.split("data-topic-learn")[1], /this\.close\(\);\s*this\.learn\(/, "管理学习卡不得关闭管理器");
  assert.match(topicManager, /if \(!this\.learning\) this\.select\(this\.path, true, true\);/, "resize 不得卸载已打开学习卡");

  // K02 来源行：日期、题号、作答、判定；无解析诚实空态；错因只来自 knowledge.causes。
  assert.match(learning, /knowledge\.causes\[anchor\.attempt\.attempt_id\]/, "本次错因只能来自对应错误作答的 causes");
  assert.match(learning, /这道题暂无解析/, "无解析要诚实空态");
  assert.match(learning, /当前答案/, "题库答案要标为当前答案");
  assert.match(learning, /手动标记/, "手动判分未填答案时显示手动标记");
  assert.match(learning, /原题已移除/, "历史题移除要注明");
  assert.doesNotMatch(learning, /掌握\s*\d+%|掌握度/, "学习卡不得展示掌握度推断");

  // K03 对照与相关题目合并为一个折叠列表；思考提示已删除。
  assert.match(learning, /data-learn-related[\s\S]*?aria-expanded=/, "对照列表需要显式展开与 aria-expanded");
  assert.match(learning, /data-learn-compare-toggle=/, "对照行应支持整行展开");
  assert.match(learning, /当时的作答/, "展开后要标明历史作答");
  assert.doesNotMatch(learning, /两道题里，哪个条件变了|如果只改一个条件，答案还成立吗|思考/, "学习卡不再保留思考提示");
  assert.match(domain, /const differs = attempt\.is_correct === anchorWrong;/, "对照优先与锚题判定不同");
  assert.match(domain, /if \(!tag \|\| !anchor\) return null;/, "无锚题或父级不选对照");
  assert.match(view, /pendingReviewQuestions\(this\.extraPracticeReturn \?\? session\)/, "加练期间仍须排除原轮未完成与跳过题");

  assert.match(learning, /const canPractice = [^;]*model\.practice\.kind === "candidate"/, "有候选才允许换题");
  assert.doesNotMatch(learning, /const canPractice = [^;]*source !== "review"/, "答题反馈有候选时也能加练");
  assert.match(learning, /label: "换一道试试"/, "缺少换一道试试");
  assert.match(learning, /未作答题，提交后记入正常作答/, "未作答题提示");
  assert.match(learning, /另一道待复习题，提交后记入正常作答/, "待复习题提示");
  assert.match(learning, /暂时没有另一道合适的题/, "无候选要诚实");
  assert.match(domain, /const attempted = new Set\(state\.attempts\.map\(\(attempt\) => attempt\.qid\)\);/, "未作答优先");
  assert.match(domain, /card\.status === "mastered" \|\| card\.status === "archived"/, "已掌握与已归档排除");
  assert.match(view, /if \(entry\.source === "review"\) this\.startExtraPractice\(item\);\s*else this\.startReviewSubset\(\[item\]\)/, "答题反馈临时加练，其余入口沿用统一练习");

  // K06 Esc / A–D 在弹窗内消化，不穿透；关闭回到触发控件。
  assert.match(learning, /this\.contentEl\.addEventListener\("keydown", \(event\) => this\.view\.trapKeys\(event\)\)/, "按键拦截要覆盖整个弹窗而非只正文");
  assert.match(topicManager, /new Scope\(this\.scope\)[\s\S]*?register\(\[\], "Escape"[\s\S]*?this\.learning\.trapKeys\(event\)/, "内嵌卡在管理弹窗处理 Escape 之前接管按键");
  assert.match(learning, /host\.addEventListener\("keydown", this\.keydownHandler, true\)/, "内嵌学习卡也要拦截按键");
  assert.match(learning, /if \(key === "Escape"\) \{[\s\S]*?event\.stopImmediatePropagation\(\);[\s\S]*?this\.close\(\);/, "Esc 只关学习卡");
  assert.match(learning, /private async openNote\(path: string\)[\s\S]*?trapKeys\(event: KeyboardEvent\): void \{[\s\S]*?event\.preventDefault\(\);\s*event\.stopPropagation\(\);/, "作答字母不得穿透");
  assert.match(learning, /window\.setTimeout\(\(\) => \{\s*if \(trigger\?\.isConnected\) trigger\.focus\(\{ preventScroll: true \}\);/, "关闭后焦点回到触发控件（延后一帧，晚于宿主还焦）");
  assert.match(learning, /isStale/, "题库变化后行动前要复核");

  // K07 笔记：只读预览、120 字、独立标签打开原文、新建需确认且经 store 串行。
  assert.match(learning, /notePreview\(snapshot\.content \|\| ""\)/, "笔记摘要要走纯函数提取");
  assert.match(domain, /export function notePreview\(markdown: string, limit = 120\)/, "摘要上限 120 字");
  assert.match(learning, /getLeaf\("tab"\)\.openFile/, "打开原文要在独立工作区标签");
  assert.match(learning, /new ConfirmActionModal\(\s*this\.app,\s*"新建知识点笔记？"/, "新建笔记必须确认");
  assert.match(learning, /noteState === "missing"[\s\S]*?data-learn-note-create><span>知识点笔记<\/span>[\s\S]*?>新建</, "缺少笔记时显示整行新建入口");
  assert.match(learning, /这篇笔记还没写内容/, "纯模板空态");
  assert.match(learning, /笔记读取失败，请重试/, "读失败不当成不存在");
  assert.match(store, /async createTopicNote\(path: string, content: string\): Promise<TFile> \{[\s\S]*?return this\.serialize\(async \(\) => \{/, "新建笔记必须走串行队列");
  assert.match(store, /已存在，未覆盖/, "新建不得覆盖");
  assert.match(store, /async readTopicNote\(path: string\): Promise<TopicNoteSnapshot>/, "读取笔记必须返回稳定 ID 对账快照");
  assert.match(store, /async adoptTopicNote\(path: string, filePath: string, expected\?: TopicNoteSnapshot\): Promise<TFile>/, "认领必须显式确认并走串行队列");
  assert.match(store, /get stateRevision\(\): number/, "Store 暴露业务数据版本供打开态复核");
  assert.match(store, /知识点登记表的自动修复不算/, "登记表修复不得误判业务数据更新");
  assert.match(learning, /data-learn-note-adopt/, "待认领笔记要显式展示");
  assert.match(learning, /笔记关联有冲突，插件不会自动选择。/, "冲突不能静默选择");
  assert.match(learning, /笔记路径已移动，仍按笔记 ID 关联。/, "外部路径要解释仍保持关联");
  assert.match(learning, /noteState === "missing_registered"[\s\S]*?重新检查/, "登记缺失不得诱导新建，必须给重试");
  assert.doesNotMatch(learning.split('noteState === "unclaimed"')[1].split('noteState === "missing"')[0], /data-learn-note-create/, "待认领时不得同时提供新建入口");
  assert.match(learning, /private confirmOpen = false;/, "确认框要做打开态互斥");
  assert.doesNotMatch(learning, /vault\.create\(|vault\.modify\(/, "UI 不得直接写文件");
  assert.doesNotMatch(topicManager, /vault\.create\(|vault\.modify\(/, "知识点管理不得直接写文件");
  assert.match(view, /private mountLearning\([\s\S]*?this\.store\.createTopicNote\(path, content\)/, "知识点管理新建笔记必须注入 store");
  assert.match(view, /this\.pauseReviewSession\("notebook", true\);\s*if \(this\.reviewSession\) return;[\s\S]*?今日复习[\s\S]*?closeLearning\?\.\(\);\s*this\.jumpToNotebook/, "暂停成功才关闭学习卡并跳转原卷");

  // K08 稳定 ID：frontmatter 是证据，路径只是缓存；移动/合并不改实体身份，冲突只暴露。
  assert.match(store, /planKnowledgeChangeNotes\(/, "移动合并写前必须复查身份与冲突");
  assert.match(topicManager, /planKnowledgeChangeNotes\(/, "移动合并前必须接入笔记路径预检");
  assert.match(topicManager, /知识点笔记保护已阻止本次变更/, "高风险笔记冲突要阻止保存");
  assert.match(domain, /标准位置存在未认领笔记[\s\S]*?题库 → 知识点管理[\s\S]*?知识点笔记区认领/, "未认领提示必须写明处理入口");
  assert.match(domain, /目标知识点没有笔记[\s\S]*?题库 → 知识点管理[\s\S]*?知识点笔记区认领或新建/, "合并目标缺失提示必须写明处理入口");
  assert.match(store, /知识点笔记迁移失败：[\s\S]*?回滚失败：/, "迁移回滚失败必须保留原始错误");
  assert.match(store, /const compareAndWrite = async \(path: string, expected: string, replacement: string\): Promise<string> =>\s*\{[\s\S]*?adapter\.process\(/, "迁移回写必须走 DataAdapter 原子 process 比对写入");
  assert.match(store, /await compareAndWrite\(operation\.target, content, written\);\s*\}\s*await this\.persist\(next\);\s*\} catch/, "迁移持久化必须留在 try 内，失败即回滚不落库");
  assert.match(store, /if \(\(change\.kind === "move" \|\| change\.kind === "merge"\) && this\.currentSaveReceipt\?\.status !== 'recovering'\) await this\.reconcileTopicNotes\(\);/, "移动合并后要重新对账");
  assert.match(knowledgeNotes, /frontmatter 是关联证据，数据库登记表是可修复缓存。/, "稳定 ID 语义要写在核心对账器");
  assert.match(knowledgeNotes, /kind: "duplicate_note_id" \| "duplicate_topic_link" \| "ownership_mismatch" \| "unknown_topic"/, "四类冲突都要建模");
  assert.match(learning, /noteState === "conflict"[\s\S]*?笔记关联有冲突，插件不会自动选择。/, "学习卡要呈现冲突");

  // 样式：单列降密度，解析与对照折叠，令牌与按钮选择器。
  assert.match(learningCss, /\.mn-learn-layout \{[^}]*display: grid/, "学习卡正文应使用单列布局");
  assert.doesNotMatch(learningCss, /\.mn-learn-side|grid-template-columns: minmax\(0, 1\.9fr\)/, "旧侧栏样式应整链清理");
  assert.match(learningCss, /\.mn-learn-stem \{[^}]*line-height: 1\.7/, "学习卡正文保持降密度行高");
  assert.match(learningCss, /\.mn-learn-note-preview \{[^}]*-webkit-line-clamp: 2/, "笔记预览最多两行");
  assert.doesNotMatch(learningCss, /\.mn-learn-thought/, "思考提示样式应整链清理");
  assert.match(css.get("index.css"), /@import "\.\/knowledge-learning\.css";/, "学习卡样式要经 index.css 挂载");
  assert.doesNotMatch(learningCss, /\.mn-(?:cover|photo)/, "不得复活旧封面 / 照片样式");
  assert.match(view, /class="mn-receipt-topics"[\s\S]*?本轮错过的知识点/, "小票下方行动区");
  assert.match(css.get("notebook.css") + learningCss, /\.mn-receipt-topics \{/);
});

test("重练卷选卷器标注可判分题数，学习卡连接弹窗保存后重绘", () => {
  assert.match(libraryScope, /gradable\.length < pack\.items\.length/, "可判分数应与总题数 pack.items 比较");
  assert.match(libraryScope, /t\("\{count\} 题可判分（共 \{total\} 题）"/, "可判分数小于总题数时选卷器 label 应显示可判分与总题数");
  assert.match(knowledgeLearning, /new TopicConnectionModal\(this\.app, \(\) => \{ if \(this\.host\?\.isConnected\) this\.render\(\); \}\)/, "学习卡构造 TopicConnectionModal 应传入保存后重绘回调");
});
