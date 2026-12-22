// Builds the page that Jira shows: static/app/src into static/app/build.
//   node scripts/build.mjs          for Forge, without the browser mock
//   node scripts/build.mjs --mock   keeps the mock, for opening the build on localhost
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { build } from "esbuild";

const app = join(dirname(fileURLToPath(import.meta.url)), "../static/app");
const out = join(app, "build");
const keepMock = process.argv.includes("--mock");

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#2B3FE0" d="M3 2h13l5 5v15H3z"/><path fill="none" stroke="#fff" stroke-width="2" stroke-linecap="square" d="M15.8 9.2A5.2 5.2 0 1 0 17 13.4M17.2 6.8v3.4h-3.5"/></svg>\n`;

// The stylesheets are the ones the development page links to, in the same order.
const page = await readFile(join(app, "index.html"), "utf8");
const LINK = /[ \t]*<link rel="stylesheet" href="([^"]+)">\r?\n?/g;
const styles = [...page.matchAll(LINK)].map((m) => m[1]);
const SCRIPT = /<script type="module" src="([^"]+)"><\/script>/;
const main = SCRIPT.exec(page)?.[1];
if (!styles.length || !main) throw new Error("index.html no longer links its styles and script in the expected form");

const forForge = {
  name: "for-forge",
  setup(b) {
    if (!keepMock) {
      b.onLoad({ filter: /[\\/]static[\\/]app[\\/]src[\\/]mock\.js$/ }, () => ({
        contents: `export const handle = () => ({ ok: false, error: { code: "NO_BACKEND", message: "Open Recourse from inside Jira to see your data." } });`,
      }));
    }
  },
};

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  stdin: { contents: [...styles, main].map((f) => `import ${JSON.stringify(f)};`).join("\n"), resolveDir: app, sourcefile: "entry.js" },
  outfile: join(out, "app.js"),
  bundle: true, minify: true, format: "iife", platform: "browser", target: "es2022",
  loader: { ".woff2": "file" }, assetNames: "fonts/[name]-[hash]", legalComments: "none",
  plugins: [forForge], logLevel: "warning",
});

let first = true;
const html = page
  .replace(LINK, () => { const tag = first ? '  <link rel="stylesheet" href="./app.css">\n' : ""; first = false; return tag; })
  .replace(SCRIPT, '<script src="./app.js"></script>');
// Forge's content policy blocks inline code, so a build that has any must not pass.
if (/<script(?![^>]*\ssrc=)|<style|\sstyle=|\son[a-z]+=|(?:src|href)="(?:\/|https?:)/i.test(html)) throw new Error("The built page has inline code or a path that is not relative");
await writeFile(join(out, "index.html"), html);
await writeFile(join(out, "icon.svg"), ICON);
console.log(`Built static/app/build${keepMock ? " with the mock" : ""}`);
