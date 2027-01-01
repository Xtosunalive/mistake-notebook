# AGENTS.md — mistake-notebook 施工宪章与顺序路由（≤ 80 行）

> **优先级**：本文件 > 仓内其他说明文档。领域类型以 `src/mistake-notebook/types.ts` 为真身，样式令牌以 `src/mistake-notebook/styles/tokens.css` 与 `tests/ui-hygiene.mjs` 为真身，运行契约以 `README.md` 为真身。

---

## 1. 单仓闭环与自动发版纪律
```
Issue（定边界） → 独立分支 + Conventional Commits（干活） → PR（交接闸门） → CI（自动质检） → 人工 Squash 合并 → Release Please 自动发版
```
- **唯一事实源**：执行状态只认 `origin/main` 与 GitHub 的 Issue / PR / CI；`main` 永远保持可构建、可测试的稳定态，禁止直接向 `main` 推送业务改动。
- **提交与 PR 前缀（Conventional Commits）**：
  - `fix:` 修缺陷（自动升补丁位 `1.0.0 → 1.0.1`）
  - `feat:` 新功能（自动升次版本 `1.0.0 → 1.1.0`）
  - `feat!:` 不兼容变更（升主版本 `1.0.0 → 2.0.0`）
  - `chore:` / `docs:` / `test:` / `ci:` 工程杂项、文档、测试与 CI（不触发发版）
- **合并与发版**：AI 只推分支开 PR，由用户在 GitHub 统一用 **Squash and merge** 合并；合入 `main` 后由 `release-please` 自动维护 `package.json`、`manifest.json`、`CHANGELOG.md`、Git Tag 与 GitHub Release。
- **开发机默认工作流（避免空转与测到旧包）**：
  - **主目录优先**：常规需求直接在主目录拉分支开发（1 需求 = 1 分支 + 1 PR，不强拆强依赖串行包），仅在明确并行多任务时才开外部 worktree。
  - **构建即同步**：`npm run dev` / `npm run build` / `npm run verify` 会自动将 `main.js`、`styles.css`、`manifest.json` 同步到本仓 `obsidian-sample-vault/.obsidian/plugins/mistake-notebook/`（不动 `data.json`）；AI 交付前必须确认示例库已是最新构建，开发机不要求用户从 GitHub Releases 下载安装。
  - **合后即收尾**：PR 合并后及时将主目录切回 `main` 拉取最新代码，并清理已合入的临时分支与 worktree。
- **看板与脱敏纪律**：
  - 严禁 `gh issue close` 或在 commit / PR 中写 `fixes/closes/resolves #N`（只写 `#N`）。
  - 零本机绝对路径、零密钥、零真实个人笔记内容入库。
  - 改产品语义、数据契约、安全边界或新增依赖前，必须先请示用户。

---

## 2. 动键盘前 4 问提纲（≤ 10 行，用户点头再写业务代码）
每次非琐碎改动前，先向用户给出简明提纲：
1. **改哪些文件**（避免向已高压的大文件继续堆无关逻辑）。
2. **契约与参考**（沿用现有 Vault SSOT / 样式令牌 / 共享组件，不凭空发明新套路）。
3. **明确不改什么**（划清范围边界，零顺手重构）。
4. **补哪几条测试**（域测试、UI 静态门禁或真机冒烟）。

---

## 3. 五条不可突破的代码铁律
1. **SSOT 与只增流水**：`.mistake-notebook/english-srs/` 是唯一状态源；所有写盘必须走 `MistakeNotebookStore.serialize` 串行队列；`attempts.jsonl` 与 `rounds.jsonl` 只追加、不覆写；不主动破坏用户手动编写的原卷 Markdown。
2. **跨平台安全（macOS / Windows）**：Vault 内部路径统一 `/`（`cleanFolder`/`joinPath`/`normalizePath`）；文件名经 `safeFileName` 过滤控制字符、末尾空格/点号与 Windows 保留名；文本/JSON 读取剥离 UTF-8 BOM 并兼容 `\r\n` / `\r`。
3. **UI 令牌与静态门禁**：样式只改 `src/mistake-notebook/styles/`（根 `styles.css` 为构建产物）；字阶/圆角/颜色/边框只引用 `--mn-*` 令牌；按钮选择器必须写成 `.mn-root button.mn-*` / `.mn-modal button.mn-*`；改动界面必过 `npm run test:ui`。
4. **范围纯净与零兼容层**：严格按 Issue 边界施工；废弃代码/样式整链清理，不留死分支。
5. **五态实证分级与未验说明**：交付证据统一标明 `设计基线` / `已写盘` / `已单测` / `运行时已验证` / `待验证`，严禁将「已单测」混报为「运行时已验证」，PR 必附「本次未验什么」。

---

## 4. 本地门禁与常用命令
首次克隆或初始化后启用本地 Git 钩子：
```bash
npm run hooks:install
```
提交与推送前必跑一键门禁（`pre-push` 也会自动执行）：
```bash
npm run verify      # test:ui + typecheck + test:domain + build
npm run test:visual # 涉及界面交互变更时，按需用 Obsidian CLI 实机验收并核对截图
```
- **改动目录 → 必补验证速查**：
  - `src/mistake-notebook/domain/` 或 `utils.ts`：必补 `tests/domain-acceptance.ts` 并过 `npm run verify`。
  - `src/mistake-notebook/styles/` 或 `ui/` / `view.ts`：必过 `npm run test:ui` 与 `npm run build`；涉及视觉布局变更须跑 `npm run test:visual` 或在 PR「本次未验什么」写明原因。
  - `src/mistake-notebook/adapters/`：必保证串行写盘、BOM/CRLF 容错与零副作用失败回退。
