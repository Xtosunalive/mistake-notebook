import esbuild from "esbuild";
import process from "process";
import builtins from "builtin-modules";

const banner = `/*
 * J Dashboard Mistake Notebook for Obsidian (v1.0.0)
 */`;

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
});

const cssContext = await esbuild.context({
  ...shared,
  entryPoints: ["src/mistake-notebook/styles/index.css"],
  outfile: "styles.css",
});

if (production) {
  await Promise.all([jsContext.rebuild(), cssContext.rebuild()]);
  await Promise.all([jsContext.dispose(), cssContext.dispose()]);
} else {
  await Promise.all([jsContext.watch(), cssContext.watch()]);
  console.log("Watching TypeScript and CSS for changes...");
}
