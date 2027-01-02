/* Zero-dependency deterministic builder for welcome.html, simple.html, and LICENSES.txt.
   Runs identically across Node >= 18 without external npm packages. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { gzipSync } from "node:zlib";

if (Number(process.versions.node.split(".")[0]) < 18) {
  throw Error("Building the modern theme requires Node.js 18 or newer");
}

const root = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(root, "src");
const checking = process.argv.includes("--check");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const pages = {
  welcome: { title: "Python 包索引", budget: 120, gzipBudget: 36 },
  simple: { title: "{{PROJECT}} Python 包索引", budget: 140, gzipBudget: 45 },
};

/* ---------- Deterministic Local ES Module Bundler ---------- */
// The theme uses static imports and immutable exports only. Keep private
// names inside their modules while sharing named bindings without getters.
function bundleModules(entry) {
  const seen = new Map();
  const chunks = [];
  const bindings = new Set();
  function walk(file, defaultName) {
    if (seen.has(file)) return seen.get(file);
    const names = [];
    let code = readFileSync(file, "utf8");
    code = code.replace(/^import\s+([\s\S]+?)\s+from\s+"(\.[^"]+)";$/gm, (_, spec, path) => {
      const list = spec.startsWith("{") ? spec.slice(1, -1).split(",").map(v => v.trim()).filter(Boolean) : [spec];
      const exports = walk(resolve(dirname(file), path), spec.startsWith("{") ? null : spec);
      for (const name of list) if (!exports.includes(name)) throw Error(`Missing import ${name} from ${path}`);
      return "";
    });
    code = code.replace(/^export default (?!function )/gm, () => {
      if (!defaultName) throw Error(`Missing default import for ${file}`);
      return `export const ${defaultName} = `;
    });
    code = code.replace(/^export (?:default )?((?:async )?function|const) (\w+)/gm, (_, kind, name) => {
      if (bindings.has(name)) throw Error(`Duplicate theme export ${name}`);
      bindings.add(name);
      names.push(name);
      return `${kind} ${name}`;
    });
    seen.set(file, names);
    const exports = `{${names.join(",")}}`;
    chunks.push(names.length ? `const ${exports}=(()=>{${code}\nreturn ${exports};})();` : code);
    return names;
  }
  walk(entry);
  return `(function(){"use strict";${chunks.join("\n")}})();`;
}

/* ---------- Deterministic CSS Minifier ---------- */
function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,>~])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

/* ---------- Escape & Compact Inline <script> for Bottle & PEP 503 ----------
   1. Strips comments and redundant whitespace outside literals.
   2. Escapes "<" before [a-zA-Z!/?] so mirrors/installers never parse tags inside <script>.
   3. Escapes "{{" so Bottle never evaluates JS braces in welcome.html.
   4. Emits a single line so no line ever starts with "%" or "<%". */
function quoteScript(source) {
  const s = source.trim();
  const n = s.length;
  let out = "";
  let i = 0;
  let canRegex = true;
  let pendingNewline = false;
  const tplStack = [];

  const isIdStart = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "$";
  const isIdPart = (c) => isIdStart(c) || (c >= "0" && c <= "9");

  function flushSpace(nextChar) {
    if (!out) {
      pendingNewline = false;
      return;
    }
    const prev = out[out.length - 1];
    if (pendingNewline) {
      pendingNewline = false;
      const isPostfixIncDec = out.endsWith("++") || out.endsWith("--");
      // Preserve space/semicolon safety across line breaks when ASI could apply
      if ((!"{};,:([?!&|+-*/%=<>~^".includes(prev) || isPostfixIncDec) && !"};,):.?&|".includes(nextChar)) {
        out += "\n";
        return;
      }
    }
    if (
      (isIdPart(prev) && isIdPart(nextChar)) ||
      (prev === "+" && nextChar === "+") ||
      (prev === "-" && nextChar === "-") ||
      (prev === "<" && /[a-z!/?]/i.test(nextChar)) ||
      (prev === "{" && nextChar === "{")
    ) {
      out += " ";
    }
  }

  function readString(quote) {
    let chunk = quote;
    i += 1;
    while (i < n) {
      const ch = s[i];
      if (ch === "\\") {
        chunk += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === quote) {
        chunk += quote;
        i += 1;
        break;
      }
      if (ch === "<") chunk += "\\x3c";
      else if (ch === "{" && s[i + 1] === "{") chunk += "\\x7b";
      else if (ch === "\n") chunk += "\\n";
      else if (ch === "\r") chunk += "\\r";
      else chunk += ch;
      i += 1;
    }
    return chunk;
  }

  function readTemplateChunk(isStart) {
    let chunk = isStart ? "`" : "}";
    i += 1;
    while (i < n) {
      const ch = s[i];
      if (ch === "\\") {
        chunk += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "`") {
        chunk += "`";
        i += 1;
        canRegex = false;
        return chunk;
      }
      if (ch === "$" && s[i + 1] === "{") {
        chunk += "${";
        i += 2;
        tplStack.push(0);
        canRegex = true;
        return chunk;
      }
      if (ch === "<") chunk += "\\x3c";
      else if (ch === "{" && s[i + 1] === "{") chunk += "\\x7b";
      else if (ch === "\n") chunk += "\\n";
      else if (ch === "\r") chunk += "\\r";
      else chunk += ch;
      i += 1;
    }
    return chunk;
  }

  function readRegex() {
    let chunk = "/";
    i += 1;
    let inClass = false;
    while (i < n) {
      const ch = s[i];
      if (ch === "\\") {
        chunk += s.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === "[") inClass = true;
      else if (ch === "]") inClass = false;
      else if (ch === "/" && !inClass) {
        chunk += "/";
        i += 1;
        while (i < n && isIdPart(s[i])) {
          chunk += s[i];
          i += 1;
        }
        break;
      }
      if (ch === "<" && /[a-z!/?]/i.test(s[i + 1] || "")) {
        if (chunk.endsWith("(?") && (s[i + 1] === "=" || s[i + 1] === "!")) {
          if (s[i + 1] === "!") throw new Error("Avoid (?<! in inline bundle regexes");
          chunk += ch;
        } else {
          chunk += "\\x3c";
        }
      } else if (ch === "{" && s[i + 1] === "{") {
        chunk += "\\x7b";
      } else {
        chunk += ch;
      }
      i += 1;
    }
    canRegex = false;
    return chunk;
  }

  const regexKeywords = new Set([
    "return", "throw", "case", "delete", "void", "typeof",
    "instanceof", "in", "of", "new", "yield", "await", "else", "do"
  ]);

  while (i < n) {
    const ch = s[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      if (ch === "\n" || ch === "\r") pendingNewline = true;
      i += 1;
      continue;
    }
    if (ch === "/" && s[i + 1] === "/") {
      i += 2;
      while (i < n && s[i] !== "\n") i += 1;
      pendingNewline = true;
      continue;
    }
    if (ch === "/" && s[i + 1] === "*") {
      i += 2;
      while (i < n && !(s[i] === "*" && s[i + 1] === "/")) {
        if (s[i] === "\n") pendingNewline = true;
        i += 1;
      }
      i += 2;
      continue;
    }

    flushSpace(ch);

    if (ch === "'" || ch === "\"") {
      out += readString(ch);
      canRegex = false;
      continue;
    }
    if (ch === "`") {
      out += readTemplateChunk(true);
      continue;
    }
    if (ch === "}" && tplStack.length > 0 && tplStack[tplStack.length - 1] === 0) {
      tplStack.pop();
      out += readTemplateChunk(false);
      continue;
    }
    if (ch === "{") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1] += 1;
      out += "{";
      i += 1;
      canRegex = true;
      continue;
    }
    if (ch === "}") {
      if (tplStack.length > 0) tplStack[tplStack.length - 1] -= 1;
      out += "}";
      i += 1;
      canRegex = false;
      continue;
    }
    if (ch === "/") {
      if (canRegex) {
        out += readRegex();
        continue;
      }
      out += "/";
      i += 1;
      canRegex = true;
      continue;
    }
    if (ch === "<") {
      out += /[a-z!/?]/i.test(s[i + 1] || "") ? "< " : "<";
      i += 1;
      canRegex = true;
      continue;
    }
    if (isIdStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdPart(s[i])) i += 1;
      const word = s.slice(start, i);
      out += word;
      canRegex = regexKeywords.has(word);
      continue;
    }
    if (ch >= "0" && ch <= "9") {
      const start = i;
      i += 1;
      while (i < n && /[0-9a-fA-FxXoObBeE._]/.test(s[i])) i += 1;
      out += s.slice(start, i);
      canRegex = false;
      continue;
    }
    out += ch;
    if (ch === ")" || ch === "]") {
      canRegex = false;
    } else if (ch === "+" && s[i + 1] === "+") {
      out += "+";
      i += 1;
      canRegex = false;
    } else if (ch === "-" && s[i + 1] === "-") {
      out += "-";
      i += 1;
      canRegex = false;
    } else {
      canRegex = true;
    }
    i += 1;
  }

  // Ensure no line after ASI newline starts with "%"
  const safeLines = out.replace(/\n(?=\s*%)/g, " ");
  new vm.Script(safeLines);
  return safeLines;
}

const style = minifyCss(read("src/base.css"));
const problems = [];

const save = (name, text) => {
  const target = join(root, name);
  if (checking) {
    if (!existsSync(target) || readFileSync(target, "utf8") !== text) {
      problems.push(`${name} does not match the sources: run "npm run build"`);
    }
  } else if (!existsSync(target) || readFileSync(target, "utf8") !== text) {
    writeFileSync(target, text);
  }
};

const bannedWords = [
  "只读", "Read-only", "read-only", "仅查询",
  "twine", "源码仓库", "项目主页", "架构文档",
  "global.index-url", "--default-index"
];

for (const page of Object.keys(pages)) {
  const rawBundle = bundleModules(join(srcRoot, page, "main.js"));
  const script = quoteScript(rawBundle);
  const { title, budget, gzipBudget } = pages[page];
  const bodyHtml = read("src", page, "body.html");
  const text = `${read("src/head.html").replace("%TITLE%", () => title).replace("%STYLE%", () => style)}${bodyHtml}<script>${script}</script>\n<i id="end"></i>\n</body>\n</html>\n`;

  const fixed = bodyHtml + title;
  const countBraces = (src) => src.match(/\{\{/g)?.length || 0;
  if (countBraces(text) !== countBraces(fixed)) problems.push(`${page}: script or style introduced "{{" into the page`);
  if (/^\s*(%|<%)/m.test(text)) problems.push(`${page}: a line starts with "%"`);
  if (/<[a-z!/?]/i.test(script)) problems.push(`${page}: the script contains a tag-like "<" sequence`);
  if (/url\((?!["']?data:)|@import|https?:\/\/(?!www\.w3\.org)/.test(style.replace(/url\((["'])data:.*?\1\)/g, ""))) {
    problems.push(`${page}: the style loads an external resource`);
  }
  for (const word of bannedWords) {
    if (text.includes(word)) problems.push(`${page}: contains prohibited term "${word}"`);
  }
  const size = Buffer.byteLength(text) / 1024;
  if (size > budget) problems.push(`${page}: ${size.toFixed(1)} KB exceeds ${budget} KB budget`);
  const gzip = gzipSync(text).length / 1024;
  if (gzip > gzipBudget) problems.push(`${page}: gzip exceeds ${gzipBudget} KiB`);
  console.log(`${page}.html ${size.toFixed(1)} KiB, gzip ${gzip.toFixed(1)} KiB`);
  save(`${page}.html`, text);
}

const licenseText = [
  "welcome.html and simple.html are self-contained first-party builds from themes/modern/src.",
  "No third-party runtime JavaScript, CSS, or font assets are bundled.",
  "",
  "License: MIT (same as pypiserver).",
  "",
].join("\n");
save("LICENSES.txt", licenseText);

if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
