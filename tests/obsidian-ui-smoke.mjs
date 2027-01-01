import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vault = "obsidian-sample-vault";
const pluginId = "mistake-notebook";
const pluginDir = join(root, "obsidian-sample-vault/.obsidian/plugins", pluginId);
const paperDir = join(root, "obsidian-sample-vault/04-项目/英语/试卷");
const dataDir = join(root, "obsidian-sample-vault/.mistake-notebook/english-srs");
const topicNoteDir = join(root, "obsidian-sample-vault/知识点");
const fixturePaperDir = join(root, "tests/fixtures/markdown");
const shots = join(root, "tests/ui-baseline");
const sessionKey = "mistake-notebook:review-session:v1:.mistake-notebook/english-srs";
// 多个工作树可能各有一份同名示例库。写入任何样例前，先确认 CLI 和文件系统指向同一份库。
const vaultPath = evaluate("app.vault.adapter.getBasePath()").replace(/^=> /, "");
if (realpathSync(vaultPath) !== realpathSync(join(root, vault))) {
  throw new Error("Obsidian 当前打开了其他工作区的同名库，请打开本工作区的示例库后重试");
}
evaluate(`(() => {
  const plugin = app.plugins.plugins['${pluginId}'];
  const views = app.workspace.getLeavesOfType('${pluginId}').map(leaf => leaf.view);
  if (views.some(view => view.importDirty || view.reviewSession || view.pausedSession)) throw new Error('请在空闲的示例库中运行冒烟');
  if (plugin?.settings?.dataFolder !== '.mistake-notebook/english-srs') throw new Error('示例库需使用默认数据目录');
  if (localStorage.getItem('mistake-notebook:review-session:v1') || app.loadLocalStorage('${sessionKey}')) throw new Error('示例库有未完成的复习');
  return 'ready';
})()`);
mkdirSync(shots, { recursive: true });
mkdirSync(paperDir, { recursive: true });
mkdirSync(dataDir, { recursive: true });

// 视觉冒烟使用示例数据，但不能把示例状态永久写回用户正在查看的仓库。
// 先快照试卷目录和数据目录，在正常结束、报错和收到中断信号时恢复。
const backupRoot = mkdtempSync(join(tmpdir(), "mistake-notebook-smoke-"));
const backupPaperDir = join(backupRoot, "papers");
const backupDataDir = join(backupRoot, "data");
const backupTopicNoteDir = join(backupRoot, "topic-notes");
cpSync(paperDir, backupPaperDir, { recursive: true });
cpSync(dataDir, backupDataDir, { recursive: true });
if (existsSync(topicNoteDir)) cpSync(topicNoteDir, backupTopicNoteDir, { recursive: true });
let restored = false;

function restoreVault() {
  if (restored) return;
  restored = true;
  rmSync(paperDir, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
  cpSync(backupPaperDir, paperDir, { recursive: true });
  cpSync(backupDataDir, dataDir, { recursive: true });
  if (existsSync(backupTopicNoteDir)) {
    rmSync(topicNoteDir, { recursive: true, force: true });
    cpSync(backupTopicNoteDir, topicNoteDir, { recursive: true });
  } else {
    rmSync(topicNoteDir, { recursive: true, force: true });
  }
  rmSync(backupRoot, { recursive: true, force: true });
  // 恢复样例库会短暂删除原卷，插件删除事件可能弹出清理确认框。
  // 文件已经还原，这个确认框是过期提示；不关掉会残留到冒烟结束后的宿主界面。
  try {
    evaluate("(()=>{document.querySelectorAll('.mn-confirm-modal [data-cancel]').forEach(button=>button.click());return 'cancelled'})()");
  } catch (error) {
    console.warn("样例库已还原；取消恢复期清理确认框失败：", error.message);
  }
}

function handleTermination(signal) {
  restoreVault();
  process.exit(signal === "SIGINT" ? 130 : 143);
}

process.once("SIGINT", handleTermination);
process.once("SIGTERM", handleTermination);

// 只取当前激活的那份错题本视图，避免旧面板残留 DOM 造成误判。
const ACTIVE_ROOT = "([...document.querySelectorAll('.workspace-leaf.mod-active .mn-root')].pop()||document.querySelector('.mn-root'))";

function obsidian(...args) {
  // Obsidian 在重载插件或截图时会短暂卡住主线程，超时重试一次比整轮失败更可靠。
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return execFileSync("obsidian", [`vault=${vault}`, ...args], {
        cwd: root,
        encoding: "utf8",
        timeout: 60000,
        maxBuffer: 4 * 1024 * 1024,
        killSignal: "SIGKILL",
        // CLI 会等待 stdin 结束，不显式给 /dev/null 时子进程会挂住。
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    } catch (error) {
      if (attempt === 2 || error.code !== "ETIMEDOUT") throw error;
    }
  }
  throw new Error("obsidian CLI 不可用");
}

function evaluate(code) {
  const output = obsidian("eval", `code=${code}`);
  if (/^Error:/m.test(output)) throw new Error(output);
  return output;
}

function evaluateJson(expression) {
  const output = evaluate(`JSON.stringify(${expression})`).replace(/^=>\s*/, "").trim();
  return JSON.parse(output);
}

function paint() {
  // 窗口不在前台时宿主会暂停 requestAnimationFrame，只用 rAF 等等帧会一直挂住，必须用定时器兜底。
  evaluate("(async()=>{await new Promise(r=>setTimeout(r,260));await Promise.race([new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))),new Promise(r=>setTimeout(r,400))]);return 'painted'})()");
}

function openTab(tab) {
  if (tab === "vault") {
    evaluate(`(()=>{let leaf;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')leaf=candidate});if(!leaf)throw new Error('找不到错题本视图');leaf.view.openDataFiles();return 'opened'})()`);
  } else {
    evaluate(`${ACTIVE_ROOT}.querySelector('[data-tab=${tab}]').click(); 'opened'`);
    if (tab === "notebook") evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-tab=notebook]').click();if(r.querySelector('[data-library-view=list]:not(.is-active)'))r.querySelector('[data-library-view=list]').click();return 'opened'})()`);
  }
  paint();
}

function screenshot(name, expectedTheme = "light") {
  const path = join(shots, name);
  const previous = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -Infinity;
  const capture = JSON.parse(obsidian("dev:cdp", "method=Page.captureScreenshot", 'params={"format":"png"}'));
  if (!capture.data) throw new Error(`基线截图失败：${name}`);
  writeFileSync(path, Buffer.from(capture.data, "base64"));
  const stat = statSync(path);
  if (!stat.size || stat.mtimeMs <= previous) throw new Error(`基线截图未更新：${name}`);
  const theme = evaluateJson("document.body.classList.contains('theme-dark') ? 'dark' : 'light'");
  if (theme !== expectedTheme) throw new Error(`基线截图主题不符：${name} 期望 ${expectedTheme}，实际 ${theme}`);
}

function reloadView() {
  obsidian("plugin:reload", `id=${pluginId}`);
  evaluate(`app.workspace.detachLeavesOfType('${pluginId}'); 'closed'`);
  obsidian("command", `id=${pluginId}:open-mistake-notebook`);
  paint();
}

function assertRuntime(label) {
  evaluate(`(async()=>{const st=document.createElement('style');st.textContent='.mn-root *{transition:none!important;animation:none!important}';document.head.appendChild(st);await new Promise(r=>setTimeout(r,80));try{const r=${ACTIVE_ROOT};if(!r)throw new Error('${label}: 视图未加载');if(r.scrollWidth>r.clientWidth+1)throw new Error('${label}: 根节点横向溢出 '+r.scrollWidth+'/'+r.clientWidth);const b=r.querySelector('.mn-body');if(b.scrollWidth>b.clientWidth+1)throw new Error('${label}: 内容区横向溢出');if(r.querySelector('.mn-page-heading'))throw new Error('${label}: 重复页头回潮');const allowed=new Set(['12px','12.5px','14px','16px','18px','24px']);const badNodes=[...r.querySelectorAll('*')].filter(e=>!allowed.has(getComputedStyle(e).fontSize));if(badNodes.length)throw new Error('${label}: 非法字阶 '+[...new Set(badNodes.map(e=>getComputedStyle(e).fontSize))].join(',')+' '+badNodes.map(e=>e.className).slice(0,5).join(' '));for(const sel of ['.mn-icon-button','.mn-tab:not(.is-active)','.mn-link-button','.mn-button:not(.mn-primary):not(.mn-subtle):not(.mn-danger-button)']){for(const e of r.querySelectorAll(sel)){if(e.matches(':hover,:focus,:active')||e.closest('.mn-header-actions'))continue;const bg=getComputedStyle(e).backgroundColor;if(bg!=='rgba(0, 0, 0, 0)')throw new Error('${label}: '+sel+' 被宿主灰底覆盖 '+bg)}}for(const e of r.querySelectorAll('.mn-stat strong')){if(e.children.length&&e.getBoundingClientRect().height>30)throw new Error('${label}: 统计卡主值被拆成多行')}return 'PASS'}finally{st.remove()}})()`);
  console.log(`PASS ${label}`);
}

function assertContrast(label) {
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const parse=s=>(s.match(/[\\d.]+/g)||[]).map(Number);const lum=c=>{const v=c.slice(0,3).map(x=>{x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4)});return .2126*v[0]+.7152*v[1]+.0722*v[2]};const ratio=(a,b)=>{a=lum(parse(a));b=lum(parse(b));return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};const opaque=s=>!/rgba?\\([^)]*,\\s*0(?:\\.0+)?\\s*\\)/.test(s)&&s!=='transparent';const backdrop=el=>{let node=el;while(node){const bg=getComputedStyle(node).backgroundColor;if(opaque(bg))return bg;node=node.parentElement}return getComputedStyle(r).backgroundColor};for(const selector of ['.mn-library-info span','.mn-question-link']){const el=r.querySelector(selector);if(!el)throw new Error('${label}: 找不到 '+selector+'，对比度断言被跳过');const value=ratio(getComputedStyle(el).color,backdrop(el));if(value<4.5)throw new Error('${label}: '+selector+' 对比度 '+value.toFixed(2))}return 'PASS'})()`);
  console.log(`PASS ${label} 辅助文字对比度`);
}

// 只在内容变化时写文件：反复 touch 会触发宿主自动重载插件与库事件，冒烟和重载撞在一起就会卡住。
function syncFile(source, target) {
  try {
    if (readFileSync(source).equals(readFileSync(target))) return;
  } catch {
    // 目标不存在，直接写。
  }
  copyFileSync(source, target);
}

function syncDir(sourceDir, targetDir, exclude = new Set()) {
  mkdirSync(targetDir, { recursive: true });
  const wanted = new Set(readdirSync(sourceDir).filter(name => !exclude.has(name)));
  for (const name of readdirSync(targetDir)) {
    if (!wanted.has(name)) rmSync(join(targetDir, name), { recursive: true, force: true });
  }
  for (const name of wanted) syncFile(join(sourceDir, name), join(targetDir, name));
}

try {
  for (const file of ["main.js", "styles.css", "manifest.json"]) {
    syncFile(join(root, file), join(pluginDir, file));
  }
  // 每次冒烟都从固定样例数据起跑：判分会改状态，不重置就会陆续把卡片刷成已掌握，门禁随之失效。
  syncDir(join(root, "tests/fixtures/english-srs"), dataDir);
  const cardsPath = join(dataDir, "cards.json");
  const fixtureCards = JSON.parse(readFileSync(cardsPath, "utf8"));
  const future = new Date();
  future.setDate(future.getDate() + 7);
  for (const card of fixtureCards) {
    if (card.status === "scheduled") card.schedule.due_date = future.toISOString().slice(0, 10);
  }
  writeFileSync(cardsPath, JSON.stringify(fixtureCards, null, 2) + "\n");
  // Markdown 夹具来自另一批导入。让真实作答流程按本次卷号生成随卷笔记，避免使用同名异卷的派生文件。
  const papers = JSON.parse(readFileSync(join(dataDir, "papers.json"), "utf8"));
  const notebooks = new Set(papers.map(paper => basename(paper.nb_path)));
  syncDir(fixturePaperDir, paperDir, notebooks);
  reloadView();
  evaluate(`(()=>{document.querySelectorAll('.mn-learn').forEach(card=>card.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  evaluate(`(()=>{document.querySelectorAll('.mn-learn').forEach(card=>card.remove());if(document.querySelector('.mn-learn'))throw new Error('遗留学习卡未清理');return 'PASS'})()`);
  evaluate(`(()=>{document.querySelectorAll('.mn-confirm-modal [data-cancel]').forEach((button)=>button.click());return 'PASS'})()`);
  paint();
  evaluate(`(()=>{if(document.querySelectorAll('.mn-root').length!==1)throw new Error('视图实例不唯一：'+document.querySelectorAll('.mn-root').length);return 'PASS'})()`);
  openTab("import");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-import-step="1"]')?.click();r.querySelector('#mn-import-clear')?.click();document.querySelector('.mn-confirm-modal [data-confirm]')?.click();return 'PASS'})()`);
  paint();
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const imp=r.querySelector('.mn-nav-import');if(!imp.classList.contains('is-active')||!imp.classList.contains('mn-subtle')||imp.classList.contains('mn-primary')||imp.getAttribute('aria-current')!=='page')throw new Error('导入页顶栏导入按钮未降为次级激活态');if(r.querySelector('.mn-nav .mn-tab.is-active'))throw new Error('导入页仍有主导航页签高亮');return 'PASS'})()`);
  console.log("PASS 导入页顶栏位置反馈与次级态");
  assertRuntime("导入页浅色");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const items=[...r.querySelectorAll('.mn-paper-item')];if(!items.length)throw new Error('缺少已导入卷子列表');for(const item of items){const s=getComputedStyle(item);const title=item.querySelector('strong');const meta=item.querySelector('small');if(s.backgroundColor!=='rgba(0, 0, 0, 0)')throw new Error('卷子列表项仍带宿主灰底：'+s.backgroundColor);if(item.scrollHeight>item.clientHeight+1)throw new Error('卷子列表项内容被高度裁切');if(title.getBoundingClientRect().bottom>meta.getBoundingClientRect().top+1)throw new Error('卷子标题与日期重叠')}return 'PASS'})()`);
  console.log("PASS 已导入卷子列表不重叠且无宿主灰底");
  screenshot("import-light.png");

  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const button=r.querySelector('#mn-import-current');if(!button)throw new Error('导入页缺少读取选中的文件入口');const leaf=app.workspace.getLeaf('split');const file=app.vault.getAbstractFileByPath('04-项目/英语/试卷/英语周测-第12周.md');if(!file)throw new Error('找不到 Markdown 原卷样例');await leaf.openFile(file);await new Promise(done=>setTimeout(done,250));button.click();await new Promise(done=>setTimeout(done,250));const status=r.querySelector('#mn-import-live-status');if(!status||!status.textContent.includes('Markdown'))throw new Error('读取选中的文件后没有识别为 Markdown');r.querySelector('#mn-import-check').click();if(r.querySelector('.mn-card-toolbar')||r.querySelector('.mn-import-markdown-source')||r.querySelector('#mn-import-title'))throw new Error('进入检查解析后仍显示导入控件');const rows=r.querySelectorAll('#mn-import-preview tbody tr');if(rows.length!==4)throw new Error('Markdown 原卷解析题目数不对：'+rows.length);r.querySelector('#mn-import-edit').click();leaf.detach();let notebookLeaf;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')notebookLeaf=candidate});if(notebookLeaf)app.workspace.setActiveLeaf(notebookLeaf,{focus:true});return 'PASS'})()`);
  console.log("PASS 从 Vault Markdown 读取并解析原卷");

  // 读取失败必须在原地给出重试入口，且重试后能恢复内容，而不是只剩空壳。
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};let view;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')view=candidate.view});if(!view)throw new Error('找不到错题本视图');const original=view.store.load;view.store.load=()=>Promise.reject(new Error('模拟读取失败'));view.reload(true);await new Promise(done=>setTimeout(done,400));const failed=Boolean(r.querySelector('.mn-error')&&r.querySelector('#mn-retry-load'));view.store.load=original;if(!failed)throw new Error('读取失败后没有就地重试');r.querySelector('#mn-retry-load').click();const start=Date.now();while(!r.querySelector('#mn-import-raw')&&!r.querySelector('.mn-error')&&Date.now()-start<3000){await new Promise(done=>setTimeout(done,100));}if(!r.querySelector('#mn-import-raw'))throw new Error('点击重试后视图未恢复');document.querySelectorAll('.notice-container .notice').forEach(node=>node.remove());return 'PASS'})()`);
  console.log("PASS 读取失败就地重试与恢复");

  // 导入流程按三步推进，第一步实时识别，第二步检查题目，第三步确认写入。
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const area=r.querySelector('#mn-import-raw');area.value='He ___ in Beijing since 2020. | A. lives; B. lived; C. has lived | C | b. | 现在完成时 | 语法/时态\\nShe is looking forward ___ you. | | to | at | look forward to | 词汇/介词';area.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(done=>setTimeout(done,320));const status=r.querySelector('#mn-import-live-status');if(!status||!status.textContent.includes('已识别 2 题'))throw new Error('第一步没有实时识别题目数量');if(r.querySelector('#mn-import-check').disabled)throw new Error('合法内容下检查解析按钮仍被禁用');r.querySelector('#mn-import-check').click();const rows=r.querySelectorAll('#mn-import-preview tbody tr');if(rows.length!==2)throw new Error('解析预览行数不对：'+rows.length);if(r.querySelector('.mn-inline-error'))throw new Error('解析预览出现错误提示');const wrong=[...rows].filter((row)=>row.textContent.includes('答错')).length;if(wrong!==2)throw new Error('首做答错未在预览中判为答错：'+wrong);r.querySelector('#mn-import-confirm').click();const summary=r.querySelector('.mn-import-confirm-grid');if(!summary||!summary.textContent.includes('新增题目'))throw new Error('第三步缺少导入统计');if(r.querySelector('#mn-import-commit').disabled)throw new Error('合法内容下导入按钮仍被禁用');return 'PASS'})()`);
  console.log("PASS 导入三步流程与首做判分");

  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-import-step="1"]').click();const t=r.querySelector('#mn-import-raw');t.value+='\\n';t.dispatchEvent(new Event('input',{bubbles:true}));r.querySelector('[data-tab=notebook]').click();if(!document.querySelector('.mn-confirm-modal'))throw new Error('缺少离开草稿守卫');return 'PASS'})()`);
  paint();
  screenshot("draft-guard-light.png");
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};document.querySelector('.mn-confirm-modal [data-cancel]').click();await new Promise(done=>setTimeout(done,80));r.querySelector('#mn-import-clear').click();await new Promise(done=>setTimeout(done,80));const title=document.querySelector('.mn-confirm-modal h2')?.textContent;if(title!=='清空导入草稿？')throw new Error('缺少清空草稿守卫');document.querySelector('.mn-confirm-modal [data-cancel]').click();return 'PASS'})()`);
  console.log("PASS 导入草稿离开与清空守卫");

  evaluate(`(async()=>{const r=${ACTIVE_ROOT};r.querySelector('#mn-import-clear').click();document.querySelector('.mn-confirm-modal [data-confirm]').click();return 'PASS'})()`);
  openTab("home");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const tabs=[...r.querySelectorAll('.mn-nav .mn-tab')].map(t=>t.textContent.trim());if(tabs.join('/')!=='今日复习/题库/学习分析')throw new Error('主导航不是三个名词页签：'+tabs.join('/'));if(r.querySelector('[data-tab=bank]'))throw new Error('错题队列不应再占主导航');const imp=r.querySelector('.mn-nav-import');if(!imp||!imp.textContent.includes('导入卷子'))throw new Error('主导航右侧缺少导入卷子主按钮');if(r.querySelector('[data-tab=vault]'))throw new Error('数据文件不应留在顶栏');if(r.querySelectorAll('.mn-header-actions .mn-icon-link').length)throw new Error('顶栏只应保留导入卷子主按钮');for(const row of r.querySelectorAll('.mn-bank-row')){if(row.scrollHeight>row.clientHeight+1)throw new Error('今日复习队列行内容被高度裁切');if(row.getBoundingClientRect().height<38)throw new Error('今日复习队列行高不足');for(const action of row.querySelectorAll('.mn-task-actions button')){if(action.scrollWidth>action.clientWidth+1)throw new Error('今日复习队列动作图标被裁切')}const actions=row.querySelector('.mn-task-actions');if(actions){for(const action of [...actions.children]){const previous=action.previousElementSibling;if(previous&&action.getBoundingClientRect().left<previous.getBoundingClientRect().right-1)throw new Error('今日复习队列动作图标重叠')}}}if(r.querySelectorAll('.mn-badge').length)throw new Error('主导航仍显示语义不清的计数徽章');if(r.querySelector('.mn-home-hero'))throw new Error('今日复习大卡片未删除');if(r.querySelector('.mn-home-title')||r.querySelector('.mn-home').innerText.includes('今日复习'))throw new Error('今日复习页内仍重复显示页名');const primary=r.querySelector('.mn-header-actions [data-home-primary]');if(!primary)throw new Error('开始复习按钮未放进顶栏操作区');if(r.querySelector('.mn-bank-list-card .mn-card-head [data-home-primary]'))throw new Error('开始复习按钮不应留在列表卡头');if(r.innerText.includes('还需答对'))throw new Error('界面仍残留「还需答对 N 次」文案');const statusTabs=[...r.querySelectorAll('[data-bank-tab]')];if(statusTabs.map(t=>t.dataset.bankTab).join('/')!=='review/scheduled/leech/mastered/archived')throw new Error('今日复习状态页签不是待复习/巩固中/多次答错/已掌握/已归档');if(statusTabs.some(tab=>tab.scrollWidth>tab.clientWidth+1))throw new Error('今日复习状态页签被裁切');if(!statusTabs.some(t=>t.classList.contains('is-active')))throw new Error('今日复习状态页签没有选中态');if(r.querySelector('.mn-stat-grid')||r.querySelector('.mn-tag-dropdown'))throw new Error('今日复习仍是旧状态卡或旧标签下拉');const anchor=r.querySelector('[data-filter-anchor="mn-home-filter"]');const filterPop=anchor?.querySelector('[data-filter-pop]');if(!anchor||!anchor.querySelector('[data-filter-toggle]')||!filterPop||!filterPop.hidden||!filterPop.querySelector('[data-filter-search]')||!filterPop.querySelector('[data-query]'))throw new Error('筛选弹层缺少知识点搜索或题干搜索');return 'PASS'})()`);
  paint();
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(r.querySelector('.mn-confirm-modal')||r.querySelector('.mn-home-hero')||!r.querySelector('.mn-header-actions [data-home-primary]')||!r.querySelector('.mn-bank-list-card .mn-card-head')||!r.querySelector('[data-filter-toggle]'))throw new Error('今日复习页未处于可截图状态');return 'PASS'})()`);
  evaluate(`(() => {
    const root = ${ACTIVE_ROOT};
    const count = () => root.querySelectorAll('.mn-bank-row').length;
    const visibleRows = count();
    const total = Number(root.querySelector('[data-bank-tab="review"] .mn-text-seg-count').textContent);
    if (!visibleRows || total < visibleRows) throw new Error('待复习总数与当前页不符');
    const anchor = () => root.querySelector('[data-filter-anchor="mn-home-filter"]');
    anchor().querySelector('[data-filter-toggle]').click();
    const pop = anchor().querySelector('[data-filter-pop]');
    if (pop.hidden) throw new Error('筛选弹层未展开');
    const search = pop.querySelector('[data-filter-search]');
    if (!search) throw new Error('筛选弹层缺少知识点搜索');
    const pointRows = () => [...pop.querySelectorAll('[data-home-point]')];
    const allPoints = pointRows().length;
    if (allPoints < 2) throw new Error('筛选弹层缺少知识点列表');
    search.value = '__no_match__';
    search.dispatchEvent(new InputEvent('input', { isComposing: true }));
    if (pointRows().length !== allPoints) throw new Error('组词期间提前筛选知识点');
    search.dispatchEvent(new Event('compositionend'));
    if (pointRows().length || !pop.querySelector('.mn-pop-empty')) throw new Error('无匹配知识点缺少空状态');
    search.value = '';
    search.dispatchEvent(new Event('input'));
    if (pointRows().length !== allPoints) throw new Error('清空知识点搜索未恢复列表');
    const query = pop.querySelector('[data-query]');
    if (!query) throw new Error('筛选弹层缺少搜题目输入框');
    query.value = '__no_match__';
    query.dispatchEvent(new InputEvent('input', { isComposing: true }));
    if (count() !== visibleRows) throw new Error('组词期间提前更新列表');
    query.dispatchEvent(new Event('compositionend'));
    if (count() || !root.querySelector('[data-home-primary]').disabled) throw new Error('搜索无结果仍可开练');
    const clear = root.querySelector('[data-home-search-clear]');
    if (!clear) throw new Error('搜索无结果缺少清空筛选入口');
    clear.click();
    if (count() !== visibleRows || !root.querySelector('[data-home-primary]').textContent.includes('（' + total + ' 题）')) {
      throw new Error('清空搜索未恢复列表或开练题数有误');
    }
    if (anchor().querySelector('[data-query]').value !== '') throw new Error('清空搜索未清掉题干关键词');
    if (!anchor().querySelector('[data-filter-pop]').hidden) throw new Error('清空筛选后弹层未收起');
    return 'PASS';
  })()`);
  console.log("PASS 筛选弹层知识点搜索、组词与开练题数");
  screenshot("home-light.png");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const start=r.querySelector('[data-home-primary]');if(!start||!start.textContent.startsWith('开始复习（')||!start.textContent.includes('题'))throw new Error('今日复习缺少带题数的开始复习入口');start.click();const session=r.querySelector('.mn-review-session');if(!session)throw new Error('开始复习后没有进入复习会话');if(!session.textContent.includes('第 1 /'))throw new Error('复习会话缺少题目进度');if(session.querySelector('.mn-review-cover')||session.querySelector('[data-cover-next]')||session.querySelector('[data-cover-upload]'))throw new Error('复习会话不应再渲染封面或上传入口');const top=session.querySelector('.mn-session-top');const prog=session.querySelector('.mn-session-progress[role="progressbar"]');const pause=session.querySelector('[data-session-pause]');const finish=session.querySelector('[data-session-finish]');const count=session.querySelector('.mn-session-count');if(!top||!pause||!finish||!prog||!count)throw new Error('会话顶栏缺少暂停、进度条、题号或结束入口');if(!count.textContent.includes('第 1 /'))throw new Error('会话顶栏题号不对：'+count.textContent);if(!prog.querySelector('i')||!prog.querySelector('i').style.width)throw new Error('会话进度条缺少进度值');const answer=session.querySelector('[data-session-answer]');if(!answer)throw new Error('复习会话缺少作答入口');if(answer.type==='radio'){answer.checked=true;answer.dispatchEvent(new Event('input',{bubbles:true}))}else{answer.value='test';answer.dispatchEvent(new Event('input',{bubbles:true}))}session.querySelector('[data-session-submit]')?.click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(() => {
    const root = ${ACTIVE_ROOT};
    const comparison = root.querySelector('.mn-session-feedback .mn-feedback-compare');
    if (!comparison?.textContent.includes('你的作答') || !comparison.textContent.includes('正确答案')) {
      throw new Error('今日复习缺少本次作答与正确答案对照');
    }
    root.querySelector('[data-session-finish]').click();
    return 'PASS';
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(r.querySelector('.mn-review-session'))throw new Error('结束复习后会话仍然存在');const receipt=r.querySelector('.mn-review-summary .mn-receipt');if(!receipt||!r.querySelector('[data-summary-home]'))throw new Error('结束复习后没有生成本轮复习小票');if(receipt.querySelector('.mn-receipt-stamp')||receipt.querySelector('.mn-receipt-title')?.textContent!=='本轮复习'||receipt.querySelectorAll('.mn-receipt-line').length!==1||!receipt.querySelector('.mn-receipt-total')?.textContent.includes('本轮共练'))throw new Error('汇总小票结构不完整');if(!r.querySelector('[data-summary-retry]'))throw new Error('有答错题时汇总缺少错题再练入口');return 'PASS'})()`);
  console.log("PASS 今日复习会话可开始、提交并结束进入汇总");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const header=r.querySelector('.mn-header');if(r.querySelector('[data-nav-skin-toggle]')||r.querySelector('.mn-header-skin')||r.querySelector('.mn-skin-panel'))throw new Error('主导航背景入口已应删除');if(getComputedStyle(header).backgroundImage!=='none')throw new Error('主导航不应再叠加背景图');if(r.querySelectorAll('.mn-header-actions .mn-icon-link').length)throw new Error('顶栏只应保留导入卷子主按钮，不再放工具图标');return 'PASS'})()`);
  console.log("PASS 主导航无背景入口，会话顶栏与汇总小票按原型呈现");

  // S3 汇总错题再练 + S2 暂停续播与放弃本轮。
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const retry=r.querySelector('[data-summary-retry]');if(!retry||!retry.textContent.includes('错题再练一遍（1 题）'))throw new Error('汇总错题再练入口或题数不对');retry.click();const session=r.querySelector('.mn-review-session');if(!session||!session.textContent.includes('第 1 / 1 题'))throw new Error('错题再练没有只启动答错子集');session.querySelector('[data-session-pause]').click();const resume=r.querySelector('.mn-resume-card');if(!resume||!r.querySelector('[data-home-resume]')?.textContent.includes('继续复习（第 1 / 1 题）'))throw new Error('暂停后首页缺少续播卡片或进度文案');const primary=r.querySelector('[data-home-primary]');if(!primary.classList.contains('mn-subtle')||primary.classList.contains('mn-primary'))throw new Error('存在暂停快照时开始复习未降级为次级按钮');r.querySelector('[data-home-resume]').click();if(!r.querySelector('.mn-review-session')?.textContent.includes('第 1 / 1 题'))throw new Error('续播没有恢复原会话进度');r.querySelector('[data-session-pause]').click();r.querySelector('[data-home-discard]').click();if(document.querySelector('.mn-confirm-modal h2')?.textContent!=='放弃上次复习？')throw new Error('放弃本轮缺少确认弹窗');document.querySelector('.mn-confirm-modal [data-confirm]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(r.querySelector('.mn-resume-card')||r.querySelector('.mn-review-session'))throw new Error('放弃本轮后仍残留续播卡片或会话');const primary=r.querySelector('[data-home-primary]');if(!primary.classList.contains('mn-primary'))throw new Error('放弃本轮后开始复习未恢复主按钮');if(app.loadLocalStorage('${sessionKey}'))throw new Error('放弃本轮后快照未清理');return 'PASS'})()`);
  console.log("PASS 汇总错题再练、暂停续播与放弃本轮");

  // S1 跳过本题 + S2 暂停续播：跳过不判分，暂停后可继续到下一题。
  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-home-primary]').click();let session=r.querySelector('.mn-review-session');if(!session)throw new Error('首页开始复习未进入会话');if(!session.textContent.includes('第 1 /'))throw new Error('跳过前进度不是第 1 题');session.querySelector('[data-session-skip]').click();session=r.querySelector('.mn-review-session');if(!session||!session.textContent.includes('第 2 /'))throw new Error('跳过本题后没有推进到下一题');if(!session.querySelector('[data-session-submit]'))throw new Error('跳过后的下一题应保持未提交作答态');session.querySelector('[data-session-pause]').click();const resumeText=r.querySelector('[data-home-resume]')?.textContent||'';if(!r.querySelector('.mn-resume-card')||!resumeText.includes('继续复习（第 2 /'))throw new Error('暂停后续播按钮未记录第 2 题进度');return 'PASS'})()`);
  paint();
  screenshot("home-resume-light.png");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-home-resume]').click();const session=r.querySelector('.mn-review-session');if(!session||!session.textContent.includes('第 2 /'))throw new Error('续播没有恢复到跳过后的下一题');session.querySelector('[data-session-finish]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(!r.querySelector('.mn-review-summary'))throw new Error('跳过一题后结束复习没有进入汇总');const txt=r.querySelector('.mn-review-summary')?.textContent||'';if(!txt.includes('跳过'))throw new Error('汇总没有统计跳过题');const retry=r.querySelector('[data-summary-retry]');if(!retry||!retry.disabled||!retry.textContent.includes('0 题'))throw new Error('无误答时错题再练应保留并禁用');const actionText=[...r.querySelectorAll('.mn-receipt-actions button')].map((el)=>el.textContent.trim());if(actionText[0]!=='返回今日复习')throw new Error('小票操作按钮顺序应为返回今日复习在前');return 'PASS'})()`);
  paint();
  screenshot("summary-light.png");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-summary-home]').click();if(r.querySelector('.mn-review-summary')||r.querySelector('.mn-review-session'))throw new Error('汇总返回今日复习失败');if(!r.querySelector('.mn-bank-row'))throw new Error('返回今日复习后列表为空');if(app.loadLocalStorage('${sessionKey}'))throw new Error('完成汇总后会话快照未清理');return 'PASS'})()`);
  console.log("PASS 跳过本题、暂停续播与完成汇总");

  // 知识点学习 K01–K06：答题反馈入口、看对照、Esc 回原题、小票行动区、换一道试试。
  evaluate(`(()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-home-primary]').click();const session=r.querySelector('.mn-review-session');if(!session)throw new Error('K01 开始复习未进入会话');if(session.querySelector('[data-learn-topic]'))throw new Error('K01 未提交时不应出现学习入口');session.querySelector('[data-session-judge="false"]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(() => {
    const root = ${ACTIVE_ROOT};
    const learn = root.querySelector('.mn-session-feedback [data-learn-topic]') || root.querySelector('[data-learn-topic]');
    if (!learn?.getAttribute('aria-label')?.startsWith('学习')) throw new Error('K01 提交后缺少可访问的学习入口');
    learn.focus();
    learn.click();
    const card = document.querySelector('.mn-learn');
    if (!card?.querySelector('#mn-learn-title')?.textContent) throw new Error('K01 缺少知识点名');
    const anchor = card.querySelector('.mn-learn-anchor')?.textContent;
    if (!anchor?.includes('我的答案') || !anchor.includes('当前答案')) throw new Error('K02 缺少锚题与答案');
    const reveal = card.querySelector('[data-learn-related]');
    const compare = card.querySelector('[data-learn-compare]');
    if (reveal) {
      if (card.querySelector('#mn-learn-compare-list') || reveal.getAttribute('aria-expanded') !== 'false') throw new Error('K03 对照未默认收起');
      reveal.click();
    } else if (compare && !compare.textContent.includes('还没有相关题')) throw new Error('K03 缺少对照空态');
    if (card.querySelector('.mn-learn-thought')) throw new Error('K03 思考提示未删除');
    if (!card.querySelector('.mn-learn-notes')) throw new Error('K07 缺少笔记区');
    if (card.querySelector('[data-learn-return]')?.textContent !== '继续作答') throw new Error('K06 缺少返回原题动作');
    if (!root.querySelector('.mn-review-session [data-session-next]')) throw new Error('K06 底层会话不在原题提交态');
    return 'PASS';
  })()`);
  evaluate(`(async () => {
    const card = document.querySelector('.mn-learn');
    const start = Date.now();
    while (card.querySelector('.mn-learn-notes')?.textContent.includes('正在读取') && Date.now() - start < 3000) await new Promise(done => setTimeout(done, 80));
    if (!card.querySelector('[data-learn-note-create]') || card.textContent.includes('语义实体')) throw new Error('K07 无笔记时未提供简洁的新建入口');
    return 'PASS';
  })()`);
  evaluate(`(()=>{const card=document.querySelector('.mn-learn');const reveal=card?.querySelector('[data-learn-related]');if(reveal){if(!card.querySelector('#mn-learn-compare-list'))throw new Error('K03 看对照后没有展示相关题列表');if(reveal.getAttribute('aria-expanded')!=='true')throw new Error('K03 看对照后 aria-expanded 未更新')}return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  evaluate(`(()=>{if(document.activeElement?.id!=='mn-learn-title')throw new Error('K06 打开学习卡后焦点未落在标题，实际为 '+(document.activeElement?.className||document.activeElement?.tagName));return 'PASS'})()`);
  paint();
  screenshot("knowledge-learning-review-light.png");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const card=document.querySelector('.mn-learn');if(!card)throw new Error('K06 学习卡不在');card.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  // 窗口在后台时宿主会暂停 rAF，Modal 容器的移除动画可能挂起；以 onClose 的焦点归还与底层会话为准，DOM 移除另做轮询。
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const start=Date.now();while(document.querySelector('.mn-learn')&&Date.now()-start<3000){await new Promise(x=>setTimeout(x,100))}if(document.querySelector('.mn-learn'))throw new Error('K06 Esc 没有关闭学习卡');const session=r.querySelector('.mn-review-session');if(!session||!session.querySelector('.mn-session-feedback'))throw new Error('K06 关闭后没有回到原题提交反馈');if(!session.querySelector('[data-session-next]'))throw new Error('K06 关闭后原题操作区丢失');if(!session.textContent.includes('第 1 /'))throw new Error('K06 关闭后题号变化');const count=session.querySelector('.mn-session-count')?.textContent||'';if(!count.includes('第 1 /'))throw new Error('K06 队列进度被改变：'+count);const trigger=r.querySelector('[data-learn-topic]');if(trigger&&document.activeElement!==trigger&&!trigger.contains(document.activeElement))throw new Error('K06 关闭后焦点没有回到触发控件，实际为 '+(document.activeElement?.className||document.activeElement?.tagName));session.querySelector('[data-session-finish]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const topics=r.querySelector('.mn-receipt-topics');if(!topics)throw new Error('K04 本轮有答错题时小票下缺少本轮错过的知识点');const items=topics.querySelectorAll('[data-summary-topic]');if(!items.length)throw new Error('K04 行动区没有可点的知识点');if(topics.querySelectorAll('li').length>3&&!topics.querySelector('[data-summary-topics-more]'))throw new Error('K04 超过三项时缺少展开入口');const receipt=r.querySelector('.mn-receipt');if(receipt&&receipt.contains(topics))throw new Error('K04 行动区不得塞进小票内部');const actions=[...r.querySelectorAll('.mn-receipt-actions button')].map(el=>el.textContent.trim());if(actions[0]!=='返回今日复习')throw new Error('K04 小票原有操作被改变');items[0].click();const card=document.querySelector('.mn-learn');if(!card)throw new Error('K04 点小票知识点没有打开学习卡');const ret=card.querySelector('[data-learn-return]');if(!ret||ret.textContent!=='继续作答')throw new Error('K04 返回按钮应为继续作答');const tip=card.querySelector('.mn-learn-tip')?.textContent||'';if(!card.querySelector('[data-learn-practice]')&&!tip.includes('暂时没有另一道合适的题'))throw new Error('K05 无候选时要诚实说明');return 'PASS'})()`);
  paint();
  screenshot("knowledge-learning-receipt-light.png");
  evaluate(`(()=>{const card=document.querySelector('.mn-learn');if(!card)throw new Error('学习卡不在');card.querySelector('[data-learn-return]').click();if(document.querySelector('.mn-learn'))throw new Error('返回小票没有关闭学习卡');const r=${ACTIVE_ROOT};if(!r.querySelector('.mn-receipt-topics'))throw new Error('返回后小票行动区丢失');r.querySelector('[data-summary-home]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 400));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(r.querySelector('.mn-review-summary')||r.querySelector('.mn-learn'))throw new Error('K06 返回今日复习失败');if(app.loadLocalStorage('${sessionKey}'))throw new Error('学习卡流程后会话快照未清理');return 'PASS'})()`);
  console.log("PASS 知识点学习：答题反馈入口、看对照、Esc 回原题、小票行动区与返回");

  for (const tab of ["notebook", "review", "vault"]) {
    openTab(tab);
    assertRuntime(`${tab} 浅色`);
    if (tab !== "vault") {
      evaluate(`(()=>{const r=${ACTIVE_ROOT};const txt=r.innerText||'';const bad=['#^','qid::','^nb-','📅','q12-0'].find(k=>txt.includes(k));if(bad)throw new Error('${tab}: 界面残留底层标记 '+bad);return 'PASS'})()`);
      console.log(`PASS ${tab} 界面无底层标记`);
    }
    if (["review", "vault"].includes(tab)) screenshot(`${tab}-light.png`);
  }

  // 学习分析只保留成效、诊断和行动，趋势图承担时间变化，避免重复的热力图。
  openTab("review");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(!r.querySelector('.mn-analysis-canvas'))throw new Error('学习分析缺少按天折线图');if(!r.querySelector('.mn-analysis-tag-card'))throw new Error('学习分析缺少知识点诊断');if(!r.querySelector('.mn-analysis-action-card'))throw new Error('学习分析缺少复习行动');if(r.querySelector('.mn-pulse-card')||r.querySelector('.mn-day-detail-card')||r.querySelector('.mn-lane-row')||r.querySelector('.mn-curve-line')||r.querySelector('.mn-analysis-policy'))throw new Error('低价值热力图、泳道或策略模块仍在分析页');if(r.querySelector('table'))throw new Error('学习分析又退回表格');if(r.innerText.includes('错题队列'))throw new Error('优先处理卡片仍显示错题队列入口');if(r.querySelector('#mn-analysis-go-bank'))throw new Error('优先处理卡片仍保留错题队列按钮');if(r.querySelector('.mn-analysis-tag-card [data-manage-topics]')||r.querySelector('.mn-analysis-tag-footer'))throw new Error('管理知识点入口只应在题库，不应留在学习分析');if(r.querySelector('.mn-analysis-tag-bar')||r.querySelector('.mn-analysis-recent')||r.querySelector('.mn-analysis-sample'))throw new Error('分析页仍残留旧条形图或最近五次明细');for(const row of r.querySelectorAll('.mn-weak-row,.mn-analysis-action-row')){if(row.scrollHeight>row.clientHeight+2)throw new Error('学习分析列表行内容被高度裁切')}return 'PASS'})()`);
  console.log("PASS 学习分析只保留成效、诊断与行动");

  // 分析页的骨架对齐成效、诊断与行动，所有诊断模块跟随同一时间范围。
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const segs=[...r.querySelectorAll('.mn-overview-card .mn-card-head [data-analysis-range]')];if(segs.length!==3)throw new Error('区间控件不是 7/30/90 三段：'+segs.length);if(!segs.every(b=>b.classList.contains('mn-text-seg-btn')))throw new Error('区间控件应改为下划线页签');if(!segs.some(b=>b.classList.contains('is-active')))throw new Error('区间控件没有选中态');const metrics=[...r.querySelectorAll('.mn-overview-card .mn-card-head [data-trend]')];if(metrics.length!==3||!metrics.some(b=>b.classList.contains('is-active')))throw new Error('指标页签不是 3 个下划线页签');if(r.querySelector('.mn-trend-summary,.mn-chart-head'))throw new Error('趋势数值卡或图例标题仍在');if(r.querySelectorAll('.mn-kpi-card').length)throw new Error('作答统计不应再放 KPI 卡片');if(r.querySelector('[data-analysis-jump]'))throw new Error('分析页不应再有待优先处理 KPI');if(!r.querySelector('[data-analysis-tag-practice]'))throw new Error('薄弱知识点缺少直接练入口');if(!r.querySelector('[data-priority-practice]'))throw new Error('优先处理缺少直接练入口');if(r.querySelector('.mn-metric'))throw new Error('三个无意义的指标卡片仍在分析页');if(r.querySelector('.mn-pulse-card')||r.querySelector('.mn-day-detail-card'))throw new Error('低价值热力图或当天明细仍在分析页');if(!r.querySelector('.mn-analysis-tag-card'))throw new Error('缺少薄弱知识点诊断');if(!r.querySelector('.mn-analysis-action-card'))throw new Error('缺少下一步复习动作');if(r.innerText.includes('统计至'))throw new Error('分析页不应再显示统计截止日期文案');await new Promise(done=>setTimeout(done,900));const canvas=r.querySelector('.mn-analysis-canvas');if(!canvas)throw new Error('缺少作答统计折线图画布');if(canvas.width<100||canvas.height<100)throw new Error('折线图画布尺寸异常：'+canvas.width+'x'+canvas.height);const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let painted=0;for(let i=3;i<pixels.length;i+=4){if(pixels[i]>0)painted+=1}if(painted<100)throw new Error('折线图没有绘制内容');r.querySelector('[data-analysis-range="30"]').click();await new Promise(done=>setTimeout(done,900));if(!r.querySelector('[data-analysis-range="30"]').classList.contains('is-active'))throw new Error('切换区间没有更新选中态');const nextCanvas=r.querySelector('.mn-analysis-canvas');if(!nextCanvas||nextCanvas===canvas)throw new Error('切换区间没有重建折线图');const nextPixels=nextCanvas.getContext('2d').getImageData(0,0,nextCanvas.width,nextCanvas.height).data;let nextPainted=0;for(let i=3;i<nextPixels.length;i+=4){if(nextPixels[i]>0)nextPainted+=1}if(nextPainted<100)throw new Error('切换区间后折线图没有重绘');r.querySelector('[data-analysis-range="7"]')?.click();await new Promise(done=>setTimeout(done,900));return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    const view = app.workspace.getLeavesOfType('${pluginId}')[0].view;
    const state = view.state;
    const original = {questions: state.questions, cards: state.cards, paper_links: state.paper_links, attempts: state.attempts};
    const startReview = view.startReviewSubset;
    let selected;
    try {
      // 只检查交给开练入口的队列，避免测试新建或替换实际复习会话。
      view.startReviewSubset = items => { selected = items.map(item => item.qid); };
      const tags = Array.from({length: 11}, (_, i) => '测试/' + i);
      state.questions = Array.from({length: 7}, (_, i) => ({
        ...original.questions[0], qid: 'test-' + i, tags: i === 0 ? tags : ['测试/0'],
      }));
      state.cards = state.questions.map(({qid}, i) => ({
        ...original.cards[0], qid, is_leech: i < 6, status: 'due', in_notebook: true,
        schedule: {...original.cards[0].schedule, phase: i < 6 ? 'wrong_review' : 'right_consolidate', lapses: i, due_date: '2020-01-01'},
      }));
      state.paper_links = state.questions.map(({qid}) => ({...original.paper_links[0], qid}));
      state.attempts = [{qid: 'test-0', timestamp: new Date().toISOString(), is_correct: false}];
      for (const days of [90, 30, 7]) {
        root.querySelector('[data-analysis-range="' + days + '"]').click();
        const datasets = view.analysisChart.data.datasets;
        const [daily] = datasets;
        if (datasets.length !== 1 || daily.data.length !== days || daily.data.at(-1) !== 1) {
          throw new Error('区间作答趋势数据错误');
        }
        root.querySelector('[data-trend="wrong"]').click();
        if (!root.querySelector('[data-trend="wrong"]').classList.contains('is-active') || root.querySelector('[data-trend="total"]').classList.contains('is-active')) {
          throw new Error('切换指标未更新下划线页签选中态');
        }
        const [wrong] = view.analysisChart.data.datasets;
        if (wrong.label !== '每日答错' || wrong.data.at(-1) !== 1) throw new Error('答错趋势错误');
        root.querySelector('[data-trend="accuracy"]').click();
        const description = root.querySelector('#' + root.querySelector('.mn-analysis-canvas').getAttribute('aria-describedby'));
        if (!description?.textContent.includes('近 ' + days + ' 天正确率0%') || description.textContent.includes('上期')) {
          throw new Error('正确率摘要应同步区间，缺少上期记录时跳过比较');
        }
        const [rate] = view.analysisChart.data.datasets;
        if (rate.data.at(-1) !== 0 || rate.data.at(-2) !== null) throw new Error('正确率应区分答错和未作答');
        root.querySelector('[data-trend="total"]').click();
      }
      // 薄弱知识点：自适应分页、排序菜单、搜索与折线日期点联动。
      const weakCard = root.querySelector('.mn-analysis-tag-card');
      const weakSize = 10;
      const branchCount = tags.length + 1;
      if (root.querySelectorAll('.mn-weak-row').length !== Math.min(weakSize, branchCount)) throw new Error('薄弱首屏条数未按固定每页 10 条裁切');
      if (branchCount <= weakSize && weakCard.querySelector('[data-analysis-tag-page]')) throw new Error('薄弱单页不应出现分页条');
      const parentPractice = weakCard.querySelector('[data-analysis-tag-practice="测试"]');
      if (parentPractice?.textContent.trim() !== '练 7 题') throw new Error('父级练习未按题去重');
      parentPractice.click();
      if (selected?.length !== 7 || new Set(selected).size !== 7) throw new Error('父级待复习队列与题数不符');
      const chart = view.analysisChart;
      if (branchCount > weakSize) {
        const next = weakCard.querySelector('[data-analysis-tag-page="next"]');
        // 超过一页时 next 按钮必须存在，缺失说明分页自适应失效。
        if (!next) throw new Error('薄弱超过一页但分页 next 按钮不存在');
        weakCard.querySelector('[data-analysis-tag-page="next"]').click();
        if (!weakCard.querySelector('[data-analysis-tag-page="1"][aria-current="page"]')) throw new Error('薄弱分页未切到第 2 页');
        if (root.querySelectorAll('.mn-weak-row').length !== branchCount - weakSize) throw new Error('薄弱第 2 页条数错误');
        weakCard.querySelector('[data-analysis-tag-page="prev"]').click();
      }
      const sortToggle = weakCard.querySelector('[data-weak-sort-toggle]');
      const sortMenu = weakCard.querySelector('[data-weak-sort-menu]');
      if (!sortMenu.hidden) throw new Error('薄弱排序菜单默认应收起');
      sortToggle.click();
      if (sortMenu.hidden || sortToggle.getAttribute('aria-expanded') !== 'true' || !weakCard.classList.contains('is-dropdown-open')) {
        throw new Error('薄弱排序菜单未展开或未解除裁切');
      }
      weakCard.querySelector('[data-tag-metric="rate"]').click();
      if (sortToggle.textContent.trim() !== '按错误率' || !sortMenu.hidden || weakCard.classList.contains('is-dropdown-open') ||
          weakCard.querySelector('[data-tag-metric="rate"]').getAttribute('aria-checked') !== 'true') {
        throw new Error('薄弱排序切换按错误率失败');
      }
      sortToggle.click();
      weakCard.querySelector('[data-tag-metric="wrong"]').click();
      const searchRow = weakCard.querySelector('[data-analysis-search-row]');
      const searchToggle = weakCard.querySelector('[data-tag-search-toggle]');
      const input = weakCard.querySelector('[data-analysis-tag-search]');
      if (!searchRow.hidden) throw new Error('薄弱搜索框默认应收起');
      searchToggle.click();
      if (searchRow.hidden || searchToggle.getAttribute('aria-expanded') !== 'true' || !searchToggle.classList.contains('is-active')) {
        throw new Error('薄弱搜索图标未展开搜索框');
      }
      input.value = '/6';
      input.dispatchEvent(new Event('input'));
      if (view.analysisChart !== chart || !input.isConnected || root.querySelectorAll('.mn-weak-row').length !== 1 ||
          root.querySelector('.mn-weak-leaf')?.textContent !== '6') {
        throw new Error('薄弱搜索错误或重建了图表/输入框');
      }
      input.value = '';
      input.dispatchEvent(new Event('input'));
      if (root.querySelectorAll('.mn-weak-row').length !== Math.min(10, branchCount)) throw new Error('清空薄弱搜索未恢复列表');
      input.value = '__none__';
      input.dispatchEvent(new Event('input'));
      if (!root.querySelector('.mn-analysis-tag-card .mn-side-empty')?.textContent.includes('没有匹配')) throw new Error('薄弱搜索无结果缺少空状态');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (!searchRow.hidden || searchToggle.getAttribute('aria-expanded') !== 'false' || input.value !== '') throw new Error('Esc 未收起薄弱搜索或未清空关键词');
      if (root.querySelectorAll('.mn-weak-row').length !== Math.min(10, branchCount)) throw new Error('Esc 收起后薄弱列表未恢复');
      const clickChartPoint = async () => {
        const current = view.analysisChart;
        const meta = current.getDatasetMeta(0);
        const point = meta.data[meta.data.length - 1];
        const rect = current.canvas.getBoundingClientRect();
        // 点最后一个日期整列底部的日期标签区域，验证不靠圆点命中也能联动。
        const x = rect.left + point.x * rect.width / current.canvas.width;
        const y = rect.top + (current.canvas.height - 4) * rect.height / current.canvas.height;
        current.canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
        await new Promise(done => setTimeout(done, 140));
      };
      if (root.querySelector('.mn-day-tag')) throw new Error('未点日期前不应出现日标签');
      await clickChartPoint();
      const dayTag = root.querySelector('.mn-analysis-tag-card .mn-day-tag');
      if (!dayTag || !dayTag.textContent.trim() || !root.querySelector('.mn-analysis-tag-card .mn-card-head').textContent.includes(dayTag.textContent.trim())) {
        throw new Error('点折线日期点未切换当日薄弱口径');
      }
      dayTag.click();
      if (root.querySelector('.mn-day-tag') || !root.querySelector('.mn-analysis-tag-card .mn-card-head').textContent.includes('近 7 天')) {
        throw new Error('清除日标签未恢复区间口径');
      }
      root.querySelector('[data-analysis-range="30"]').click();
      await new Promise(done => setTimeout(done, 900));
      await clickChartPoint();
      if (!root.querySelector('.mn-day-tag')) throw new Error('近 30 天日期点应可联动当日薄弱');
      root.querySelector('[data-clear-analysis-day]').click();
      if (root.querySelector('.mn-day-tag')) throw new Error('近 30 天日标签未清除');
      root.querySelector('[data-analysis-range="90"]').click();
      await new Promise(done => setTimeout(done, 900));
      await clickChartPoint();
      if (root.querySelector('.mn-day-tag') || view.selectedDay) throw new Error('近 90 天日期点不应联动');
      root.querySelector('[data-analysis-range="7"]').click();
      await new Promise(done => setTimeout(done, 900));
      const weakPractice = root.querySelector('.mn-analysis-tag-card .mn-weak-practice');
      if (!weakPractice) throw new Error('薄弱知识点缺少直接练入口');
      const weakCount = Number((weakPractice.textContent.match(/([0-9]+)/) || [])[1]);
      selected = null;
      weakPractice.click();
      if (selected?.length !== weakCount) throw new Error('练 N 题与开练队列数量不一致');
      const leechTab = root.querySelector('[data-priority-tab="leech"]');
      const returnedTab = root.querySelector('[data-priority-tab="returned"]');
      if (!leechTab?.textContent.includes('累计答错') || !returnedTab?.textContent.includes('巩固到期')) throw new Error('优先复习页签不是累计答错/巩固到期');
      if (leechTab.getAttribute('data-tip') !== '累计答错达到阈值的题' || returnedTab.getAttribute('data-tip') !== '巩固中且到期该复习的题') {
        throw new Error('优先复习页签缺少规则说明浮层');
      }
      leechTab.click();
      const priorityCard = root.querySelector('.mn-analysis-action-card');
      if (root.querySelectorAll('[data-analysis-item]').length !== Math.min(10, 6)) throw new Error('优先复习首屏条数未按固定每页 10 条裁切');
      if (priorityCard.querySelector('[data-priority-page="next"]')) throw new Error('优先复习不足一页时不应出现翻页按钮');
      const priorityRow = root.querySelector('[data-analysis-item]');
      const rowQid = priorityRow?.dataset.analysisItem;
      if (!rowQid) throw new Error('优先复习缺少题目行');
      selected = null;
      priorityRow.click();
      if (selected?.length !== 1 || selected[0] !== rowQid) throw new Error('点优先复习题目应直接进入该题作答');
      selected = null;
      root.querySelector('[data-priority-practice]').click();
      if (selected.join() !== 'test-5,test-4,test-3,test-2,test-1,test-0') throw new Error('跨页练习题目或顺序错误');
      const order = priorityCard.querySelector('.mn-card-head-sub');
      if (!order.textContent.includes('答错次数')) throw new Error('缺少多次答错的排序依据');
      root.querySelector('[data-priority-tab="returned"]').click();
      if (!priorityCard.querySelector('.mn-card-head-sub').textContent.includes('到期')) throw new Error('巩固到期的排序依据未更新');
      selected = null;
      root.querySelector('[data-priority-practice]').click();
      if (selected.join() !== 'test-6') throw new Error('巩固到期练习队列错误');
      root.querySelector('[data-priority-tab="leech"]').click();
      // 按答错次数与按错误率会排出不同顺序：语法/时态答错 2 次但错误率 25%，词汇/时态答错 1 次但错误率 100%。
      const timestamp = new Date().toISOString();
      state.questions[0].tags = ['语法/时态'];
      state.questions[1].tags = ['语法/时态'];
      state.questions[5].tags = ['词汇/时态'];
      state.attempts = [
        ...[false, false, true, true, true, true, true, true].map(is_correct => ({ qid: 'test-0', timestamp, is_correct })),
        { qid: 'test-5', timestamp, is_correct: false },
      ];
      view.renderAnalysis(false);
      const ensureMetric = metric => {
        const toggle = root.querySelector('[data-weak-sort-toggle]');
        if (toggle.textContent.trim() === (metric === 'rate' ? '按错误率' : '按答错次数')) return;
        toggle.click();
        root.querySelector('[data-tag-metric="' + metric + '"]').click();
      };
      ensureMetric('wrong');
      let top = root.querySelector('.mn-weak-row');
      if (!top || top.querySelector('.mn-weak-topic').title !== '语法' || !top.querySelector('.mn-weak-rate').textContent.includes('25%')) {
        throw new Error('按答错次数排序或错误率统计错误');
      }
      ensureMetric('rate');
      top = root.querySelector('.mn-weak-row');
      if (!top || top.querySelector('.mn-weak-topic').title !== '词汇' || !top.querySelector('.mn-weak-rate').textContent.includes('100%')) {
        throw new Error('切换按错误率未重排');
      }
      ensureMetric('wrong');
      if (root.querySelector('.mn-analysis-recent')) throw new Error('优先复习不应再显示最近五次明细');
      state.cards = state.cards.filter(card => !card.is_leech);
      view.renderAnalysis(false);
      if (!root.querySelector('[data-priority-tab="returned"][aria-pressed="true"]')) throw new Error('只有巩固题时应直接展示可复习的题目');
      state.cards = [];
      view.renderAnalysis(false);
      if (!root.querySelector('[data-priority-practice]').disabled || [...root.querySelectorAll('.mn-analysis-tag-card .mn-weak-practice')].some(button => !button.disabled)) {
        throw new Error('无待练题目时应禁用练习按钮');
      }
      state.attempts = [];
      view.renderAnalysis(false);
      if (!root.querySelector('.mn-analysis-tag-card .mn-side-empty')?.textContent.includes('暂无已分类的错题') ||
          !root.querySelector('[data-analysis-search-row]').hidden || root.querySelector('.mn-analysis-tag-card [data-manage-topics]')) {
        throw new Error('薄弱空列表状态或入口收口异常');
      }
      if (view.analysisChart || root.querySelector('canvas,.mn-trend-summary') || !root.querySelector('.mn-chart-empty [data-analysis-home]')) throw new Error('空态异常');
    } finally {
      view.startReviewSubset = startReview;
      Object.assign(state, original);
      view.renderAnalysis(false);
    }
    return 'PASS';
  })()`);
  console.log("PASS 7/30/90 天、知识点排序与搜索、分组翻页与开练队列、空态");
  openTab("notebook");
  evaluate(`(()=>{${ACTIVE_ROOT}.querySelector('[data-manage-topics]').click();return 'opened'})()`);
  paint();
  screenshot("topic-manager-light.png");
  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    const manager = document.querySelector('.mn-topic-manager');
    if (!manager || !manager.querySelector('[data-topic="未分类"]')) throw new Error('缺少未分类入口');
    if (manager.querySelector('[data-practice-topic],.mn-topic-item input') || /历史错误率|待复习/.test(manager.innerText)) throw new Error('管理页混入复习信息或默认多选');
    if (!manager.querySelector('[data-topic-ai]') || manager.querySelector('.mn-topic-batch').getClientRects().length) throw new Error('AI 分类或默认批量操作状态错误');
    const paper = manager.querySelector('.mn-topic-paper');
    if (!paper?.open || !paper.querySelector('.mn-topic-question')) throw new Error('题目未按卷分组');
    paper.querySelector('summary').click();
    if (paper.open) throw new Error('试卷无法折叠');
    paper.querySelector('summary').click();
    const shell = manager.closest('.modal');
    const originalWidth = shell.style.width;
    shell.style.width = '390px';
    const directory = manager.querySelector('[data-topic-directory]');
    if (!directory.getClientRects().length || manager.querySelector('.mn-topic-nav').getClientRects().length) throw new Error('窄屏未收起目录');
    directory.click();
    if (!manager.querySelector('.mn-topic-nav').getClientRects().length || manager.querySelector('.mn-topic-questions').getClientRects().length) throw new Error('窄屏目录未切换');
    manager.querySelector('[data-topic="英语/语法/现在完成时"]').click();
    if (directory.getAttribute('aria-expanded') !== 'false' || !manager.querySelector('.mn-topic-questions').getClientRects().length) throw new Error('选中知识点未返回题目');
    for (const element of manager.querySelectorAll('.mn-topic-heading,.mn-app-modal-title-row,.mn-topic-list')) {
      if (element.scrollWidth > element.clientWidth + 1) throw new Error('窄屏横向溢出：' + element.className);
    }
    shell.style.width = originalWidth;
    for (const path of ['未分类', '英语/语法']) {
      manager.querySelector('[data-topic="' + path + '"]').click();
      if (manager.querySelector('[data-topic-learn],[data-topic-note]')) throw new Error('上级或未分类不应显示学习入口');
    }
    manager.querySelector('[data-topic="英语/语法/现在完成时"]').click();
    if (!manager.querySelector('[data-topic-menu]') || manager.querySelector('[data-topic-note]') || manager.querySelectorAll('[data-topic-learn]').length !== 1 || manager.querySelector('[data-topic-learn]').textContent.trim() !== '笔记') {
      throw new Error('管理页学习与笔记未合并为单入口');
    }
    if (manager.querySelector('.mn-topic-pager .mn-pager')) throw new Error('单页不应出现分页条');
    manager.querySelector('[data-topic-multi]').click();
    manager.querySelector('.mn-topic-item input').click();
    if (manager.querySelector('[data-unlink]').disabled || manager.querySelector('[data-topic-learn]').getClientRects().length) throw new Error('多选应切换为批量操作');
    manager.querySelector('[data-topic-multi]').click();
    manager.querySelector('[data-topic-learn]').click();
    await new Promise((resolve) => setTimeout(resolve, 350));
    const learning = manager.querySelector('.mn-learn-embedded');
    if (!learning || learning.querySelector('.mn-learn-anchor,.mn-learn-explain-fold') || !learning.querySelector('.mn-learn-notes')) throw new Error('管理学习卡应展示笔记和对照，不带焦点题');
    const related = learning.querySelector('[data-learn-related]');
    related.click();
    const compare = learning.querySelector('[data-learn-compare-toggle]');
    compare.focus();
    const scroll = learning.querySelector('.mn-app-modal-body').scrollTop;
    compare.click();
    if (!document.activeElement.matches('[data-learn-compare-toggle][aria-expanded=true]') || learning.querySelector('.mn-app-modal-body').scrollTop !== scroll) throw new Error('展开对照丢失焦点或滚动位置');
    if (learning.querySelector('[data-learn-return]')?.textContent !== '返回知识点管理') throw new Error('嵌入式学习卡返回文案错误');
    learning.querySelector('[data-learn-return]').click();
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (manager.querySelector('.mn-learn-embedded') || !manager.querySelector('.mn-topic-list')) throw new Error('嵌入式学习卡返回后未恢复知识点管理');
    manager.querySelector('[data-topic-learn]').click();
    await new Promise(resolve => setTimeout(resolve, 350));
    manager.querySelector('#mn-learn-title').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise(resolve => setTimeout(resolve, 350));
    if (!manager.isConnected || manager.querySelector('.mn-learn-embedded') || document.activeElement !== manager.querySelector('[data-topic-learn]')) {
      throw new Error('Esc 应只关闭学习卡，并聚焦原管理页的学习按钮');
    }
    manager.querySelector('[data-topic=""]').click();
    manager.querySelector('[data-topic-multi]').click();
    const select = manager.querySelector('[data-select-all]');
    manager.querySelector('.mn-topic-item input').click();
    if (!select.indeterminate || select.checked) throw new Error('部分勾选未展示半选态');
    select.click();
    if (!select.checked || manager.querySelector('[data-link]').disabled || manager.querySelector('[data-unlink]')) throw new Error('批量操作范围异常');
    manager.querySelector('[data-topic-multi]').click();
    manager.querySelector('.mn-topic-question').click();
    const editor = document.querySelector('.mn-topic-editor');
    if (!editor.querySelector('[data-add-topic]') || editor.querySelector('[data-causes]')) throw new Error('单题编辑混入逐次错因');
    editor.querySelector('[data-cancel]').click();
    manager.mnModal.close();
    const closeStart = Date.now();
    while (document.querySelector('.mn-topic-manager') && Date.now() - closeStart < 3000) {
      await new Promise(done => setTimeout(done, 100));
    }
    if (document.querySelector('.mn-topic-manager') || !root.querySelector('.mn-library-top')) throw new Error('关闭管理后未回到题库');
    return 'PASS';
  })()`);
  console.log("PASS 知识点管理、批量选择与单题编辑入口");
  openTab("review");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};if(!r.querySelector('.mn-analysis-tag-card')||!r.querySelector('.mn-analysis-action-card')||!r.querySelector('.mn-analysis-canvas'))throw new Error('返回学习分析失败');return 'PASS'})()`);
  console.log("PASS 学习分析骨架含统一区间、成效指标、诊断与行动");
  screenshot("review-light.png");

  // 今日复习合并原错题队列，分析页提供诊断入口。
  openTab("home");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const txt=r.innerText||'';if(/本轮概览|最近轮次|轮次完成记录/.test(txt))throw new Error('今日复习仍混入轮次与概览');const tabs=[...r.querySelectorAll('[data-bank-tab]')];if(tabs.length!==5)throw new Error('今日复习的 5 个状态页签丢失');if(!tabs.some(tab=>tab.classList.contains('is-active')))throw new Error('今日复习没有选中的状态页签');if(!r.querySelector('.mn-header-actions [data-home-primary]')||!r.querySelector('[data-filter-anchor="mn-home-filter"]'))throw new Error('今日复习缺少顶栏开始复习或筛选入口');if(!r.querySelector('.mn-bank-row'))throw new Error('今日复习列表为空');return 'PASS'})()`);
  console.log("PASS 今日复习合并错题队列");

  evaluate(`(async()=>{const r=${ACTIVE_ROOT};let view;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')view=candidate.view});const archive=r.querySelector('.mn-bank-row [data-card-archive]');if(!archive)throw new Error('今日复习缺少归档入口');const qid=archive.getAttribute('data-card-archive');const before=view?.state.cards.find((card)=>card.qid===qid);if(!before)throw new Error('归档目标卡片不存在');archive.click();await new Promise(done=>setTimeout(done,450));const archived=view?.state.cards.find((card)=>card.qid===qid);if(!archived||archived.status!=='archived'||archived.in_notebook!==false||!archived.archived_at)throw new Error('复习卡没有写入归档状态');r.querySelector('[data-bank-tab="archived"]').click();await new Promise(done=>setTimeout(done,250));const restore=r.querySelector('.mn-bank-row [data-card-restore]');if(!restore||restore.getAttribute('data-card-restore')!==qid)throw new Error('已归档列表缺少对应恢复入口');restore.click();await new Promise(done=>setTimeout(done,450));const restored=view?.state.cards.find((card)=>card.qid===qid);if(!restored||restored.status==='archived'||restored.archived_at!==null)throw new Error('复习卡没有恢复出归档集合');return 'PASS'})()`);
  console.log("PASS 复习卡归档、恢复与已归档集合贯通");
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};r.querySelector('[data-bank-tab="review"]').click();await new Promise(done=>setTimeout(done,200));if(!r.querySelector('.mn-bank-row'))throw new Error('恢复后默认待复习队列为空');return 'PASS'})()`);

  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const detail=[...r.querySelectorAll('[data-question-detail]')].find((item)=>Number(item.getAttribute('data-question-link-count')||0)>1);if(!detail)throw new Error('错题库缺少跨卷题目详情入口');detail.click();const modal=document.querySelector('.mn-question-detail');if(!modal)throw new Error('题目详情弹窗未打开');if(!modal.querySelector('[data-detail-practice]'))throw new Error('题目详情缺少练这题按钮');const papers=modal.querySelectorAll('[data-detail-jump]');if(papers.length<2)throw new Error('跨卷题目没有展示全部关联卷子：'+papers.length);const target=papers[1].getAttribute('data-detail-jump');if(!target)throw new Error('关联卷子缺少跳转标识');papers[1].click();const start=Date.now();let notebookLeaf;while(Date.now()-start<3000){app.workspace.iterateAllLeaves((leaf)=>{if(leaf.view?.getViewType?.()==='${pluginId}')notebookLeaf=leaf});if(notebookLeaf)app.workspace.setActiveLeaf(notebookLeaf,{focus:true});if(document.querySelector('.mn-root [data-scope]')?.textContent.trim()&&!document.querySelector('.mn-root .mn-library-bar'))break;await new Promise(done=>setTimeout(done,100))}const rootNow=document.querySelector('.mn-root');let viewNow;app.workspace.iterateAllLeaves((leaf)=>{if(leaf.view?.getViewType?.()==='${pluginId}')viewNow=leaf.view});const actual=rootNow?.querySelector('[data-scope]')?.textContent.trim();if(viewNow?.activeTab!=='notebook'||viewNow?.selectedPaperId!==target||!actual||!rootNow?.querySelector('.mn-library-bar'))throw new Error('题目详情没有回到卷子视图：target='+target+',actual='+actual+',tab='+viewNow?.activeTab+',selected='+viewNow?.selectedPaperId+',bar='+Boolean(rootNow?.querySelector('.mn-library-bar')));return 'PASS'})()`);
  console.log("PASS 错题详情展示跨卷关系并可跳转");

  const notebookMd = readFileSync(join(root, "obsidian-sample-vault/04-项目/英语/试卷/英语周测-第12周-错题本.md"), "utf8");
  for (const marker of ["qid::", "[lapses::", "📅", "stem::", "type::"]) {
    if (notebookMd.includes(marker)) throw new Error(`随卷错题本 Markdown 残留标记 ${marker}`);
  }
  if (!notebookMd.includes("Q3 拼写 environment")) throw new Error("随卷错题本缺少题目锚点");
  if (!notebookMd.includes('paper_id: "paper-w12"')) throw new Error("随卷错题本归属错误");
  if (!notebookMd.includes("mistake-notebook-review") || !notebookMd.includes("^nb-")) throw new Error("随卷错题本缺少隐藏唯一标识");
  for (const template of ["原卷模板.md", "随卷错题本模板.md"]) {
    readFileSync(join(root, "obsidian-sample-vault/07-模板/错题本", template), "utf8");
  }
  console.log("PASS 随卷错题本 Markdown 无底层标记且模板可读");

  // S4 手动已掌握：确认后移出待复习并不再安排复习，不写判分流水。
  openTab("home");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};let view;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')view=candidate.view});r.querySelector('[data-home-primary]').click();const session=r.querySelector('.mn-review-session');if(!session)throw new Error('手动已掌握前无法开始复习');const item=view?.currentReviewSessionItem?.();if(!item?.qid)throw new Error('手动已掌握前无法确定当前题');window.__mnMasterQid=item.qid;const master=session.querySelector('[data-session-master]');if(!master)throw new Error('作答前操作区缺少已掌握按钮');master.click();const modal=document.querySelector('.mn-confirm-modal');if(!modal||modal.querySelector('h2')?.textContent!=='标记为已掌握？')throw new Error('手动已掌握缺少确认弹窗');modal.querySelector('[data-confirm]').click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 500));
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};let view;app.workspace.iterateAllLeaves((candidate)=>{if(candidate.view?.getViewType?.()==='${pluginId}')view=candidate.view});const qid=window.__mnMasterQid;const card=view?.state.cards.find((entry)=>entry.qid===qid);if(!card||card.status!=='mastered'||card.in_notebook!==false||card.schedule.remaining_appearances!==0||!card.mastered_at)throw new Error('手动已掌握没有正确写入卡片状态：'+qid);const modal=document.querySelector('.mn-confirm-modal');if(modal)throw new Error('确认弹窗未关闭');if(r.querySelector('.mn-review-session')){r.querySelector('[data-session-finish]').click();await new Promise(done=>setTimeout(done,400))}if(!r.querySelector('.mn-review-summary'))throw new Error('手动已掌握后结束未进入汇总');const txt=r.querySelector('.mn-review-summary')?.textContent||'';if(!txt.includes('已掌握'))throw new Error('汇总未统计已掌握');r.querySelector('[data-summary-home]')?.click();if(r.querySelectorAll('.mn-bank-row').length){const ids=[...r.querySelectorAll('[data-question-detail]')].map((el)=>el.getAttribute('data-question-detail'));if(ids.includes(qid))throw new Error('手动已掌握题仍留在今日复习默认列表：'+qid)}return 'PASS'})()`);
  console.log("PASS 手动已掌握确认、状态写入与移出今日复习");

  openTab("notebook");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const top=r.querySelector('.mn-library-top');const head=top?.querySelector('.mn-library-page-head');if(!top||!head||head.querySelector('h1')||head.textContent.trim())throw new Error('题库页仍重复显示页名标题');if(!head.querySelector('[data-new-question]'))throw new Error('新增题目入口丢失');return 'PASS'})()`);
  console.log("PASS 题库页无重复页名标题");
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};const trigger=r.querySelector('[data-scope]');if(!trigger)throw new Error('卷子视图缺少范围选择器');trigger.click();await new Promise(done=>setTimeout(done,250));const option=[...document.querySelectorAll('.prompt .suggestion-item')].find(item=>item.textContent.includes('第12周'));if(!option)throw new Error('范围选择器缺少目标卷子');option.click();return 'PASS'})()`);
  await new Promise((resolve) => setTimeout(resolve, 220));
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const active=r.querySelector('[data-scope]');if(!active||!active.textContent.includes('第12周'))throw new Error('卷子范围切换未生效');for(const btn of r.querySelectorAll('.mn-library-row button')){if(btn.textContent.trim()&&!btn.classList.contains('mn-question-link'))throw new Error('题库行仍残留文字操作');if(!btn.classList.contains('mn-question-link')&&!btn.getAttribute('aria-label'))throw new Error('题库行图标按钮缺少 aria-label')}if(r.querySelector('.mn-question-heading .mn-question-state'))throw new Error('题目卡片仍显示还需答对次数');if(!r.querySelector('.mn-library-row'))throw new Error('单卷题库列表为空');return 'PASS'})()`);
  console.log("PASS 卷子下拉列表与图标按钮");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const rows=r.querySelectorAll('.mn-library-row');if(rows.length!==3)throw new Error('单卷题库应保留全部题目');const row=rows[2];const info=row?.querySelector('.mn-library-info');if(!row?.querySelector('.mn-question-link')||!info?.textContent.includes('第 3 题'))throw new Error('题库行缺少题干与卷内序号');return 'PASS'})()`);
  console.log("PASS 已消除题目可跳转原卷");
  screenshot("notebook-light.png");
  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    const find = selector => root.querySelector(selector);
    const click = selector => find(selector).click();
    const rowCount = () => root.querySelectorAll('.mn-library-row').length;
    const notebookCount = () => Number(find('.mn-text-seg-count').textContent);
    const rowTop = () => find('.mn-library-row').getBoundingClientRect().top;
    const top = rowTop();
    if (find('.mn-library-bulk')) throw new Error('未选择时批量条不应出现');
    click('.mn-library-row input');
    if (!find('[data-all]').indeterminate || !find('[data-batch-manual]') || rowTop() !== top) throw new Error('批量条顶动列表或半选失败');
    click('[data-all]');
    if (!find('[data-all]').checked || !find('[data-practice]').textContent.includes('3 题')) throw new Error('筛选内全选数量不对');
    click('[data-batch-cancel]');
    click('[data-search-toggle]');
    const input = find('[data-lib-query]');
    if (!input.getClientRects().length || input !== document.activeElement) throw new Error('题库搜索未展开聚焦');
    input.value = 'Japanese';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (rowCount() !== 1 || notebookCount() !== 0) throw new Error('搜索结果与错题角标不同步');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    if (!input.getClientRects().length || input.value !== 'Japanese' || find('[data-filter-count]').textContent.trim()) throw new Error('搜索词失焦后不可见或混入筛选计数');
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (input.value || input.getClientRects().length || rowCount() !== 3) throw new Error('Esc 未清空收起搜索');
    click('[data-filter-toggle]');
    click('[data-lib-filter=notebook]');
    if (find('[data-lib-point="英语/语法"] .mn-pop-count').textContent !== '1' || find('[data-lib-point="英语/词汇"] .mn-pop-count').textContent !== '0') throw new Error('知识点计数没有应用状态');
    click('[data-lib-point="英语/词汇"]');
    if (find('[data-lib-filter=all] .mn-pop-count').textContent !== '2' || notebookCount() !== 0 || rowCount()) throw new Error('状态计数没有应用知识点');
    click('[data-filter-done]');
    if (document.activeElement !== find('[data-filter-toggle]') || find('[data-filter-count]').textContent.trim() !== '2') throw new Error('完成筛选未恢复焦点或筛选数不对');
    click('[data-library-view=notebook]');
    if (!find('.mn-empty') || !find('[data-lib-reset]')) throw new Error('错题空态不能清除筛选');
    click('[data-lib-reset]');
    if (rowCount() || root.querySelectorAll('.mn-library-answer-card').length !== 1 || notebookCount() !== 1) throw new Error('单卷只应有一道错题');
    const head = '.mn-library-answer-card [data-card-head]';
    click(head);
    await new Promise(done => setTimeout(done, 550));
    if (find(head).getAttribute('aria-expanded') !== 'false') throw new Error('重排后丢失折叠状态');
    find(head).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise(done => setTimeout(done, 550));
    if (find(head).getAttribute('aria-expanded') !== 'true' || !find('[data-lib-submit]').disabled) throw new Error('展开作答卡或空提交守卫异常');
    return 'PASS';
  })()`);
  console.log('PASS 题库批量选择、搜索、交集计数、空态恢复、卡片折叠');
  assertRuntime('单卷错题作答');
  screenshot('notebook-answer-light.png');
  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    const view = app.workspace.getLeavesOfType('${pluginId}')[0].view;
    const before = view.state.attempts.length;
    const find = selector => root.querySelector(selector);
    const click = selector => find(selector).click();
    click('[data-lib-answer="q12-01"][value="C"]');
    const submit = find('[data-lib-submit]');
    if (submit.disabled) throw new Error('实际选择后提交按钮不可用');
    submit.click();
    submit.click();
    const start = Date.now();
    while (!find('.mn-session-feedback') && Date.now() - start < 4000) await new Promise(done => setTimeout(done, 80));
    const last = view.state.attempts.at(-1);
    if (!find('.mn-session-feedback')?.textContent.includes('答对了') || last.qid !== 'q12-01' || last.paper_id !== 'paper-w12' || !last.is_correct || view.state.attempts.length !== before + 1) throw new Error('作答反馈、卷子归属或防重复提交异常');
    const answers = [...root.querySelectorAll('.mn-feedback-compare .mn-feedback-block > strong')];
    if (answers.length !== 2 || answers.some(node => node.textContent !== 'C. has lived')) {
      throw new Error('错题作答缺少完整的选项对照');
    }
    if (find('.mn-text-seg-count').textContent !== '0' || find('[data-notebook-practice]')) throw new Error('已消除题仍加入练习');
    click('[data-lib-learn]');
    await new Promise(done => setTimeout(done, 220));
    const card = document.querySelector('.mn-learn');
    const feedback = card?.querySelector('.mn-learn-anchor')?.textContent;
    if (!feedback?.includes('has lived') || !feedback.includes('这次答对') || card.querySelector('[data-learn-return]').textContent !== '继续作答') throw new Error('错题反馈未以本次作答接入学习卡');
    card.querySelector('[data-learn-return]').click();
    await new Promise(done => setTimeout(done, 350));
    click('[data-library-view=list]');
    if (root.querySelectorAll('.mn-library-row').length !== 3 || find('.mn-library-answer-card')) throw new Error('返回列表未恢复全部三题');
    click('[data-library-view=notebook]');
    if (!find('.mn-empty') || find('[data-lib-answer]')) throw new Error('再次进入仍残留已消除题');
    click('[data-library-view=list]');
    click('[data-detail]');
    document.querySelector('.mn-question-detail [data-detail-topic]').click();
    await new Promise(done => setTimeout(done, 300));
    if (!document.querySelector('.mn-learn-anchor')?.textContent.includes('上次答对')) throw new Error('详情学习卡未标记上次作答');
    document.querySelector('.mn-learn [data-learn-return]').click();
    return 'PASS';
  })()`);
  console.log('PASS 作答卡选项提交一次、反馈学习、列表恢复三题、已消除空态、详情学习');

  // 弹窗也是界面：字阶、溢出与禁用符号不能只在工作台里测。
  openTab("home");
  evaluate(`(()=>{const r=${ACTIVE_ROOT};const trigger=r.querySelector('[data-history]');if(!trigger)throw new Error('缺少作答时间线入口');trigger.click();const modal=document.querySelector('.mn-modal');if(!modal)throw new Error('作答时间线弹窗未打开');if(!modal.querySelectorAll('tbody tr').length)throw new Error('作答时间线没有流水行');const allowed=new Set(['12px','14px','16px','18px']);const bad=[...modal.querySelectorAll('*')].map(e=>getComputedStyle(e).fontSize).filter(v=>!allowed.has(v));if(bad.length)throw new Error('弹窗非法字阶 '+[...new Set(bad)].join(','));if(modal.scrollWidth>modal.clientWidth+1)throw new Error('弹窗横向溢出');if(/[·↔✓✗→]/.test(modal.textContent))throw new Error('弹窗文案含禁用符号');return 'PASS'})()`);
  console.log("PASS 作答时间线弹窗字阶与内容");
  screenshot("history-modal-light.png");
  evaluate(`(()=>{document.querySelector('.modal-header-button')?.click();if(document.querySelector('.mn-modal'))throw new Error('弹窗未关闭');return 'PASS'})()`);

  openTab("home");

  // 从界面选择真实存在、但没有已掌握题目的知识点，验证空状态与清空筛选恢复。
  evaluate(`(() => {
    const root = ${ACTIVE_ROOT};
    root.querySelector('[data-bank-tab="mastered"]').click();
    const toggle = () => root.querySelector('[data-filter-anchor="mn-home-filter"] [data-filter-toggle]');
    const pop = () => root.querySelector('[data-filter-anchor="mn-home-filter"] [data-filter-pop]');
    toggle().click();
    const tags = [...pop().querySelectorAll('[data-home-point]')].map(button => button.dataset.homePoint).filter(Boolean);
    if (!tags.length) throw new Error('筛选弹层缺少知识点');
    let emptyWithTag = false;
    for (const tag of tags) {
      if (pop().hidden) toggle().click();
      const option = [...pop().querySelectorAll('[data-home-point]')].find(button => button.dataset.homePoint === tag);
      if (!option) continue;
      option.click();
      if (!root.querySelectorAll('.mn-bank-row').length && root.querySelector('.mn-bank-list .mn-empty')) {
        emptyWithTag = true;
        break;
      }
    }
    if (!emptyWithTag) throw new Error('筛选无结果时缺少空状态');
    const emptyText = root.querySelector('.mn-bank-list .mn-empty')?.textContent || '';
    if (!emptyText.includes('没有匹配的错题')) throw new Error('筛选无结果空状态文案不对：' + emptyText);
    const clear = root.querySelector('[data-home-search-clear]');
    if (!clear) throw new Error('筛选无结果缺少清空筛选入口');
    clear.click();
    toggle().click();
    if (pop().hidden) throw new Error('清空筛选后无法重新打开筛选弹层');
    const all = pop().querySelector('[data-home-point=""]');
    if (!all || all.getAttribute('aria-pressed') !== 'true') throw new Error('清空筛选未回到全部知识点');
    toggle().click();
    root.querySelector('[data-bank-tab="review"]').click();
    if (!root.querySelector('.mn-bank-row')) throw new Error('清除筛选后列表未恢复');
    return 'PASS';
  })()`);
  console.log("PASS 复盘库空状态与恢复");

  // MD / JSON 页的生成 Markdown 是插件产物，真机也要过一遍模板变量和隐藏唯一标识。
  openTab("vault");
  evaluate(`(async()=>{const r=${ACTIVE_ROOT};for(const mode of ['notebook','paper']){r.querySelector('[data-vault-mode='+mode+']').click();await new Promise(done=>setTimeout(done,180));const code=r.querySelector('.mn-code code')?.textContent||'';if(!code.trim())throw new Error(mode+' 预览为空');if(/[·↔✓✗→]/.test(code))throw new Error(mode+' 生成内容含禁用符号');if(/qid::|type::|stem::|\\[lapses::|📅/.test(code))throw new Error(mode+' 生成内容仍带旧式内联字段');if(mode==='notebook'&&!code.includes('## 待重做'))throw new Error('notebook 生成内容缺少模板章节');if(mode==='paper'&&!code.includes('题卷分离')&&!code.includes('# '))throw new Error('paper 生成内容缺少模板章节')}return 'PASS'})()`);
  console.log("PASS 生成的错题本与原卷 Markdown 章节与符号");

  openTab("notebook");
  assertContrast("浅色");
  // 只靠 CDP 模拟 prefers-color-scheme 时宿主不一定重新解析主题，直接切 app 主题更贴近用户真实操作。
  evaluate("(async()=>{app.changeTheme('obsidian');const start=Date.now();while(!document.body.classList.contains('theme-dark')&&Date.now()-start<8000){await new Promise(r=>setTimeout(r,120))}if(!document.body.classList.contains('theme-dark'))throw new Error('深色主题未实际生效');return 'PASS'})()");
  paint();
  assertRuntime("随卷错题本深色");
  assertContrast("深色");
  // 分析页的图形也要在深色下自洽：泳道点、柱图与文字都不能靠浅色底才成立。
  openTab("review");
  assertRuntime("学习分析深色");
  screenshot('review-dark.png', 'dark');
  openTab("notebook");
  screenshot("notebook-dark.png", "dark");

  obsidian("dev:cdp", "method=Emulation.setDeviceMetricsOverride", `params=${JSON.stringify({ width: 1024, height: 900, deviceScaleFactor: 1, mobile: false })}`);
  paint();
  assertRuntime("1024px 窄宽深色");
  screenshot("notebook-1024-dark.png", "dark");
  console.log("PASS 深色主题与 1024px 窄宽");

  evaluate(`(()=>{const r=${ACTIVE_ROOT};const bar=r.querySelector('.mn-library-bar');if(!bar)throw new Error('390px 检查缺少题库工具条');const original=r.style.width;r.style.width='390px';try{const barRect=bar.getBoundingClientRect();const children=[...bar.children].filter(el=>el.getBoundingClientRect().width>0);const overflow=children.some(el=>el.getBoundingClientRect().right>barRect.right+1);if(overflow||bar.scrollWidth>bar.clientWidth+1)throw new Error('390px 题库工具条横向溢出');if(bar.scrollHeight>bar.clientHeight+1)throw new Error('390px 题库工具条折行');return 'PASS'}finally{r.style.width=original}})()`);
  console.log("PASS 390px 题库工具条一行");

  // A–I 高风险回归：真实 Store 写盘、父级移动、稳定 ID 和路径保护必须在宿主里成立。
  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    let view;
    app.workspace.iterateAllLeaves((candidate) => {
      if (candidate.view?.getViewType?.() === '${pluginId}') view = candidate.view;
    });
    if (!view?.store) throw new Error('A-I 高风险回归：找不到错题本 Store');
    const store = view.store;
    const revision = store.stateRevision;
    await store.readTopicNote('英语/语法/现在完成时');
    if (store.stateRevision !== revision) throw new Error('读取知识点笔记不得触发业务数据版本变化');

    await store.createTopicNote('英语/语法', '# 语法\\n\\n来源：\\n\\n## 简介\\n\\n父级。\\n\\n## 要点\\n\\n## 说明与思考\\n');
    await store.createTopicNote('英语/语法/现在完成时', '# 现在完成时\\n\\n来源：\\n\\n## 简介\\n\\n子级。\\n\\n## 要点\\n\\n## 说明与思考\\n');
    const before = store.snapshot.knowledge.topics ?? [];
    const parentId = before.find(topic => topic.path === '英语/语法')?.id;
    const childId = before.find(topic => topic.path === '英语/语法/现在完成时')?.id;
    if (!parentId || !childId || parentId === childId) throw new Error('父/子知识点缺少稳定 topic_id');

    const ids = store.snapshot.knowledge.notes.filter(note => [parentId, childId].includes(note.topic_id));
    root.querySelector('[data-manage-topics]').click();
    const manager = document.querySelector('.mn-topic-manager');
    if (!manager || ids.length !== 2) throw new Error('父子笔记或管理页未就绪');
    manager.querySelector('[data-topic="英语/语法"]').click();
    manager.querySelector('[data-topic-menu]').click();
    await new Promise(resolve => setTimeout(resolve, 160));
    const rename = [...document.querySelectorAll('.menu-item')].find(item => item.textContent.includes('重命名或移动'));
    if (!rename) throw new Error('更多菜单缺少重命名或移动');
    rename.click();
    const editor = document.querySelector('.mn-topic-path');
    editor.querySelector('input').value = '英语/语法-新';
    editor.querySelector('[data-save]').click();
    const start = Date.now();
    while (editor.isConnected && Date.now() - start < 5000) await new Promise(resolve => setTimeout(resolve, 80));
    if (editor.isConnected) throw new Error('标准位置父子笔记被误拦：' + [...document.querySelectorAll('.notice')].map(item => item.textContent));
    const after = store.snapshot.knowledge.topics ?? [];
    const movedParent = after.find(topic => topic.id === parentId);
    const movedChild = after.find(topic => topic.id === childId);
    if (movedParent?.path !== '英语/语法-新' || movedParent?.status !== 'active') throw new Error('父节点移动未保留 topic_id');
    if (movedChild?.path !== '英语/语法-新/现在完成时' || movedChild?.status !== 'active') throw new Error('子节点被父级改名错误归档');
    const linked = await store.readTopicNote('英语/语法-新/现在完成时');
    if (linked.state !== 'ready' || linked.path !== '知识点/英语/语法-新/现在完成时.md') {
      throw new Error('父级移动后子笔记关联丢失：' + JSON.stringify(linked));
    }

    for (const note of ids) {
      const moved = store.snapshot.knowledge.notes.find(entry => entry.id === note.id && entry.topic_id === note.topic_id);
      if (!moved || moved.last_seen_path !== note.last_seen_path.replace('语法', '语法-新') || await app.vault.adapter.exists(note.last_seen_path)) throw new Error('改名丢失关联或遗留原文件');
    }
    manager.querySelector('[data-topic="英语/语法-新/现在完成时"]').click();
    manager.querySelector('[data-topic-learn]').click();
    await new Promise(resolve => setTimeout(resolve, 500));
    if (!manager.querySelector('.mn-learn-notes')?.textContent.includes('子级。')) throw new Error('改名后原管理页不能立即读取子笔记');
    manager.querySelector('[data-learn-return]').click();
    manager.mnModal.close();
    const closeStart = Date.now();
    while (document.querySelector('.mn-topic-manager') && Date.now() - closeStart < 3000) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return 'PASS';
  })()`);
  console.log("PASS A-I 高风险回归：换题版本、父级稳定 ID 与路径保护");

  evaluate(`(async () => {
    const view = app.workspace.getLeavesOfType('${pluginId}')[0].view;
    const root = view.contentEl;
    const wait = async selector => {
      const started = Date.now();
      while (!document.querySelector(selector)) {
        if (Date.now() - started > 5000) throw new Error('重练包等待超时：' + selector);
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      return document.querySelector(selector);
    };
    root.querySelector('[data-tab=notebook]').click();
    (await wait('[data-library-view=list]')).click();
    (await wait('[data-scope]')).click();
    (await wait('.suggestion-item [data-all-scope]')).closest('.suggestion-item').click();
    const initial = view.state.attempts.length;
    if (root.querySelector('[data-practice]')) throw new Error('未选题已出现练习按钮');
    const rows = () => Array.from(root.querySelectorAll('.mn-library-row'));
    const body = root.querySelector('.mn-body');
    const inner = root.querySelector('.mn-body-inner');
    const savedPadding = inner.style.paddingTop;
    const savedScroll = body.scrollTop;
    const state = view.state;
    const original = { questions: state.questions, paper_links: state.paper_links };
    try {
      const extra = Array.from({length: 11}, (_,i)=>({...original.questions[0],qid:'page-'+i,question_no:9000+i}));
      state.questions = original.questions.concat(extra);
      state.paper_links = original.paper_links.concat(extra.map((q,i)=>({...original.paper_links[0],qid:q.qid,order:9000+i})));
      view.renderLibrary();
      inner.style.paddingTop = window.innerHeight + 'px';
      view.library.relayout();
      rows()[0].querySelector('input[type=checkbox]').click();
      body.scrollTop = body.scrollHeight;
      await new Promise(resolve => setTimeout(resolve, 200));
      if (body.scrollTop <= savedScroll) throw new Error('未能向下滚动');
      if (!root.querySelector('[data-lib-page=next]:enabled')) throw new Error('无法翻到下一页');
      const lastRow = Number(rows().at(-1).dataset.row);
      root.querySelector('[data-lib-page=next]').click();
      await new Promise(resolve => setTimeout(resolve, 200));
      if (Number(rows()[0].dataset.row) !== lastRow + 1) throw new Error('分页序号不连续');
      rows()[0].querySelector('input[type=checkbox]').click();
      root.querySelector('[data-lib-page=prev]').click();
      await new Promise(resolve => setTimeout(resolve, 200));
      if (!rows()[0].querySelector('input[type=checkbox]').checked) throw new Error('翻回后首行勾选丢失');
      const practiceText = root.querySelector('[data-practice]').textContent;
      if (!practiceText.includes('2 题')) throw new Error('练习按钮未显示 2 题');
    } finally {
      root.querySelector('[data-batch-cancel]')?.click();
      inner.style.paddingTop = savedPadding;
      body.scrollTop = savedScroll;
      state.questions = original.questions;
      state.paper_links = original.paper_links;
      view.renderLibrary();
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    (await wait('[data-all]')).click();
    root.querySelector('[data-practice-pack]').click();
    const create = await wait('.mn-confirm-modal [data-confirm]');
    create.click();
    create.click();
    const packs = await view.store.listPracticePackages();
    if (packs.length !== 1 || packs[0].items.length < 3) throw new Error('重练包数量错误');
    const [pack] = packs;
    const student = await app.vault.adapter.read(pack.studentPath);
    const answers = await app.vault.adapter.read(pack.answerPath);
    if (student.includes('**答案：**') || !answers.includes('**答案：**')) throw new Error('学生卷未隔离答案');
    for (const text of [student, answers]) {
      const numbers = text.match(/^### P[0-9]+/gm);
      if (numbers.length !== pack.items.length || numbers.some((number, index) => number !== '### P' + String(index + 1).padStart(2, '0'))) throw new Error('重练题号不连续');
    }
    if (root.querySelector('[data-paper-marks]')) throw new Error('旧回填入口仍可见');
    (await wait('[data-generated] [data-start]')).click();
    const save = await wait('[data-navigation] [data-submit]');
    if (!save.disabled || root.querySelector('.mn-session-feedback, [data-session-judge]')) throw new Error('未答状态错误');
    const input = root.querySelector('[data-lib-answer]');
    if (input.type === 'radio') input.click();
    else {
      input.value = 'practice-input';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const draftValue = input.value;
    const controls = root.querySelector('[data-navigation]');
    const originalWidth = controls.style.width;
    try {
      controls.style.width = '298px';
      const numbers = controls.querySelectorAll('[data-number]');
      if (numbers.length !== pack.items.length) throw new Error('题号导航缺少选题');
      for (const group of controls.querySelectorAll('.mn-button-row')) {
        if (group.scrollWidth > group.clientWidth + 1) throw new Error('窄屏按钮或题号被截断');
      }
    } finally {
      controls.style.width = originalWidth;
    }
    if (root.querySelectorAll('[data-source-paper]').length !== 1
      || root.querySelector('[data-source-paper]').dataset.sourcePaper !== pack.items[0].paperId) throw new Error('本题原卷来源错误');
    if (root.querySelectorAll('[data-scope]').length !== 1) throw new Error('选卷器入口不唯一');
    root.querySelector('[data-scope]').click();
    (await wait('.suggestion-item [data-practice-scope]')).closest('.suggestion-item').click();
    await wait('[data-navigation]');
    if (root.querySelector('[data-lib-answer]:checked, input.mn-text-answer')?.value !== draftValue) throw new Error('重选当前卷丢失作答');
    root.querySelector('[data-discard]').click();
    const discardSave = await wait('.mn-confirm-modal [data-confirm]');
    await view.practice.refresh();
    discardSave.click();
    if (discardSave.isConnected) throw new Error('重读后旧确认按钮未关闭');
    if (root.querySelector('[data-lib-answer]:checked, input.mn-text-answer')?.value !== draftValue) throw new Error('重读后草稿丢失');
    const pendingRefresh = view.practice.refresh();
    root.querySelector('[data-discard]').click();
    const lateDiscard = document.querySelector('.mn-confirm-modal [data-confirm]');
    if (!lateDiscard) throw new Error('未打开放弃确认');
    await pendingRefresh;
    lateDiscard.click();
    if (lateDiscard.isConnected) throw new Error('重读后旧确认按钮未关闭');
    if (root.querySelector('[data-lib-answer]:checked, input.mn-text-answer')?.value !== draftValue) throw new Error('重读后草稿丢失');
    root.querySelector('[data-locate-source]').click();
    (await wait('.mn-confirm-modal [data-cancel]')).click();
    if (!root.querySelector('[data-navigation]')) throw new Error('取消离开后丢失作答视图');
    root.querySelector('[data-filter=ready]').click();
    root.querySelector('[data-locate-source]').click();
    (await wait('.mn-confirm-modal [data-confirm]')).click();
    const source = await wait('[data-notebook-qid] [data-detail]:focus');
    if (source.closest('[data-notebook-qid]').dataset.notebookQid !== pack.items[0].qid
      || view.selectedPaperId !== pack.items[0].paperId) throw new Error('定位原题跳到其他卷或其他题');
    root.querySelector('[data-return-practice]').click();
    await wait('[data-navigation]');
    if (!root.querySelector('[data-filter=ready][aria-pressed=true]')) throw new Error('返回作答未恢复筛选');
    const resumed = root.querySelector('[data-lib-answer]:checked, input.mn-text-answer');
    if (resumed?.value !== draftValue || root.querySelector('[data-number][aria-pressed=true]')?.dataset.number !== 'P01') {
      throw new Error('从原卷返回后题号或草稿丢失');
    }
    root.querySelector('[data-filter=pending]').click();
    root.querySelector('[data-submit]').click();
    const cancelSubmit = await wait('.mn-confirm-modal [data-cancel]');
    const summary = cancelSubmit.closest('.mn-confirm-modal').textContent;
    if (!summary.includes('P01') || !summary.includes('1 题在当前筛选之外')) throw new Error('缺少跨筛选提交提示');
    cancelSubmit.click();
    if (view.state.attempts.length !== initial || root.querySelector('[data-submit]').disabled) throw new Error('取消后入账或丢失输入');
    root.querySelector('[data-submit]').click();
    const confirm = await wait('.mn-confirm-modal [data-confirm]');
    confirm.click();
    confirm.click();
    await wait('[data-receipt]');
    if (view.state.attempts.length !== initial + 1 || view.state.attempts.at(-1).practice_id !== pack.id
      || view.state.attempts.at(-1).judge_mode !== 'auto') throw new Error('重练成绩未准确记账');
    root.querySelector('[data-exit]').click();
    root.querySelector('[data-scope]').click();
    (await wait('.suggestion-item [data-practice-scope]')).closest('.suggestion-item').click();
    await wait('[data-scope][title="' + pack.studentPath.split('/').pop().slice(0, -3) + '"]');
    root.querySelector('[data-all]').click();
    root.querySelector('[data-practice]').click();
    await wait('.mn-library-answer-card .mn-session-feedback');
    if (!root.querySelector('[data-lib-answer]').disabled) throw new Error('已交题未锁定');
    root.querySelector('[data-exit]').click();
    (await wait('[data-library-view=notebook]')).click();
    (await wait('[data-scope]')).click();
    (await wait('.suggestion-item [data-all-scope]')).closest('.suggestion-item').click();
    if (!root.querySelector('[data-library-view=list].is-active')) throw new Error('返回笔记本未回到列表视图');
    if (!root.querySelector('[data-row]') || root.querySelector('[data-practice]')) throw new Error('交卷后列表行状态错误');
    return 'PASS';
  })()`);
  console.log('PASS 题库生成双卷、连续编号、重选当前卷并保护草稿、提交取消与连点、重读锁定');

  evaluate(`(async () => {
    const root = ${ACTIVE_ROOT};
    const view = app.workspace.getLeavesOfType('${pluginId}')[0].view;
    const waitFor = async (check, message) => {
      const started = Date.now();
      while (!check()) {
        if (Date.now() - started > 5000) throw new Error(message);
        await new Promise(resolve => setTimeout(resolve, 80));
      }
    };
    const tag = '练习/同一考点';
    const ids = view.state.cards.filter(card => !['archived', 'mastered'].includes(card.status)).map(card => card.qid);
    if (ids.length < 4) throw new Error('加练夹具不足');
    await view.store.updateKnowledge({kind: 'add', path: tag, qids: ids});
    view.startReviewSubset(ids.slice(0, 2).map(qid => ({ qid, paperId: view.state.paper_links.find(link => link.qid === qid).paper_id })));
    root.querySelector('[data-session-judge="false"]').click();
    await waitFor(() => root.querySelector('[data-session-next]'), '原题未提交');
    root.querySelector('[data-session-history]').click();
    document.querySelector('.mn-question-history [data-modal-jump]').click();
    await waitFor(() => root.querySelector('[data-notebook-qid] [data-detail]:focus'), '作答记录未暂停并定位原题');
    if (view.reviewSession || !view.pausedSession) throw new Error('原练习仍在前台或暂停进度丢失');
    root.querySelector('[data-tab=home]').click();
    root.querySelector('[data-home-resume]').click();
    await waitFor(() => root.querySelector('[data-session-next]'), '记录回原卷后无法恢复练习');
    const original = JSON.stringify(view.reviewSession);
    const saved = JSON.stringify(app.loadLocalStorage('${sessionKey}'));
    const attempts = view.state.attempts.length;
    const rounds = view.state.rounds.length;
    const learn = '[data-learn-topic="' + tag + '"]';
    root.querySelector(learn).click();
    await waitFor(() => document.querySelector('.mn-learn [data-learn-practice]'), '答题反馈有候选题却无法换题');
    document.querySelector('.mn-learn [data-learn-practice]').click();
    await waitFor(() => !document.querySelector('.mn-learn') && root.querySelector('[data-session-submit]'), '加练未进入统一作答');
    const candidate = root.querySelector('[data-session-answer]').dataset.sessionAnswer;
    if (!ids.slice(2).includes(candidate) || view.reviewSession.items.length !== 1) throw new Error('加练占用了原轮次的题');
    const extraInput = root.querySelector('[data-session-answer]');
    if (extraInput.type === 'radio') extraInput.click();
    else {
      extraInput.value = 'draft';
      extraInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    root.querySelector('[data-session-history]').click();
    document.querySelector('.mn-question-history [data-modal-jump]').click();
    await waitFor(() => document.querySelector('.mn-confirm-modal [data-cancel]'), '加练草稿离开缺少确认');
    document.querySelector('.mn-confirm-modal [data-cancel]').click();
    if (!extraInput.isConnected || view.reviewSession.drafts[candidate] !== extraInput.value) throw new Error('取消跳转丢失加练草稿');
    root.querySelector('[data-session-judge="false"]').click();
    await waitFor(() => root.querySelector('.mn-session-feedback') && root.querySelector('[data-session-return]'), '加练未显示返回动作');
    if (JSON.stringify(app.loadLocalStorage('${sessionKey}')) !== saved) throw new Error('加练覆盖了原进度');
    root.querySelector('[data-session-return]').click();
    await waitFor(() => root.querySelector('[data-session-next]'), '未返回原反馈');
    if (JSON.stringify(view.reviewSession) !== original || view.state.attempts.length !== attempts + 1 || view.state.attempts.at(-1).qid !== candidate || view.state.rounds.length !== rounds) throw new Error('加练未独立记一次作答，或原轮次被改动');
    root.querySelector(learn).click();
    const jump = async () => {
      document.querySelector('.mn-learn [data-learn-detail="' + candidate + '"]').click();
      await waitFor(() => document.querySelector('.mn-question-detail [data-detail-jump]'), '缺少关联卷子');
      document.querySelector('.mn-question-detail [data-detail-jump]').click();
      await waitFor(() => !document.querySelector('.mn-question-detail'), '详情弹窗没有关闭');
    };
    document.querySelector('.mn-learn [data-learn-related]').click();
    await new Promise(done => setTimeout(done, 200));
    if (document.querySelector('.mn-learn [data-learn-compare-toggle="' + ids[0] + '"],.mn-learn [data-learn-detail]')) throw new Error('对照重复展示当前题或未展开先出现详情按钮');
    const rows = () => document.querySelectorAll('.mn-learn [data-learn-compare-toggle]').length;
    const more = () => document.querySelector('.mn-learn [data-learn-more]');
    if (rows() !== 3 || !more()) throw new Error('对照应先显示三题');
    more().click();
    if (rows() !== ids.length - 1 || document.activeElement !== more()) throw new Error('对照展开后数量或焦点不对');
    more().click();
    if (rows() !== 3) throw new Error('对照未收起');
    more().click();
    document.querySelector('.mn-learn [data-learn-compare-toggle="' + candidate + '"]').click();
    if (!document.querySelector('[data-learn-compare-detail]')?.textContent.includes('当时的作答（答错）')) throw new Error('对照未展示当时判定');
    const write = view.preferences.write;
    try {
      view.preferences.write = () => false;
      await jump();
      if (!document.querySelector('.mn-learn') || JSON.stringify(view.reviewSession) !== original || view.activeTab !== 'home') throw new Error('暂停保存失败仍离开原会话');
    } finally {
      view.preferences.write = write;
    }
    await jump();
    await waitFor(() => !document.querySelector('.mn-learn') && root.querySelector('[data-notebook-qid="' + candidate + '"]'), '跳原卷后被遮挡或未定位');
    if (!document.querySelector('.notice-container')?.textContent.includes('今日复习') || JSON.stringify(view.pausedSession) !== original) throw new Error('未提示恢复路径或暂停进度错误');
    root.querySelector('[data-tab=home]').click();
    root.querySelector('[data-home-resume]').click();
    if (!root.querySelector('[data-session-next]') || view.reviewSession.attemptId !== JSON.parse(original).attemptId) throw new Error('恢复后丢失原题反馈');
    return 'PASS';
  })()`);
  console.log('PASS 临时加练独立作答与返回、跳原卷保护、恢复原题提交态');

  // 基线截图是人工验收的依据，必须由本次运行真实产出，不能是历史遗留文件。
  const expected = [
    "import-light.png",
    "draft-guard-light.png",
    "home-light.png",
    "home-resume-light.png",
    "summary-light.png",
    "knowledge-learning-review-light.png",
    "knowledge-learning-receipt-light.png",
    "notebook-light.png",
    "topic-manager-light.png",
    "notebook-answer-light.png",
    "review-light.png",
    "review-dark.png",
    "vault-light.png",
    "history-modal-light.png",
    "notebook-dark.png",
    "notebook-1024-dark.png",
  ];
  for (const name of expected) {
    const stat = statSync(join(shots, name));
    if (!stat.size) throw new Error(`基线截图为空：${name}`);
    if (Date.now() - stat.mtimeMs > 10 * 60 * 1000) throw new Error(`基线截图不是本次运行产出：${name}`);
  }
  console.log(`PASS 基线截图齐全且为本次产出（${expected.length} 张）`);
} finally {
  try {
    obsidian("dev:cdp", "method=Emulation.clearDeviceMetricsOverride", "params={}");
    obsidian("dev:cdp", "method=Emulation.setEmulatedMedia", "params={}");
    evaluate("(async()=>{app.changeTheme('system');const start=Date.now();while(document.body.classList.contains('theme-dark')&&Date.now()-start<4000){await new Promise(r=>setTimeout(r,120))}if(document.body.classList.contains('theme-dark'))throw new Error('主题未恢复浅色');return 'PASS'})()");
    evaluate(`app.workspace.detachLeavesOfType('${pluginId}'); 'closed'`);
    evaluate(`app.saveLocalStorage('${sessionKey}', null); 'cleared'`);
    restoreVault();
    obsidian("command", `id=${pluginId}:open-mistake-notebook`);
    openTab("notebook");
  } catch {
    // 保留首个测试错误；恢复失败需按 CLI 输出单独排查。
  }
  restoreVault();
}
