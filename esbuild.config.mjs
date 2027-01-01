import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";

const banner = `/*
 * Mistake Notebook for Obsidian (v1.0.0)
 */`;

const sampleVaultRoot = "obsidian-sample-vault/.obsidian";
const sampleVaultPluginDir = join(sampleVaultRoot, "plugins", "mistake-notebook");
const manifestAbs = resolve("manifest.json");
const buildOutputs = ["main.js", "styles.css"];

function bundleAndSyncSampleVault() {
  return {
    name: "bundle-and-sync-sample-vault",
    setup(build) {
      build.onLoad({ filter: /main\.ts$/ }, (args) => {
        return {
          contents: readFileSync(args.path, "utf8"),
          loader: "ts",
          watchFiles: [manifestAbs],
        };
      });
      build.onEnd((result) => {
        if (result.errors.length) return;
        const manifestBytes = readFileSync(manifestAbs);
        JSON.parse(manifestBytes.toString("utf8"));
        const outputFiles = new Map();
        for (const file of result.outputFiles) {
          outputFiles.set(basename(file.path), file.contents);
        }
        const releaseFiles = new Map();
        for (const file of buildOutputs) {
          releaseFiles.set(resolve(file), outputFiles.get(file));
        }
        if (existsSync(sampleVaultRoot)) {
          mkdirSync(sampleVaultPluginDir, { recursive: true });
          for (const file of [...buildOutputs, "manifest.json"]) {
            releaseFiles.set(
              resolve(join(sampleVaultPluginDir, file)),
              file === "manifest.json" ? manifestBytes : outputFiles.get(file),
            );
          }
        }
        const oldBytes = new Map();
        const tmpFiles = new Map();
        const renamedFiles = [];
        try {
          try {
            for (const [target] of releaseFiles) {
              if (existsSync(target)) oldBytes.set(target, readFileSync(target));
            }
            for (const [target, bytes] of releaseFiles) {
              const tmp = `${target}.${process.pid}.tmp`;
              tmpFiles.set(target, tmp);
              writeFileSync(tmp, bytes);
            }
            for (const [target, tmp] of tmpFiles) {
              renameSync(tmp, target);
              renamedFiles.push(target);
            }
          } catch (error) {
            for (const target of renamedFiles.reverse()) {
              if (!oldBytes.has(target)) {
                if (existsSync(target)) rmSync(target);
              } else {
                writeFileSync(target, oldBytes.get(target));
              }
            }
            throw error;
          }
        } finally {
          for (const tmp of tmpFiles.values()) {
            if (existsSync(tmp)) rmSync(tmp);
          }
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
  outdir: ".",
  write: false,
};

const context = await esbuild.context({
  ...shared,
  banner: { js: banner },
  entryPoints: {
    main: "src/mistake-notebook/main.ts",
    styles: "src/mistake-notebook/styles/index.css",
  },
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
  plugins: [bundleAndSyncSampleVault()],
});

if (production) {
  try {
    await context.rebuild();
  } finally {
    await context.dispose();
  }
} else {
  await context.watch();
  console.log("Watching TypeScript and CSS for changes...");
}
