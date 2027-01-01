import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";

const banner = `/*
 * Mistake Notebook for Obsidian (v1.0.0)
 */`;

const sampleVaultRoot = "obsidian-sample-vault/.obsidian";
const sampleVaultPluginDir = join(sampleVaultRoot, "plugins", "mistake-notebook");

function syncSampleVault(files) {
  return {
    name: "sync-sample-vault",
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length || !existsSync(sampleVaultRoot)) return;
        mkdirSync(sampleVaultPluginDir, { recursive: true });
        for (const file of files) {
          if (existsSync(file)) copyFileSync(file, join(sampleVaultPluginDir, file));
        }
      });
    },
  };
}

const production = process.argv[2] === "production";
const shared = {
  bundle: true,
  logLevel: "info",
  sourcemap: production ? false : "inline",
  minify: production,
};

const jsContext = await esbuild.context({
  ...shared,
  banner: { js: banner },
  entryPoints: ["src/mistake-notebook/main.ts"],
  external: [
    ...builtins,
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
  ],
  format: "cjs",
  target: "es2018",
  treeShaking: true,
  outfile: "main.js",
  plugins: [syncSampleVault(["main.js", "manifest.json"])],
});

const cssContext = await esbuild.context({
  ...shared,
  entryPoints: ["src/mistake-notebook/styles/index.css"],
  outfile: "styles.css",
  plugins: [syncSampleVault(["styles.css"])],
});

if (production) {
  await Promise.all([jsContext.rebuild(), cssContext.rebuild()]);
  await Promise.all([jsContext.dispose(), cssContext.dispose()]);
} else {
  await Promise.all([jsContext.watch(), cssContext.watch()]);
  console.log("Watching TypeScript and CSS for changes...");
}
