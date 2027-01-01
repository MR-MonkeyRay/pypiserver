/* Zero-dependency deterministic builder for welcome.html, simple.html, and LICENSES.txt.
   Runs identically across Node >= 18 without external npm packages. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { gzipSync } from "node:zlib";

const root = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(root, "src");
const checking = process.argv.includes("--check");
const read = (...parts) => readFileSync(join(root, ...parts), "utf8");

const pages = {
  welcome: { title: "Python 包索引", budget: 120 },
  simple: { title: "{{PROJECT}} Python 包索引", budget: 140 },
};

/* ---------- Deterministic Local ES Module Bundler ---------- */
function modVarName(absPath) {
  const rel = relative(srcRoot, absPath).replace(/\\/g, "/").replace(/\.js$/, "");
  return "__m_" + rel.replace(/[^a-zA-Z0-9_]/g, "_");
}

function bundleModules(entryAbs) {
  const visited = new Set();
  const ordered = [];

  function walk(fileAbs) {
    if (visited.has(fileAbs)) return;
    visited.add(fileAbs);
    const code = readFileSync(fileAbs, "utf8");
    const importRe = /^\s*import\s+([\s\S]+?)\s+from\s+["'](\.[^"']+)["'];?\s*$/gm;
    let m;
    while ((m = importRe.exec(code)) !== null) {
      const depAbs = resolve(dirname(fileAbs), m[2]);
      walk(depAbs);
    }
    ordered.push(fileAbs);
  }

  walk(entryAbs);

  const chunks = [];
  for (const fileAbs of ordered) {
    const varName = modVarName(fileAbs);
    let code = readFileSync(fileAbs, "utf8");
    const exportsList = [];

    // Transform static relative imports
    code = code.replace(/^\s*import\s+([\s\S]+?)\s+from\s+["'](\.[^"']+)["'];?\s*$/gm, (_, spec, rel) => {
      const depVar = modVarName(resolve(dirname(fileAbs), rel));
      const trimmed = spec.trim();
      if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
        const bindings = trimmed
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((part) => {
            const asMatch = part.match(/^(\w+)\s+as\s+(\w+)$/);
            return asMatch ? `${asMatch[1]}: ${asMatch[2]}` : part;
          })
          .join(", ");
        return `const { ${bindings} } = ${depVar};`;
      }
      return `const ${trimmed} = ${depVar}.default;`;
    });

    // Transform exports
    code = code.replace(/^\s*export\s+default\s+function\s+(\w+)/gm, (_, fnName) => {
      exportsList.push(`default: () => ${fnName}`);
      return `function ${fnName}`;
    });
    code = code.replace(/^\s*export\s+default\s+/gm, () => {
      exportsList.push("default: () => __default_export");
      return "const __default_export = ";
    });
    code = code.replace(/^\s*export\s+(?:async\s+)?function\s+(\w+)/gm, (full, fnName) => {
      exportsList.push(`${fnName}: () => ${fnName}`);
      return full.replace(/^\s*export\s+/, "");
    });
    code = code.replace(/^\s*export\s+(const|let|var)\s+([a-zA-Z_$][\w$]*)/gm, (_, kind, id) => {
      exportsList.push(`${id}: () => ${id}`);
      return `${kind} ${id}`;
    });

    const getters = exportsList
      .map((item) => {
        const [k, fn] = item.split(": () => ");
        return `get ${k}(){return ${fn};}`;
      })
      .join(",");

    const isEntry = fileAbs === entryAbs;
    if (isEntry && !exportsList.length) {
      chunks.push(`(()=>{${code}\n})();`);
    } else {
      chunks.push(`const ${varName}=(()=>{${code}\nreturn {${getters}};})();`);
    }
  }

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
  } else {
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
  const { title, budget } = pages[page];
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
  console.log(`${page}.html ${size.toFixed(1)} KB, gzip ${(gzipSync(text).length / 1024).toFixed(1)} KB`);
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
