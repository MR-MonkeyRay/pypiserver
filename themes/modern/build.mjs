/* Builds welcome.html and simple.html, each with everything it needs inside.
   "--check" only tells whether the two pages match the sources. */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import tailwind from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { build, parseAst } from "vite";

const root = import.meta.dirname, checking = process.argv.includes("--check");
const read = (...path) => readFileSync(join(root, ...path), "utf8");
const pages = {
  welcome: { title: "Python 包索引", budget: 210 },
  simple: { title: "{{PROJECT}} Python 包索引", budget: 430 },
};

/* ---------- Scripts that are safe to put into the pages ---------- */
// Installers and mirrors may read tags even inside scripts, and Bottle runs
// "{{" and lines that start with "%" as Python. So no script keeps a "<" before
// a letter, a "{{" or a line break.
const strings = (node, found = []) => {
  if (Array.isArray(node)) node.forEach((item) => strings(item, found));
  else if (node && typeof node.type === "string") {
    if (node.type === "TemplateElement" || (node.type === "Literal" && (typeof node.value === "string" || node.regex))) found.push(node);
    else Object.values(node).forEach((item) => typeof item === "object" && strings(item, found));
  }
  return found;
};
const quoteText = (text, regex) => text
  // A group called "a" would look like a link: spell its name as an escape.
  .replace(/(\(\?|\\k)<([a-z])(?=\w*>)/gi, (_, before, letter) => `${before}<\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`)
  .replace(/(\(\?|\\k)?(\\*)<(?=[a-z!/?])/gi, (all, group, slashes) => {
    if (regex && group) return all; // A look-behind or a named group.
    return `${group || ""}${slashes.slice(0, slashes.length - (slashes.length % 2))}\\x3c`;
  })
  .replace(/(\\*)\{(?=\{)/g, (all, slashes) => `${slashes.slice(0, slashes.length - (slashes.length % 2))}\\x7b`)
  .replace(/\r?\n/g, "\\n");
const quoteCode = (code) => code.replace(/<(?=[a-z!/?])/gi, "< ").replace(/\{(?=\{)/g, "{ ").replace(/\r?\n/g, " ");
const quote = (source) => {
  const script = source.trim();
  let out = "", from = 0;
  for (const node of strings(parseAst(script)).sort((one, two) => one.start - two.start)) {
    out += quoteCode(script.slice(from, node.start)) + quoteText(script.slice(node.start, node.end), Boolean(node.regex));
    from = node.end;
  }
  out += quoteCode(script.slice(from));
  parseAst(out);
  return out;
};

const bundle = async (page) => {
  const { output } = await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [vue(), tailwind()],
    define: { __VUE_OPTIONS_API__: "false", __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false" },
    build: {
      write: false,
      cssCodeSplit: false,
      assetsInlineLimit: Infinity,
      modulePreload: false,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        input: join(root, "src", page, "main.js"),
        output: { format: "iife", codeSplitting: false, comments: false },
      },
    },
  });
  const style = output.filter((file) => file.fileName.endsWith(".css")).map((file) => file.source).join("").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, " ").trim();
  const scripts = output.filter((file) => file.type === "chunk");
  if (scripts.length !== 1) throw new Error(`${page}: expected one script, got ${scripts.length}`);
  return { style, script: quote(scripts[0].code), modules: Object.keys(scripts[0].modules) };
};

const problems = [];
const save = (name, text) => {
  const target = join(root, name);
  if (checking) {
    if (!existsSync(target) || readFileSync(target, "utf8") !== text) problems.push(`${name} does not match the sources: run "npm run build"`);
  } else writeFileSync(target, text);
};

const used = new Set(["tailwindcss", "daisyui", "@tailwindcss/typography"]);
const made = await Promise.all(Object.keys(pages).map(async (page) => [page, await bundle(page)]));
for (const [page, { style, script, modules }] of made) {
  const { title, budget } = pages[page];
  // Functions, because "$&" in a script would otherwise mean something.
  const text = `${read("src/head.html").replace("%TITLE%", () => title).replace("%STYLE%", () => style)}${read("src", page, "body.html")}<script>${script}</script>\n<i id="end"></i>\n</body>\n</html>\n`;
  const fixed = read("src", page, "body.html") + title;
  const count = (source) => source.match(/\{\{/g)?.length || 0;
  if (count(text) !== count(fixed)) problems.push(`${page}: a library brought "{{" into the page`);
  if (/^\s*(%|<%)/m.test(text)) problems.push(`${page}: a line starts with "%"`);
  if (/<[a-z!/?]/i.test(script)) problems.push(`${page}: the script contains the text of a tag`);
  if (/url\((?!["']?data:)|@import|https?:\/\/(?!www\.w3\.org)/.test(style.replace(/url\((["'])data:.*?\1\)/g, ""))) problems.push(`${page}: the style loads something from elsewhere`);
  const size = Buffer.byteLength(text) / 1024;
  if (size > budget) problems.push(`${page}: ${size.toFixed(0)} KB is more than ${budget} KB`);
  console.log(`${page}.html ${size.toFixed(1)} KB, gzip ${(gzipSync(text).length / 1024).toFixed(1)} KB`);
  save(`${page}.html`, text);
  for (const id of modules) {
    const [, name] = id.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/) || [];
    if (name) used.add(name);
  }
}

const licenses = [...used].sort().map((name) => {
  const { version, license } = JSON.parse(read("node_modules", name, "package.json"));
  const file = readdirSync(join(root, "node_modules", name)).find((item) => /^licen[cs]e/i.test(item));
  if (!file) problems.push(`${name}: no license file`);
  return `${name} ${version} (${license})\n\n${file ? read("node_modules", name, file).trim() : ""}\n`;
});
const font = "Barlow, letters and figures only (OFL-1.1)\n\nCopyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)\nSIL Open Font License 1.1: https://openfontlicense.org\n";
save("LICENSES.txt", `welcome.html and simple.html include the following.\n\n${[font, ...licenses].join(`\n${"-".repeat(72)}\n\n`)}`);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
