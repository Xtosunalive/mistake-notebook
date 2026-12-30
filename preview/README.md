# PRAC2 样稿（preview/prac2-ui-samples 分支，不合入产品）

负责人：xtosun。基线：origin/main `a085b8a`（2.9.2）。截图版本：**v6**（v5 按负责人要求把题卡来源行改为**单题跳转控件**；v6 按负责人要求删去样稿手抄的作答槽/反馈模板，**直接调用 ui/library-answers.ts 的真实 answerField / feedback 换数据渲染**（样稿分支临时 export 这两个纯函数，W2-B 签收后正式提取为共享控件并按宿主参数化 radio name＝07 既有要求）；v2 经独立只读审稿清零 26 处文案问题；v3 补堆叠面板「样稿快照 i/N」标注条；v4 答题面板整体对齐现行标准答题页结构（mn-question-card 题卡头、mn-session-actions kbd 提示行、mn-session-feedback 反馈块）；保留「对账」为仓内既有入口名，五态「已回填/失效/需核对/未提交/待回填」为 contracts/07 待签收用语）。

## 这是什么

用**真实组件 + 真实构建样式（根 styles.css）+ 合成占位数据**渲染的 S1–S11 场景页，对应 contracts/07.md 的 UI-R1-01 … UI-R4-02 与确认包的待拍场景表。组件函数从 `src/mistake-notebook/ui/components.ts`、`domain/grading.ts`、`utils.ts` 直接 import，由 esbuild 打包到 `preview/out/app.js`；未修改任何产品代码。

## 怎么看

```sh
node preview/build.mjs          # 生成 preview/out/*.html
python3 -m http.server 4173     # 在仓库根起服务
# http://127.0.0.1:4173/preview/out/S5.html?theme=dark
```

截图在 `preview/shots/`，命名 `S编号-主题-宽度-图号.png`（主题 light/dark；宽度 1280/390；修订重拍递增 v6）。

## 场景索引

| 图 | 场景 | 引用 UI | 面板 |
|---|---|---|---|
| S1 | 生成确认与回执 | UI-R1-01 | 题库勾选条 / 生成确认框 / 生成回执 |
| S2 | 列表与失效包 | UI-R1-02 | 纸面回填列表（含同名失效包）/ 旧包详情（只读） |
| S3 | 对账与作答历史 | UI-R1-03 | 对账 / 作答记录（手动、未记录） |
| S4 | 三入口同一控件 | UI-R2-01 | 今日复习 / 题库错题作答 / 纸面回填 |
| S5 | 回填录入 | UI-R2-02 | P01 回读选中 / P02 空占位 / P03 错拼未判 |
| S6 | 两值核对与关闭确认 | UI-R2-03 | 学生卷与你的作答 / 有损关闭确认 |
| S7 | 提交前后 | UI-R3-01 | 提交确认 / 结果区（锁定与解析） |
| S8 | 阻止过期提交 | UI-R3-02 | 失效确认与重新读取 |
| S9 | 两种失败 | UI-R3-03 | 未入账可重试 / 已记录待同步 |
| S10 | 来源与整卷 | UI-R4-01 | 来源区 / 题库指定卷定位 |
| S11 | 空错与小屏 | UI-R4-02 | 空态与缺卷警示 / 搜索无匹配 / 加载态 |

## 字段出处对照表（每个元素都有出处，无自造字段）

| 样稿元素 | 出处 |
|---|---|
| 选项卡 `mn-option`、文本作答框 `mn-text-answer`、提交后反馈（verdict/知识点标签/正确答案/解析/已记录作答） | **直接调用真实函数**：`ui/library-answers.ts` 的 `answerField` / `feedback`（样稿分支临时 export，W2-B 正式提取为三入口共享控件；radio name 按宿主隔离为 07 既有要求，样稿脚手架按面板加后缀防同页联动） |
| 标准题卡 `mn-question-card`（`mn-qid` + `mn-question-type` + `mn-session-source`「卷名　卷内第 N 题」+ 作答记录图标） | 复用 `renderReviewSession` 题卡头结构；回填把 qid 槽改为「包内第 N 题 · PNN」 |
| 题干 `mn-stem-text` | 复用现行类 |
| 键盘提示行 `mn-session-actions has-hint`（`mn-kbd` A–C 选择 / ⏎ / Esc） | 复用现行结构；⏎ 在回填中显示「下一题」＝07 契约「Enter 只切到下一题，不默交」 |
| 提交后反馈 `mn-session-feedback`（`mn-feedback-verdict` + `mn-feedback-compare` 你的作答/正确答案 + 解析） | 复用现行结构；verdict 文案「答对了 / 答错了，已加入错题本」为现行文案 |
| 两值核对 `mn-feedback-compare`（学生卷 / 你的作答） | 复用 compare 结构；两个标签词为 07 契约 UI-R2-03 定义 |
| 题卡来源行**可点击**（示例卷一　卷内第 7 题 → 原卷该题） | D4 裁决「插件定位整卷/单题」＋ 07 实作路由 `jumpToNotebook(paperId, qid?)`；与题目详情「打开」（`mn-detail-paper`）同一命令、同一层级纪律（样稿用下划线示意可点击，产品实现复用 mn-detail-paper 的命令接线）。边界：**学生卷 Markdown 文件本身仍无链接**（07「来源用纯文字」仅指文件内容），跳转只存在于插件界面；返回入口见 S10 |
| 提交按钮 `提交答案（N 题）` | 07 契约「状态与提交范围」原文 |
| 题号队列 P01–P03（分段按钮 + 状态） | #98 题号队列意图（07 实作路由：选择性承接，不复制第二套） |
| 五态计数「已回填/失效/需核对/未提交/待回填，全部=五项之和」 | 07 契约「题号互斥状态优先级」原文（**待签收用语**） |
| 来源行「本包选中 N 题 · 全卷 N 题」（S10） | 07 UI-R4-01「按 paperId 去重汇总选取数/登记题数」 |
| 旧包「失效 · 不计入待填」、「转到对账」 | 「失效」为契约五态之一；「对账」为仓内既有入口名（**待裁决是否改名**） |
| 样稿标注（页面顶部灰条、面板「样稿快照 i/N」条） | 纯样稿脚手架（harness），不进产品 |

## 数据 vs 程序边界（P/Q 双号制）

- **落盘数据**（既有文件，零新增库表）：`questions.json`（qid＝题目唯一身份）、`paper_links.json`（`order`＝原卷题号 Q 号）、`practice_packages.json` 的 `items`（`{qid, paperId, order, fingerprint}`，后两项是生成时的**快照**，用于派生副本失效检测）、学生卷/答案卷 Markdown 本体（生成时印上 `### P01` 标题与作答槽）、`attempts.jsonl`（只追加流水）。
- **程序现算（不落盘）**：包内显示序号 P＝`practiceHeading(index)`＝`P${index+1}`（`domain/practice-package.ts`，样稿直接 import 此真实函数）；五态计数、待回填数、失效/缺失判定均为打开时现场派生。
- **无第二本账**：P→qid 不需要也不会发生「对账」——纸上 `### P01` 与登记来自同一次生成事务的同一个 items 数组（单写者）。失效检查比对的是 `order`/`fingerprint` 快照与当前题库，过期即提示重新生成，不猜、不改号。
- **层级**：原卷（源材料）→ 题库（真身）→ 重练包（一级派生实例）。包的 items 只引用 `(qid, paperId)`，永不引用另一个包；重新生成只是新的 items 数组、新位次，qid 与 Q 号不变。
- 样稿夹具 `preview/data.ts` 与真实类型 `types.ts:PracticePackage.items` 同构（修正史：v4 前夹具曾把 order 误建为位次，已纠正为 Q 号快照，P 号改由真实 `practiceHeading` 派生）。

## 复用与脚手架边界

- 复用的真实件：`answerField / feedback`（真实调用）、`actionButton / iconButton / searchBox / emptyState / dataTable / collapsibleCard`、`choiceOptions / choiceKey`、`practiceHeading`、`escapeHtml / formatTime / typeLabel / questionDisplayTitle`、`pagerHtml`、`.mn-option / .mn-text-answer / .mn-suggestion-row / .mn-library-row / .mn-library-view-seg / .mn-app-modal / .mn-plain-status` 等真实类名与 `--mn-*` 令牌。
- 脚手架（`preview/harness.css`，不随产品发布）：宿主模拟（页面底色、`.modal` 外壳、`.theme-dark` 切换、Obsidian 语义色兜底）、场景标注、`display:contents` 的 `.mn-root` 作用域包装。

## 给 W3 的两个实现注记（样稿过程中发现）

1. `.mn-root .mn-text-answer`、`.mn-root .mn-library-view-seg button.mn-text-seg-btn`、选项 `is-correct/is-wrong` 等样式作用域在 `.mn-root` 或 `.mn-library-answer-card` 下；AppModal 内容只有 `.mn-modal`。W3 在弹窗内复用这些控件时需要补 `.mn-modal` 作用域规则（#98 在 library.css +256 行的做法可参考），否则控件在弹窗内退化为浏览器默认样式。
2. `formatTime` 输出本地时间（样例数据 09:12Z 显示为 17:12）。列表文案若要展示「生成时间」，与用户确认时区口径即可，非本样稿阻塞。
