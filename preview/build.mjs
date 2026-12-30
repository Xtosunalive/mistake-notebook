/**
 * 样稿构建脚本（仅 preview 分支）：用 esbuild 打包真实组件 + 场景，
 * 生成 preview/out/S*.html（引用根 styles.css 构建产物）。
 * 用法：node preview/build.mjs
 */

import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

await build({
  entryPoints: [join(here, "harness.ts")],
  bundle: true,
  format: "iife",
  target: "es2020",
  platform: "browser",
  outfile: join(here, "out", "app.js"),
  alias: { obsidian: join(here, "obsidian-stub.ts") },
  logLevel: "error",
});

mkdirSync(join(here, "out"), { recursive: true });

const scenarioIds = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11"];
const cacheBust = Date.now().toString(36);
for (const id of scenarioIds) {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="scenario" content="${id}">
<title>${id} · PRAC2 样稿</title>
<link rel="stylesheet" href="../../styles.css?v=${cacheBust}">
<link rel="stylesheet" href="../harness.css?v=${cacheBust}">
</head>
<body>
<header id="hn-head"></header>
<main id="mount"></main>
<script src="app.js?v=${cacheBust}"></script>
</body>
</html>
`;
  writeFileSync(join(here, "out", `${id}.html`), html);
}

console.log(`preview: built app.js and ${scenarioIds.length} pages into preview/out/`);
