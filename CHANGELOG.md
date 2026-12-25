# 变更记录

本工程相对原发布包 `obsidian-j-dashboard-1.5.1/j-dashboard` 的所有改动记录在此，便于后续开发了解已有扩展。
新增功能时请在顶部追加一条。

## 2026-12-25

### 界面收敛：图标按钮、精简文案、自定义下拉

- 抽取共享组件：`collapsibleCard` 增加 nested 变体；新增 `taskRow` 渲染器统一生成 J Dashboard 待办任务行，待复习列表与优先处理只传数据/动作，不再分别写行 DOM 与页面级行样式。
- 待复习列表与优先处理行改为 J Dashboard 待办任务行：16px 圆形勾选位、12.5px 正文、无边框紧凑行（5px 8px）、药丸到期/状态标签、24px 缩进来源行；分段胶囊改用 999px 药丸圆角。
- 模块卡片完整对齐 J Dashboard ModuleCard：16px 图标位 + 13px/600 标题标头、右侧 2px 间距操作区与 26px 折叠按钮、12px/14px 正文内边距、WAAPI 高度/内边距/透明度折叠动画（240–320ms 缓动、reduced-motion 降级）；优先处理去掉副标题，改为「顽固错题 / 巩固到期」带计数轻量页签切换。
- 全站模块卡片统一为 J Dashboard 风格：统一标头（标题/副标题/右侧操作/收起箭头）+ 正文结构，点击标头即可收起/展开，折叠状态写入 localStorage；覆盖待复习列表、导入卷子、已导入卷子、作答统计、薄弱知识点、优先处理、已消除分组、数据文件及题目详情弹窗。
- 学习分析趋势图：补齐 Y 轴 0 / 中值 / 上限刻度、均值参考线标签与浅网格；图例移到卡片标题行右侧；无数据时保留浅网格并叠加引导浮层（开始今日复习，题库为空时去导入第一份卷子）。
- 学习分析：把作答统计顶部散落的指标改为 4 列 KPI 卡片（作答总数、正确率、学习活跃、待优先处理），补充日均、答对答错色点、连续打卡及优先处理拆分，待优先处理卡可点击锚点跳至下方优先处理卡片。
- 学习分析：时间范围改为「作答统计」标题右侧的分段胶囊控件，只作用于周期指标、趋势图和薄弱知识点；「优先处理」独立为实时待办卡片。
- 原卷 Markdown 作为唯一来源：启动/刷新及原卷删除、移走时自动核对 `papers.json`，清理缺失原卷对应的卷子、关联以及不再被其他卷引用的题目和卡片（共享题目保留）。
- 复习封面删除底部预设切换小圆点，保留右上角切换按钮与上传自定义照片入口。
- 修复无 Markdown 来源导入（填入示例、纯文本 / JSON 粘贴）失败：空来源不再先经 `normalizePath` 变成根路径 `/`，导入后自动按模板创建原卷与随卷错题本 Markdown。
- 数据文件页：无卷子时不再渲染空白卷子下拉框，并为异步渲染结果补做图标水合（下拉箭头等不再丢失）。
- 导入页顶栏位置反馈：处于导入流程时「导入卷子」由主色主按钮降为次级激活态（`is-active` + `mn-subtle` + `aria-current=page`），页签不再高亮。
- 导入第 1 步工具下沉到文本框头部工具栏：左侧纯文本 / JSON 格式切换联动格式提示与占位符，右侧合并为「填入示例」与带文字的「清空内容」。
- 导入卡片将三步步骤条移到最顶部统领流程；第 2、3 步隐藏卷子标题、示例、清空及 Markdown 读取入口，只保留当前步骤内容。
- 导入页移除「文件路径与模板」折叠区块，以及配套的目标路径实时刷新与样式。
- 「原卷 / 错题本笔记 / 查看原卷 / 作答记录」文字按钮改为纯图标按钮（`file-text` / `notebook-pen` / `history`），以 `title` 与 `aria-label` 保留名称。
- 删除题目卡、复习会话、题目详情与生成 Markdown 中的「还需答对 N 次」文案。
- 今日复习移除顶部大卡片，唯一主按钮「开始复习」移到列表工具栏右侧；首页列表行文案精简为「卷子名，到期 日期」。
- 学习分析「优先处理」卡片移除重复的「错题队列」入口；全站不再保留原生 `<select>`，卷子选择与标签筛选统一为适配设计的自定义下拉列表。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/ui/modals.ts`、`src/mistake-notebook/adapters/markdown.ts`、`styles/components.css`、`styles/notebook.css`、`styles/responsive.css`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

### 删除主导航背景换肤，仅保留复习封面图

- 删除主导航右侧的换肤入口、浮层与底层背景图层，顶栏恢复为宿主底色；`ui/cover.ts` 中的 `NavSkinState`、`navSkinOptions`、`navSkinUrl`、`load/saveNavSkinState` 及相关令牌与样式一并移除，不再保留兼容层。
- 做题复习卡顶部的 Cover 背景图、预设切换与自定义照片上传保持原样。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/ui/cover.ts`、`src/mistake-notebook/styles/shell.css`、`src/mistake-notebook/styles/tokens.css`、`tests/obsidian-ui-smoke.mjs`。

### 主导航改为方案B：两页签 + 右侧动作区

- 顶部主导航只保留「今日复习 / 卷子」两个页签；原「导入卷子」改为主导航右侧的 32px 主色按钮，原「学习分析」改为右侧 32px 线性图标入口（激活时主色），数据文件图标保持原位。
- 原「错题队列」并入今日复习：页头概览卡下直接展示 4 张状态筛选卡、待复习列表工具栏（标签筛选）与列表行；今日复习每屏只保留「开始复习」一个实心主按钮。学习分析、错题详情与卷子页返回入口统一回到今日复习；卷子页返回按钮的无障碍标题改为「返回今日复习」。
- 清理旧的独立错题队列页面与今日旧队列块样式，相关冒烟与 UI 卫生断言更新为两页签布局；`home-light.png` 基线改为今日复习合并页。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/types.ts`、`src/mistake-notebook/styles/shell.css`、`src/mistake-notebook/styles/components.css`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

### 卷子页页头合并：返回错题库收进圆角图标按钮

- 去掉独立的「← 返回错题库」文字行，改为卷子标题左侧的 32px 圆角返回图标按钮（`#mn-go-bank`，保留 aria-label 与 title）；标题选择器、题量与右侧原卷/错题本笔记合并进单行页头，减少与 Obsidian 原生栏、插件导航栏叠加的割裂感。

### 主导航换肤改为柔和罩层

- 主导航换肤从「深色蒙层 + 白字」改为「宿主底色 72% 柔和罩层 + 宿主文字色」，背景图只透出低饱和晕染，边界不再出现整条黑块；Tab 激活指示线与图标 hover 恢复使用宿主动态色。
- 涉及文件：`styles/tokens.css`、`styles/shell.css`。

## 2026-12-25

### 今日复习全量化，学习分析只留重点题

- 今日复习：列表与「开始复习」队列改为「所有错过且尚未掌握」的题（`status !== mastered`，含错题本待做与巩固中），按到期日升序、连错次数降序；首页文案改为「待复习错题」，巩固中的行标注「巩固中，到期 日期」。
- 学习分析：移除与首页重复的「当前待复习」列和「开始复习」按钮，卡片改名「优先处理」，只保留两组重点：顽固错题（`is_leech` 且未掌握，按连错次数降序，标注「错 N 次，错题本内 / 巩固中」）与巩固到期（以前答对过、巩固期到期回炉的题，按到期日升序）；顽固题点击跳到错题队列并套用顽固筛选，右上角给出错题队列入口。
- 已掌握的题统一从顽固错题统计与筛选中排除（错题队列状态卡、顽固筛选、reviewMetrics）。
- 卷子页跳转支持定位已消除 / 巩固中的题：自动展开折叠区并滚动高亮。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/domain/review.ts`、`tests/ui-hygiene.mjs`、`README.md`。

## 2026-12-25

### 主导航换肤入口与封面底部进度条修正

- 主导航右侧新增换肤按钮（palette 图标）：浮层点选「默认 / 晨雾山丘 / 海岸暮色 / 深林晨雾 / 静夜书灯 / 自定义照片」，与复习封面共用同一组背景图；支持本地上传照片并压缩写入 localStorage（`j-dashboard-mistake-notebook:nav-skin`），换肤后用宿主底色做 72% 柔和罩层，顶栏呈低饱和浅色晕染并保留宿主文字色与强调色指示线（不再压深色蒙层改白字，避免整条全黑与页面割裂），点击浮层外或按 Esc 关闭。
- 复习封面底部进度条改为内缩 20px、离底 10px，轨道改深色半透明、填充用柔白，底部圆角完整保留封面底色，不再出现贴底白条。
- 测试同步：冒烟新增主导航换肤浮层/持久化与封面进度条内缩断言；更新 `ui/cover.ts`、`view.ts`、`styles/{tokens,shell,notebook}.css`、`tests/obsidian-ui-smoke.mjs`。

### 复习会话封面头图与答题反馈重排

- 错题队列指标卡：去掉图标（含 emoji 与线性图标），清理 `.mn-stat-icon` 样式，只保留黑色文字（24px 数值 + 12px 标签）。
- 今日复习会话：顶部新增封面头图（4 张内置 SVG 预制背景 + 上传自定义照片并压缩存储），右上角提供切换与上传按钮、右下角圆点可直接切换，选择写入 localStorage；「今日复习 / 第 x / y 题」、底部进度细条和「结束复习」融合进封面；主体容器放宽到 672px（max-w-2xl）。
- 答题卡与反馈：去掉重复的大号题号与「● 答错」细长条；答错反馈改为柔和玫瑰红底（答对为浅翠绿底），「你的作答 / 正确答案」左右并排对比块，解析独立留白，右下角只保留主色「下一题」按钮。
- 涉及文件：`src/mistake-notebook/ui/cover.ts`（新建）、`view.ts`、`styles/tokens.css`、`styles/notebook.css`、`styles/components.css`、`styles/responsive.css`。

### 吸收原型的信息结构，按《全局 UI 统一规范》落地

- 全局壳：顶栏改为单行 48px、底部指示线 Tab（去灰底胶囊框），数据文件图标并入同一行；正文统一 896px 居中容器，顶栏内层与正文共用一条左轴线。
- 卡片与控件：页面与顶栏背景和 Obsidian 主底色一致（不叠灰色画布），卡片用 1px 细边线加 J Dashboard 同款极轻双层阴影（`0 1px 2px rgba(0,0,0,.025), 0 4px 14px rgba(0,0,0,.03)`）区分层次，状态卡 hover 轻抬升；主按钮保持每屏 1 个（导入页「从原卷模板新建」降为次按钮）；次按钮改浅灰底，轻量操作改 ghost；下拉统一封装为右侧 chevron 图标的 `.mn-select-wrap`。
- 卷子页：删除工具栏卡片，改为无卡页头（返回错题库、标题即卷子切换器、题量 meta、原卷/错题本笔记轻按钮）；题目卡改单列流式排版（题号+题型+还需答对 → 大字号题干 → 灰胶囊标签与上次作答 → 整行选项条 → 标答切换面板 → 左 ghost 右次按钮+主按钮），移除字段行 label 与 `<details>` 小三角；已消除分组改为自绘 chevron 折叠卡。
- 错题队列：4 张状态卡对齐 J Dashboard 的指标卡排版（24px 粗体数值 + 12px 标签、卡内文字统一正文黑色（图标后续已移除）），等宽四等分，选中态只保留主题色细框、不铺底色；工具栏移到列表卡外，删除与状态卡重复的状态下拉；行内状态与逾期各自成胶囊（待作答回归中性点，逾期单独玫瑰红点），「去错题本」降为次按钮。
- 测试同步：`ui-hygiene` 改为校验单列题目卡与卡外工具栏；冒烟测试改点状态卡与自定义折叠按钮，对比度检查对象改为灰胶囊标签。

## 2026-12-25

### 主题回到 Obsidian 宿主基础，只打磨布局节奏

- `tokens.css` 语义令牌全部改为映射 Obsidian 宿主变量（背景、文字、强调色、边框、字体、暗色模式），删掉固定 zinc/indigo 配色与暗色覆盖，不加背景装饰。
- 布局打磨：内容宽度收为 1120px；错题队列标题行「筛出 N 题」收进标题副行、右侧只留「开始复习」按钮；状态卡选中态改为主色浅底 + 主色描边/文字；导入页空状态隐藏空状态条。
- 保留 lucide 图标与组件变体（Tabs/Card/Badge/Button/Select）。

## 2026-12-25

### 主题定稿：shadcn/ui 语义令牌 + Tailwind 色阶 + lucide 图标

- `tokens.css` 重写为 shadcn 语义层（`--sh-*`）：中性色 zinc、主色 indigo（light `#4f46e5` / dark `#6366f1`），状态色只用 red-600 / green-600 / amber-600（dark 500），并有 `body.theme-dark` 暗色映射；所有 `--mn-*` 只做别名，业务样式不再读宿主 accent 或写死亮紫/纯色。
- 组件按 shadcn 变体落位：Tabs 选中态改 foreground + 600、Badge（`.mn-status`）改小圆角描边标签（状态色只在圆点）、Button 的 default/outline/ghost 悬停统一走语义令牌。
- 图标改用 Obsidian `setIcon`（lucide）：右上「数据文件」改 `database` 图标按钮（aria-label 保留）、「开始复习」加 `play`、标签筛选加 `filter` 前置图标；渲染后由 `hydrateIcons()` 统一注入。
- 涉及文件：`src/mistake-notebook/styles/tokens.css`、`components.css`、`shell.css`、`src/mistake-notebook/view.ts`。

## 2026-12-25

### 页面文案收敛：只留决策依据，结构能表达的不再用文字

- 今日复习：删首屏说明段、路径契约块、队列副标题与空态机制说明。
- 导入卷子：格式 pill、缺答案提示、警告只留一处；删预览汇总、仓库快照、步骤说明段与流程解释；确认卡精简为总题数 / 新增 / 首做错题；路径与模板折叠进 details。
- 卷子：题目状态只留「还需答对 N 次」；删「已毕业」、展开/收起文字与机制说明，展开态改用箭头；空态去掉解释句。
- 错题队列：4 张状态卡改为互斥的可点筛选卡（`mn-stat-btn`，点一张只亮一张，顽固错题不再是叠加开关），紧凑小卡一行排开、选中用主色填充；状态下拉去掉重复计数并同步补「顽固错题」项；删阶段名与「全库 M 题」。
- 学习分析：删工具栏计数、半程标注、峰值解释、知识点「错误 M 次」、行动行里的累计错次；「按错题数」收进 tooltip；无历史差值显示 `—`。
- 涉及文件：`src/mistake-notebook/view.ts`、`ui/components.ts`、`styles/components.css`、`styles/notebook.css`、`tests/ui-hygiene.mjs`。

## 2026-12-25

### 数据实时刷新与移除“统计至”文案

- 监听数据目录（`.j-dashboard/english-srs/`）的 `modify` / `create` / `delete` / `rename` 事件，debounce 后静默从磁盘重读；插件自身写盘期间更新基线指纹，避免自触发闪烁。
- 因 Obsidian 不索引点目录（`.j-dashboard`），vault 事件不会触发，另加 3 秒 stat 指纹轮询兜底外部修改（同步落盘、另一窗口写入、手工改 JSON）。
- 跨天自动重算：新增次日零点定时器，窗口聚焦 / 30 分钟扫描时也检测日期变化；有变化即重画，保证“近 7/30/90 天”窗口右端点始终是今天。
- 学习分析工具栏移除“统计至 X”文案（区间按钮已表达窗口），保留全库待复习 / 顽固计数。
- 涉及文件：`src/mistake-notebook/view.ts`、`README.md`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

## 2026-12-25

### 移除学习分析三个指标卡片

- 删除「首次作答正确率」「复习保持率」「本期错题」三张指标卡片及相关计算（`learningStats`）、样式（`.mn-metric-grid` / `.mn-metric`）和对应断言；学习分析页保留区间概览、薄弱知识点和下一步复习。
- 涉及文件：`src/mistake-notebook/view.ts`、`src/mistake-notebook/domain/analysis.ts`、`src/mistake-notebook/styles/analysis.css`、`README.md`、`tests/ui-hygiene.mjs`、`tests/obsidian-ui-smoke.mjs`。

## 2026-12-23

### 字号收口（cheeses 品牌风格·第 1 步）

- 全站字号从 12 档（10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 13 / 14 / 15 / 16 / 19 / 20px）统一为 4 档：`12 / 14 / 16 / 24px`（对应 cheeses 的 12 / 14 / 16 / 18 / 24 字阶，18 档暂未使用）。
- 映射：10–11.5 → 12；12.5、13 → 14；15 → 16；19、20 → 24；响应式下快捷操作按钮与统计标签不再单独缩小，统一 12px。
- Chart.js 默认字体 11px → 12px。
- 涉及文件：`styles.css`、`src/charts/theme.ts`。

### 硬编码色值收拢为变量（不改观感）

- `styles.css` 顶部新增 `body` 令牌块，把散落在规则里的写死色值与其回退值统一收口：品牌 `--jd-brand`、表面 `--jd-bg` / `--jd-bg-subtle`、描边 `--jd-border` / `--jd-border-hover`、悬停 `--jd-hover`、语义色 `--jd-error` / `--jd-danger` / `--jd-orange` / `--jd-priority-medium` / `--jd-priority-low`、数据色 `--jd-data-blue` / `--jd-data-purple`、高光 `--jd-highlight`，以及 10 个 `--jd-shadow-*` 阴影令牌。
- 令牌仍优先引用 Obsidian 主题变量（`--interactive-accent`、`--text-error`、`--color-orange`、`--color-red`、`--background-*`、`--shadow-*` 等），仅在主题未定义时回退到原有色值；观感与之前完全一致，继续跟随 Obsidian 主题。
- `styles.css` 规则区不再出现十六进制 / rgba / white 等字面色值（仅令牌块内保留）；`src/modules/stat-cards.ts` 两个统计卡图标色改读 `--jd-data-blue` / `--jd-data-purple`。
- 涉及文件：`styles.css`、`src/modules/stat-cards.ts`。

## 2026-12-22

### 任务池待办元数据展示

- 任务行新增元数据行：优先级（红/黄/绿 → 高/中/低优先级）、截止日期（逾期标红）、创建日期、来源（快速映射 `quick-capture` → 快速记录、`j-dashboard` → 仪表盘、`cli` → 命令行）。
- 新建 / 编辑任务弹窗新增「优先级」选择；`TalosTaskPatch` 与 `updateTalosTask` 支持更新 `priority`。
- 完成标准仅在该任务确实有值或焦点任务缺标准时渲染，避免待办下出现空行。
- 涉及文件：`src/modules/talos-tasks/ui/task-panel.ts`、`src/modules/talos-tasks/ui/task-modal.ts`、`src/modules/talos-tasks/engine.ts`、`src/modules/talos-tasks/types.ts`、`styles.css`、`README.md`。

### 统一任务系统：撤下旧「待办任务」卡片

- 移除仪表盘旧「待办任务」卡片（原 `MODULE_IDS.todoTasks`）及卡片上的「新建任务」入口；任务池卡片成为唯一待办系统，
  分区标题统一为「焦点任务」「待办任务」「最近完成」。
- 旧卡片原本聚合全库 Markdown 复选框；撤下后笔记里的 `- [ ]` 不再作为独立待办列表展示。
  任务进度、任务趋势、项目跟踪中的待办统计仍沿用原 Markdown 口径；`todoExcludeFolders` 设置项从设置页移除（字段保留兼容快照）。
- 快速记录中的 `- [ ]` 行继续自动进入任务池 `todo`，无新增迁移数据；`maxTaskItems` 设置文案改为任务池最大条数。
- 涉及文件：`src/view.ts`、`src/settings.ts`、`src/settings-tab.ts`、`src/modules/talos-tasks/ui/task-panel.ts`、`README.md`。

### 新增：独立任务池模块

- 新增 `src/modules/talos-tasks/`：`types.ts`、`engine.ts`、`store.ts`、`service.ts` 与 `ui/` 下的任务卡片、新建/编辑弹窗、
  延后弹窗、晨间确认弹窗；纯 TypeScript 实现，不依赖外部环境。
- 数据文件默认使用本插件独立配置路径 `.j-dashboard/tasks.json`，通过 `vault.adapter` 读写；读取/解析失败时保留错误状态并拒绝写入。
  任务流转规则：焦点任务强制 `done_when` 校验；完成写入 `completed_at` 并移入 `historical_focus_pool` 顶部；
  支持 `defer` / `demote` / `promote` / `update`；不提供删除操作。
- 快速记录改造：`- [ ] 内容`（含 `-[]` 等紧凑写法）自动批量创建为任务池 `todo`，其余文本仍按收件箱模板捕获；
  混合输入时分别写入任务池与收件箱，不再把新待办只留在收件箱笔记里。
- 仪表盘 `buildModules` 新增独立「任务池」卡片（`MODULE_IDS.taskPool`），显示焦点任务、待办、最近完成，
  标题栏提供「晨间确认」「新建任务」与刷新按钮；原有 Markdown 待办列表、项目跟踪、标签、最近创作等保持不变。
- 设置项新增 `taskPoolEnabled`（默认开启）与 `taskPoolPath`（默认 `.j-dashboard/tasks.json`）。
- 插件命令新增：`talos-new-focus-task`（新建焦点任务）、`talos-new-todo-task`（新建待办任务）、`talos-morning-review`（打开晨间任务确认）。
- 样式：`styles.css` 末尾追加 `.jd-talos-*`、`.jd-module--disabled` 等独立模块样式。
- 涉及文件：`src/modules/talos-tasks/**`、`src/ui/quick-record.ts`、`src/utils/inbox.ts`、`src/view.ts`、`src/main.ts`、`src/settings.ts`、`src/settings-tab.ts`、`src/types.ts`、`styles.css`。

### 模板支持 Templater 插件

- 新增 `src/utils/templater.ts`：检测已安装并启用的 `templater-obsidian` 插件，
  对含 `<% ... %>` 的模板通过其 `create_running_config` + `parse_template` 按目标文件解析，
  支持完整 Templater 语法与用户脚本函数；笔记打开后调用其光标定位收尾。
- `src/utils/templates.ts` 只保留原有的 `{{year}}` / `{{month}}` / `{{date}}` / `{{title}}`
  占位符替换；`<% ... %>` 统一交给 Templater 解析，不在插件内硬编码 Templater 语法。
  Templater 未启用或解析失败时标签保持原样。
- 新增 `createNoteFromTemplate`：月度事项记录、月度待办记录、新建项目与今日日记（`dailyNoteTemplate`）
  统一走「替换 {{...}} → 交给 Templater → 写入笔记」流程。
- 涉及文件：`src/utils/templater.ts`、`src/utils/templates.ts`、`src/utils/daily-note.ts`、
  `src/ui/quick-record.ts`、`src/ui/create-modals.ts`。

### 新增：新建待办任务 / 新建项目引导

- **新建任务**：「待办任务」卡片标题栏 `+` 按钮打开弹窗；
  表单式录入，用户只填任务内容，可选填开始日期、截止日期、优先级、标签，
  `buildTaskLine` 自动生成标准 Markdown 任务行（`- [ ] 标题 #标签 ⏫ 🛫 开始 📅 截止`，与 `task-parser.ts` 解析规则对应），
  弹窗内实时预览；通过 `src/utils/daily-note.ts` 的 `appendToDailyNote` 追加到 `dailyNoteFolder/YYYY-MM-DD.md`
  （不存在则按 `dailyNoteTemplate` 创建），创建后触发 `refreshData`。
- **任务与项目 / 日记关联**：新建任务弹窗新增「归属」下拉框，列出 `projectFolders` 下的 Markdown 项目笔记；
  选择项目时由 `appendTaskToProjectNote` 将任务插入该项目笔记的 `## 待办` 分区（无分区则自动创建），
  否则写入今日日记。`RecentListOptions.showTaskStats` 让项目跟踪列表行显示「N 项待办」数量。
- **新建项目**：「项目跟踪」卡片标题栏 `+` 按钮打开弹窗；在
  `projectFolders` 第一项（为空时回退到 `DEFAULT_SETTINGS.projectFolders` 第一项）下创建
  `项目名/项目名.md`，优先读取 `templateFolder/项目.md`，否则使用内置 `buildProjectNote` 模板；
  创建后打开新标签并刷新。
- **公共工具**：抽出 `src/utils/daily-note.ts`，`quick-record.ts` 的「发送到今日日记 / 打开今日日记」改为复用，
  统一路径规范化、模板与换行规则。
- **卡片外壳**：`ModuleCardOptions.extraActions` 支持标题栏额外操作按钮。
- **设置项**：未新增设置键（沿用 `dailyNoteFolder`、`dailyNoteTemplate`、`templateFolder`、`projectFolders`）。
- **样式**：`styles.css` 末尾追加 `.jd-create-field`、`.jd-create-field-row`、`.jd-create-input`、`.jd-create-preview`、`.jd-create-error`、`.jd-recent-task-count`。

### 模板初始化（2026-12-22）

- 新增 `src/utils/templates.ts`：内置 `事项记录.md`、`待办记录.md`、`项目.md` 默认模板，支持
  `{{year}}` / `{{month}}` / `{{date}}` / `{{title}}` 占位符渲染。
- 插件加载时调用 `ensureDefaultTemplates`，在 `templateFolder` 下补齐缺失的模板文件（不覆盖已有模板）。
- 快速记录的「事项 / 待办」与新建项目在目标笔记不存在时，会先确保模板存在并用渲染后的模板内容创建笔记，
  解决首次使用时模板目录不存在、生成文件只有空标题的问题。
- 涉及文件：`src/utils/templates.ts`、`src/main.ts`、`src/ui/quick-record.ts`、`src/ui/create-modals.ts`。

### 精简（2026-12-22）

- 移除新建任务 / 新建项目弹窗中的解释性文案、字段旁的「可选」提示与优先级 emoji 显示（生成的任务行仍使用原解析器支持的优先级标记）。
- 移除「待办任务」「项目跟踪」空状态里的重复新建按钮，仅保留卡片标题栏 `+` 按钮；删除 `TodoListOptions.onCreate`、`RecentListOptions.onCreate/createLabel` 及 `.jd-empty-action` 样式。
- 移除「已经使用 X 天」「累计码字」两张统计卡及其关联代码：`StatCards` 仅保留创建笔记 / 完成任务两张卡（两列布局）；
  移除 `vaultStartDate` 设置项（类型、默认值、设置页、统计卡上下文）；移除字数统计 `countWords`、`chars` / `charCount`
  字段及快照中的 `chars` 读写（旧快照中的多余字段解码时忽略），移除仅被字数卡使用的 `formatCompactNumber`。

### 修复（还原差异）

- 补回 Chart.js 组件注册（`src/charts/register.ts` + `src/main.ts` 副作用导入），图表可在真实 Obsidian 中创建。
- `chart.js` 精确锁定为原包同版本 `4.5.1`。

### 基线

- 由原发布包 v1.5.1 反编译还原为模块化 TypeScript 工程，`manifest.json` 与原包一致。


## 2026-12-22

- 项目跟踪改为按 frontmatter `type: project` 识别，不再按 `04-项目` 文件夹兜底扫描；新建项目与新建任务归属列表共用同一识别逻辑。
- 项目跟踪的待办数支持跨笔记聚合：项目首页 + 同名项目文件夹内笔记 + frontmatter `project` / `projects` 指向该项目的笔记。
- 新增「从模板新建」弹窗与命令：扫描 `07-模板`，按场景分组，按模板 `target_folder` 落盘，调用 Templater 解析。
- 今日日记创建优先使用 `07-模板/日记模板.md`，缺失时回退到 `dailyNoteTemplate` 文本设置。
- 标签读取补充 frontmatter `tags` / `tag`，保留原有正文标签与标签分布图；模板目录从进度 / 统计排除，避免模板本身污染图表。

### 任务池统计接入

- 任务池新增 `metrics.ts` 统计函数；「任务进度」「任务趋势」「数据统计 → 完成任务」改为优先使用任务池数据：
  焦点进行中与未完成待办计入待办数，完成历史计入完成数（任务进度按本月完成），并保留旧 Markdown 统计作为兜底。
- `view.ts` 订阅任务池变更及刷新时重绘三张卡片；新增/勾选/编辑任务后同步更新进度与统计。
- `TaskProgress.update` 支持传入统计覆盖值；`StatCardsContext.completedTasks`、`ChartModuleContext.completedByMonth` 作为注入点。

### 粘贴图片归入附件目录

- 插件加载及附件文件夹设置变更时，将 `attachmentFolder` 同步到 Obsidian 原生配置 `attachmentFolderPath`，
  使任意 Markdown 笔记中直接粘贴的图片也自动保存到 `attachments`，不再落到库根目录。
- 测试库根目录中已粘贴的 5 张图片已迁移到 `attachments/`，原有笔记的 `![[文件名]]` 引用保持可用。

### 任务池收起与进度口径

- 任务池默认只渲染焦点任务与待办任务；顶部「焦点进行中 / 待办 / 完成历史」泡泡可切换查看，已完成任务仅点击「完成历史」后显示，再点收起。
- 已完成任务行支持点击 / 回车打开只读详情弹窗，展示状态、完成标准、优先级、截止日期、创建/完成时间、来源、备注与任务 ID。
- 移除任务池卡片底部「任务文件：…」路径显示。
- 任务进度支持本周（默认）/ 本月切换，卡片显示统计区间；本期无任务显示「暂无任务」，全部完成且无待办显示「已清空 · 当前暂无待办」，不再固定显示 100%。
- `computeTalosTaskProgress` 改为按 `TaskProgressRange` 统计区间完成数；新增设置 `taskProgressRange`，设置页「完成率口径」改为「任务进度统计周期」。
- 任务进度卡片去掉具体日期区间与「暂无任务 / 当前暂无待办」等可见文案，只保留「本周 / 本月」切换和进度条；无待办时隐藏统计文字与百分比。

### 入口精简

- 移除所有卡片的「刷新数据」按钮及 `ModuleCard.onRefresh` 支持（数据源与窗口聚焦仍会自动刷新）。
- 任务池去掉「完成历史」泡泡和完成历史列表，只保留焦点任务与待办任务；已完成任务列表改到「数据统计 → 完成任务」卡片，点击打开列表，列表项可再点开只读详情。
- 删除「晨间确认」按钮、命令（`talos-morning-review`）与 `morning-review-modal` 模块；任务池标题栏仅保留「+ 新建任务」。

### 粘贴图片目录

- 默认附件目录改为 `attachments/picture`，并同步到 Obsidian `attachmentFolderPath`；已有粘贴图片迁移到该子目录。

### 卡片标题栏与待办任务紧凑视图

- 待办任务、任务进度卡片改为标题栏内嵌标签：待办任务提供「焦点 / 待办 / 全部」，任务进度提供「本周 / 本月」，当前标签下划线标识。
- 待办任务行改为单行紧凑布局：勾选圆点、标题、优先级圆点、右侧「日期 · 来源」；其余元数据移入悬停提示与编辑弹窗，操作按钮悬停显示。

### 统一卡片外框

- 全部模块卡片改为白底、14px 圆角、淡边框与轻微阴影，标题分隔线同步减淡。

### 激活标签指示线

- 标题栏内激活标签的下划线改为悬空 4px 的 1.5px 细线，颜色降为中性墨色；标签标题栏底部分隔线进一步减淡。

### 移除重复的折叠按钮

- 所有模块卡片不再显示标题栏右侧的折叠/展开箭头，点击标题栏本身即可收起/展开。

### 统一卡片标题栏高度

- 所有模块卡片标题栏统一为 46px 高，修复普通卡片与带标签卡片标题高度不一致的问题。

### 升级待办为焦点任务

- 从待办点击「升级为焦点任务」且缺少有效完成标准时，编辑弹窗改为必填完成标准，保存后自动执行升级，不再停留在待办区。

### 图标统一为 cheeses 的 Lucide 图标集

- 从 cheeses 使用的 `lucide-react@1.87.0` 提取 J Dashboard 所需图标数据，统一按 1.75 描边渲染，替换原先的 Obsidian 内置图标。

### 修复快速记录发送按钮与工具栏图标

- 发送按钮取消原生 disabled 限制，空内容点击时会聚焦输入框并提示，不再像无响应。
- 补齐快速记录工具栏缺失的 5 个 Lucide 图标（待办事项、标签、无序/有序列表、添加附件）。

### Vault Markdown 任务与焦点任务模型

- Vault 笔记中的 `- [ ]` 待办自动扫描进入焦点任务，`- [x]` 进入完成历史；`tasks.json` 作为状态/进度/历史账本，不复制任务。
- 任务完成、修改标题同步回写源 Markdown；完成任务追加 `[completion:: YYYY-MM-DD]`。
- 升级待办为焦点任务必须选择关联项目/笔记并填写完成标准，任务写入目标笔记 `## 待办` 后移出 `todo`；新建焦点任务同样要求选择目标笔记。
- 任务行显示关联笔记来源，可点击打开原笔记；笔记任务隐藏延后/降级操作。

### 模板按 type 决定创建行为和默认目录

- 已知 `type` 优先映射默认目录（跟随设置里的日记、工作记录、收件箱、项目目录），不再因模板缺少 `target_folder` 落到根目录；未知 `type` 回退 `target_folder`。
- `type: project` 模板创建 `项目名/项目名.md` 文件夹结构；日类/月记录类模板目标文件已存在时直接打开。

### 升级后焦点任务可继续编辑全部元数据

- Markdown 任务行会保存 `[done_when:: …]`、`[note:: …]`、优先级与截止日期；升级待办或新建焦点任务写入时一并落盘。
- 编辑已升级的焦点任务时，关联笔记、完成标准、优先级、截止日期、备注都会写回源 Markdown；更换关联笔记会把任务整行迁移到目标笔记的 `## 待办`。
- 修复优先级 emoji 被截断导致更新后任务行乱码的问题。

### 长列表选项框改为可搜索选择框

- 新增通用 `SearchableSelect` 组件：输入名称、路径或分组关键字过滤，支持方向键、Enter、Esc 与鼠标选择。
- 「从模板新建」的模板选择改为可搜索，显示分组与模板路径。
- 「新建 / 编辑任务」的关联项目 / 笔记选择改为可搜索，可按笔记名或完整路径查找；编辑已升级焦点任务时会自动带出当前关联笔记。
- 新建待办弹窗的项目归属、优先级，任务弹窗的归属分区、优先级，以及设置页的任务进度统计周期也统一改为同一套可搜索选择框；全局不再保留原生 select 下拉。

### 全页分隔线与激活下划线统一

- 新增 `--jd-divider` 与 `--jd-tab-underline` 两个全局样式变量；所有模块标题栏底线、任务行分隔线、底部提示线统一使用同一浓度。
- 移除标签型卡片标题栏单独减淡底线的特例，激活标签下划线统一由同一变量控制。
