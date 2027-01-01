import { h } from "vue";

/** A name with the searched words in colour. */
export default function MarkedName({ name, words }) {
  if (!words) return name;
  const parts = name.match(/[-_.]+|[^-_.]/g);
  const at = parts.map((part) => /^[-_.]/.test(part) ? "-" : part.toLowerCase()).join("").indexOf(words);
  if (at < 0) return name;
  const end = at + words.length;
  return [parts.slice(0, at).join(""), h("mark", parts.slice(at, end).join("")), parts.slice(end).join("")];
}
MarkedName.props = ["name", "words"];
