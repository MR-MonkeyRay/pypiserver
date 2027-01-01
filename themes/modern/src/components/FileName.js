import { h } from "../lib/dom.js";

export default function FileName({ name }) {
  const tokens = [];
  let start = 0;
  for (let i = 0; i < name.length; i += 1) {
    const ch = name[i];
    if ((ch === "-" || ch === "_" || ch === ".") && i + 1 < name.length) {
      tokens.push(name.slice(start, i + 1), h("wbr"));
      start = i + 1;
    }
  }
  if (start < name.length) tokens.push(name.slice(start));
  return tokens;
}
