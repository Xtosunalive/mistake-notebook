# 错题本（Obsidian 插件）

面向 Obsidian 的英语错题本插件（`mistake-notebook`）。基于 Obsidian TypeScript、esbuild、主视图 / 命令 / 设置页能力构建；业务层采用四步流程、题卷分离、自动判分、艾宾浩斯扩张间隔调度（答对后 5 / 10 / 20 天逐次拉长，封顶 60 天）和按区间查看的学习分析。

## 主流程

1. **今日复习**：全量列出所有错过且尚未掌握（用完巩固期）的错题，含错题本待做与巩固中；「开始复习」按同一队列逐题作答。
2. **导入卷子**：粘贴 `|` 分隔文本或 JSON 数组，实时预览题型、判分与 `stem_key` 去重结果。
3. **随卷错题本**：首做答错自动入库；支持提交自动判卷、独立勾对消除、勾错保留，以及原卷 / 错题本 BlockID 双向跳转。
4. **复盘错题库**：只放错题队列本身，跨卷只读聚合待做、待重现和已掌握题目；`?` 按钮拦截误勾，不做统计。
5. **学习分析**：作答统计标题右侧的分段胶囊（近 7 / 30 / 90 天）只驱动 4 列 KPI 概览（作答总数、正确率、学习活跃、待优先处理）中的周期指标、答对答错堆叠日柱和薄弱知识点；待优先处理 KPI 可点击锚点跳至下方优先处理卡片（顽固错题 + 巩固到期回炉题，属于实时待办，不受时间筛选影响）。趋势图带 Y 轴刻度与均值参考线、图例放在标题行右侧；无数据时保留极浅网格并在画布中间显示引导浮层（开始今日复习或去导入第一份卷子）。统计均为打开或操作时的实时现算，数据目录文件变动与跨天会自动刷新。
6. **MD / JSON**：只读预览原卷、随卷错题本和全部 JSON / JSONL 真源。

## 数据真源

默认数据目录：`.mistake-notebook/english-srs/`

- `papers.json`：卷子元数据与导入指纹 `import_key`
- `questions.json`：单题唯一正文，按 `stem_key` 去重
- `paper_links.json`：卷子与题目的多对多挂载及本地 BlockID
- `cards.json`：每道错题唯一调度卡，按 `qid` 全局去重
- `attempts.jsonl`：作答流水，只追加，不覆写
- `daily_log.json`：按日聚合 `{ attempts, correct, wrong }`
- `config.json`：答错 / 答对复习策略和顽固阈值
- `rounds.jsonl`：普通轮次完成记录，只追加，不改变错题状态

原卷与随卷错题本默认生成在 `04-项目/英语/试卷/`，可在插件设置中修改。

### 中断恢复与文件移动

提交时，插件先在数据目录写入临时的 `pending-save.json`，保存本次变更、待追加的流水及要同步的笔记。刷新或重启会继续未完成的步骤，按原始流水内容核对已追加部分，成功后清理该文件。看到“操作已记录”时请刷新以继续同步，避免重复提交。若流水末尾与恢复记录冲突，插件会停止并提示核对。

插件运行时会跟随原卷、随卷笔记及所在文件夹的改名。旧路径暂时找不到时保留登记和题卡。收到原卷删除事件时可确认清理，仅被该卷引用的题卡随之移除。数据文件页从磁盘读取 Markdown 原文。

## Markdown 契约

当前采用单向、可检查的资产契约。`.mistake-notebook/english-srs/` 是题目、复习状态、排期和作答流水的唯一状态源。原卷 Markdown 由用户填写，插件生成的原卷草稿在确认导入后会补齐 frontmatter、题目唯一标识和 Block ID。手动打开的 Markdown 仍按用户文件读取。随卷错题本由插件生成并同步。

导入页提供「从原卷模板新建」。点击后插件会读取 `原卷模板.md`，在卷子目录创建并打开一份新的 Markdown。填写题目后回到错题本，点击「读取选中的文件」，插件会按 `## Q1 标题`、题干、`- A. 选项`、`> **答案：**`、`> **解析：**` 和标签行解析题目，再进入原有的检查解析和确认导入流程。模板可以自由调整说明文字和视觉结构，题目标题和答案标记需要保留，保证插件能识别内容。

插件实际使用的模板文件名固定为 `原卷模板.md` 和 `随卷错题本模板.md`。`原卷模板.md` 用于创建可编辑的原卷草稿，也作为文本或 JSON 导入时的原卷生成模板。由插件创建的草稿在确认导入后会按当前模板生成带有 frontmatter、题目 `qid`、卷内 `local_block_id` 和 Block ID 的原卷。用户手动打开的 Markdown 只读取题目内容，不重写原文件。`随卷错题本模板.md` 负责生成和更新复习视图，并写入对应的复习状态元数据。同目录里的 `v2` 或其他变体不会自动参与生成，避免用户无法判断哪份模板正在生效。导入时目标文件已存在会停止并提示处理重复文件。

推荐流程是「从原卷模板新建 → 在 Obsidian 填写题目 → 回到导入页读取选中的文件 → 检查解析 → 确认导入」。模板本身不会把文件登记进错题本，只有最后的「导入卷子」会建立题目、卷子关联和首做记录。

## 开发

```bash
npm install
npm run dev         # 同时监听 TypeScript 与拆分后的 CSS
npm run typecheck   # tsc --noEmit -p tsconfig.test.json（源码 + tests 一起检查）
npm run test:ui     # 视觉硬规范静态门禁（构建前自动执行，18 项）
npm run test:visual # 构建、同步原测试 Vault 并用 Obsidian CLI 做实机验收与截图
npm run test:domain # 领域与调度回归
npm run build       # UI 门禁 + 类型检查 + 生产构建 main.js 与 styles.css
```

调试安装：把本目录复制到 `<vault>/.obsidian/plugins/mistake-notebook/`，或将构建产物 `main.js`、`manifest.json`、`styles.css` 放入同名插件目录后启用。

## 代码结构

```text
src/mistake-notebook/
├── main.ts                  # 插件入口：注册视图、命令、设置页
├── view.ts                  # 五步工作台编排与 Obsidian 交互
├── ui/
│   ├── components.ts        # 状态、空状态、表格、卷卡片模板
│   └── modals.ts            # 单题作答记录与防误勾弹窗
├── styles/
│   ├── index.css            # 样式唯一入口，由 esbuild 生成根 styles.css
│   ├── tokens.css           # Obsidian / ANKS Still 主题令牌及回退值
│   ├── shell.css            # 工作台框架、导航、页脚
│   ├── components.css       # 按钮、表单、标签、表格、统计卡
│   ├── notebook.css         # 随卷答题与判分区
│   ├── review.css           # 复盘库、热力图、源码预览
│   ├── modals.css           # 弹窗
│   └── responsive.css       # 响应式与减少动态效果
├── settings.ts              # 默认值、示例输入、视图 ID
├── settings-tab.ts          # 数据目录 / 卷子目录 / 笔记模板目录 / 启动行为
├── types.ts                 # PRD 数据契约
├── utils.ts                 # 规范化、哈希、日期、路径、转义
├── domain/
│   ├── parser.ts            # PIPE / JSON 批量解析与题型推断
│   ├── grading.ts           # 单选、填空、拼写规范化判分
│   ├── scheduler.ts         # 状态机、到期扫描、轮次统计
│   └── review.ts            # 指标、错误分布与双向链接
└── adapters/
    ├── store.ts             # Vault SSOT 读写、串行事务、JSONL 追加、模板读取与 Templater 渲染
    └── markdown.ts          # 原卷 / 随卷错题本生成与默认模板（{{...}} 占位符）
```

## 笔记模板与 Templater

- 原卷与随卷错题本的正文由 `07-模板/错题本/原卷模板.md`、`随卷错题本模板.md` 渲染，模板缺失时插件按内置默认模板自动创建一份；在设置里把「笔记模板目录」留空则只用内置模板。
- `{{title}}`、`{{paper_id}}`、`{{date}}`、`{{notebook_link}}`、`{{paper_link}}`、`{{total_count}}`、`{{wrong_count}}`、`{{source_hash}}`、`{{updated_at}}`、`{{questions}}`、`{{active_count}}`、`{{active_entries}}`、`{{cleared_count}}`、`{{cleared_entries}}`、`{{mastered_count}}`、`{{mastered_entries}}`、`{{leech_count}}` 由插件填充。结构化模板中的题目 `qid`、`q_type`、`q_tags`、`local_block_id`、答案、解析、复习次数和到期日期写入隐藏 Markdown 契约，Block ID 用于稳定跳转。模板里的 `<% ... %>` 标签在 Templater 已启用时交给 Templater 解析，未启用时保持原样。
- 阅读视图不会展示隐藏契约里的底层字段。页面仍使用题目 `qid` 关联复习卡，卷内 `local_block_id` 关联原卷和随卷错题本，重复题目在不同卷子中复用同一个 `qid`。

## 主题与依赖边界

- UI 继续使用 Obsidian `ItemView`、原生 DOM 模板与 TypeScript；当前没有引入 React、Tailwind 或 CSS-in-JS，避免让换主题连带改写业务逻辑。
- `tokens.css` 优先读取 Obsidian 与 ANKS 所使用 Still 主题的字体、圆角、控件高度、表格密度和动效变量；未启用 Still 时使用内置回退值。
- 不复制 ANKS 的主题文件，也不固定 Still 的 accent 色。插件只引用宿主变量，因此会跟随不同 Vault 的 Obsidian 明暗主题和强调色。
- 根 `styles.css` 是构建产物，只含当前错题本的 `.mn-*` 样式；日常修改请编辑 `src/mistake-notebook/styles/`。旧 `.jd-*` 仪表盘样式不再进入本插件构建。
- 按钮类选择器统一写成 `.mn-root button.mn-*` / `.mn-modal button.mn-*`，以压过 Obsidian 宿主 `button:not(.clickable-icon)` 的默认灰底、固定高度与悬停态；`tests/ui-hygiene.mjs` 会拦截裸写的单类选择器。
- `tests/ui-baseline/` 保存浅色、深色和 `1024px` 窄宽截图基线，供人工对照。
- `domain/`、`adapters/` 与 Vault 数据契约不因 UI 整理而改变。

`prototype/mistake-notebook.html` 保留可交互 HTML 原型，供视觉和流程对照。

## 注意事项

- 插件会把原卷和随卷错题本的结构化数据写入 Markdown。原卷草稿确认导入后按模板生成，复习期只同步随卷错题本和由插件生成的原卷结构。
- 随卷错题本是只读视图，判分只在插件里进行；直接在 Markdown 中修改不会更新 `cards.json`。需要把 Markdown 编辑纳入状态源时，应单独实现字段契约和冲突合并，再开放双向写入。
- `attempts.jsonl` 和 `rounds.jsonl` 只追加，不提供界面编辑入口。
- 同一标题且题目指纹完全相同的批次会被 `import_key` 拦截，避免重复导入；同批重复题干会被跳过。


## 界面约定

- 模块卡片统一采用标准标头：左侧标题与副标题、右侧操作区、末尾 chevron；点击标头或箭头收起/展开，折叠状态保存在本地。
