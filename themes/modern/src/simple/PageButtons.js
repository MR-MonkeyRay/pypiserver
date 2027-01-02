import { t } from "../lib/i18n.js";

export function pageButtons(change) {
  const root = document.createElement("div");
  root.className = "directory-pages release-pages";
  const range = document.createElement("span");
  range.setAttribute("role", "status");
  function button(delta) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "btn-ghost";
    el.onclick = () => change(delta);
    return el;
  }
  const prev = button(-1);
  const next = button(1);
  root.append(prev, range, next);
  function translate() {
    prev.textContent = t("previousPage");
    next.textContent = t("nextPage");
  }
  translate();
  return {
    root, translate,
    update(start, end, total) {
      root.hidden = !start && end >= total;
      prev.disabled = !start;
      next.disabled = end >= total;
      range.textContent = (start + 1) + "–" + end + " / " + total;
    },
  };
}
