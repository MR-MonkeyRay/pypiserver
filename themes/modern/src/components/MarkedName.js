import { h } from "../lib/dom.js";

const isSep = (c) => c === "-" || c === "_" || c === ".";

export default function MarkedName({ name, key, words }) {
  if (!words) return name;
  const trimmed = name.trim();
  const norm = key ?? trimmed.toLowerCase().replace(/[-_.]+/g, "-");
  const at = norm.indexOf(words);
  if (at < 0) return name;
  if (name.length === norm.length) {
    const end = at + words.length;
    return [name.slice(0, at), h("mark", name.slice(at, end)), name.slice(end)];
  }
  let ni = 0;
  let oi = name.indexOf(trimmed);
  let startO = -1;
  let endO = -1;
  const targetEnd = at + words.length;
  const limit = oi + trimmed.length;
  while (oi < limit) {
    if (ni === at && startO < 0) startO = oi;
    const ch = name[oi];
    if (isSep(ch)) {
      while (oi + 1 < limit && isSep(name[oi + 1])) oi += 1;
    }
    oi += 1;
    ni += 1;
    if (ni === targetEnd) {
      endO = oi;
      break;
    }
  }
  if (startO < 0) return name;
  const cutEnd = endO < 0 ? limit : endO;
  return [name.slice(0, startO), h("mark", name.slice(startO, cutEnd)), name.slice(cutEnd)];
}
