/* A project description as safe HTML. It comes from whoever uploaded the
   package, so nothing in it may run, load or point at this server. */
import DOMPurify from "dompurify";
import { Marked } from "marked";
import { t } from "./i18n.js";

// Headings go below the name of the project.
const marked = new Marked({ gfm: true, walkTokens: (token) => {
  if (token.type === "heading") token.depth = Math.min(6, token.depth + 1);
} });

const label = (kind) => t(({ hint: "tip", attention: "note" })[kind] || kind);
const inset = (text) => text.replace(/^(?: {2,4}|\t)/gm, "").trim();
/** reStructuredText, the older format: turn its common parts into Markdown. */
export const fromRst = (source) => source
  .replace(/^\.\. code(?:-block)?::.*\n(?:[ \t]+:.*\n)*/gm, "::\n")
  .replace(/^\.\. (note|warning|important|tip|caution|danger|hint|attention)::[ \t]*(.*(?:\n(?:[ \t].*|(?=\n[ \t]+\S)))*)/gim,
    (_, kind, text) => `> **${label(kind.toLowerCase())}** ${inset(text).replace(/\n/g, "\n> ")}\n`)
  .replace(/^\.\. .*(?:\n[ \t].*)*\n?/gm, "")
  .replace(/^(?:([=\-~^"'*+#`])\1{2,}\n)?[ \t]*(\S.*)\n([=\-~^"'*+#`])\3{2,}[ \t]*$/gm, "## $2")
  .replace(/::[ \t]*\n[ \t]*\n((?:[ \t].*(?:\n|$)|\n)+)/g, (_, code) => `:\n\n\`\`\`\n${code.replace(/^( {2,4}|\t)/gm, "").trimEnd()}\n\`\`\`\n`)
  .replace(/^:$/gm, "")
  .replace(/`([^`<\s][^`<]*)<([^>`\n]+)>`__?/g, (_, title, url) => `[${title.trimEnd()}](${url})`)
  // Consume even unterminated role chains once, not again at every colon.
  .replace(/:(?:[a-z]+:)+(?:`([^`\n]+)`)?/g, (raw, role) => role ? `\`${role}\`` : raw)
  .replace(/\|[\w -]+\|/g, "");

const allowed = {
  ALLOWED_TAGS: ["h2", "h3", "h4", "h5", "h6", "p", "a", "ul", "ol", "li", "blockquote", "code", "pre", "em", "strong", "b", "i", "del", "s", "kbd", "sub", "sup", "br", "hr", "table", "thead", "tbody", "tr", "th", "td", "dl", "dt", "dd", "details", "summary", "div", "span"],
  ALLOWED_ATTR: ["href", "align", "colspan", "rowspan", "start"],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
  RETURN_DOM_FRAGMENT: true,
};
export const render = (body, type) => {
  const plain = /plain/i.test(type), markdown = /markdown/i.test(type);
  if (plain) {
    const text = document.createElement("pre");
    text.textContent = body;
    return text;
  }
  const page = DOMPurify.sanitize(marked.parse(markdown ? body : fromRst(body)), allowed);
  for (const link of page.querySelectorAll("a")) {
    // Anchors and relative links would lead to pages that are not here.
    if (/^https?:\/\//i.test(link.getAttribute("href") || "")) link.rel = "noopener noreferrer";
    else link.removeAttribute("href");
  }
  // Pictures are left out, and so is what held nothing else.
  for (const node of [...page.querySelectorAll("a, p, h2, h3, h4, h5, h6, li, div, td, th, span")].reverse()) {
    if (!node.textContent.trim() && !node.querySelector("br, hr, table") && !/^T[DH]$/.test(node.tagName)) node.remove();
  }
  return page;
};
