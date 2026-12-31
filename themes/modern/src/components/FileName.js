import { h } from "vue";

/** A long file name that wraps after its separators, not inside a word. */
export default function FileName({ name }) {
  return name.split(/(?<=[-_.])/).flatMap((part, at) => (at ? [h("wbr"), part] : [part]));
}
FileName.props = ["name"];
