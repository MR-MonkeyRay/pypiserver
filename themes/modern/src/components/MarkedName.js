import { h } from "vue";

/** A name with the searched words in colour. */
export default function MarkedName({ name, words }) {
  const at = words ? name.indexOf(words) : -1;
  return at < 0 ? name : [name.slice(0, at), h("mark", words), name.slice(at + words.length)];
}
MarkedName.props = ["name", "words"];
