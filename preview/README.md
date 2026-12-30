# PRAC2 样稿（preview/prac2-ui-samples 分支，不合入产品）

负责人：xtosun。基线：origin/main `a085b8a`（2.9.2）。截图版本：**v3**（v1 经独立只读审稿清零 26 处文案问题得 v2；v2 经负责人反馈，为堆叠快照面板补「样稿快照 i/N · 状态名」标注条——各面板是不同状态的独立弹窗快照，真实产品同一时刻只显示其中一个；保留「对账」为仓内既有入口名，五态「已回填/失效/需核对/未提交/待回填」为 contracts/07 待签收用语）。

## 这是什么

用**真实组件 + 真实构建样式（根 styles.css）+ 合成占位数据**渲染的 S1–S11 场景页，对应 contracts/07.md 的 UI-R1-01 … UI-R4-02 与确认包的待拍场景表。组件函数从 `src/mistake-notebook/ui/components.ts`、`domain/grading.ts`、`utils.ts` 直接 import，由 esbuild 打包到 `preview/out/app.js`；未修改任何产品代码。

## 怎么看

```sh
node preview/build.mjs          # 生成 preview/out/*.html
python3 -m http.server 4173     # 在仓库根起服务
# http://127.0.0.1:4173/preview/out/S5.html?theme=dark
```

截图在 `preview/shots/`，命名 `S编号-主题-宽度-图号.png`（主题 light/dark；宽度 1280/390；修订重拍递增 v3）。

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

## 复用与脚手架边界

- 复用的真实件：`actionButton / iconButton / searchBox / emptyState / dataTable / collapsibleCard`、`choiceOptions / choiceKey`、`escapeHtml / formatTime / typeLabel / questionDisplayTitle`、`pagerHtml`、`.mn-option / .mn-text-answer / .mn-suggestion-row / .mn-library-row / .mn-library-view-seg / .mn-app-modal / .mn-plain-status` 等真实类名与 `--mn-*` 令牌。
- 脚手架（`preview/harness.css`，不随产品发布）：宿主模拟（页面底色、`.modal` 外壳、`.theme-dark` 切换、Obsidian 语义色兜底）、场景标注、`display:contents` 的 `.mn-root` 作用域包装。

## 给 W3 的两个实现注记（样稿过程中发现）

1. `.mn-root .mn-text-answer`、`.mn-root .mn-library-view-seg button.mn-text-seg-btn`、选项 `is-correct/is-wrong` 等样式作用域在 `.mn-root` 或 `.mn-library-answer-card` 下；AppModal 内容只有 `.mn-modal`。W3 在弹窗内复用这些控件时需要补 `.mn-modal` 作用域规则（#98 在 library.css +256 行的做法可参考），否则控件在弹窗内退化为浏览器默认样式。
2. `formatTime` 输出本地时间（样例数据 09:12Z 显示为 17:12）。列表文案若要展示「生成时间」，与用户确认时区口径即可，非本样稿阻塞。
