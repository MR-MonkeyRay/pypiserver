import { node } from "../lib/dom.js";
import { home, pageOf, project } from "../lib/site.js";
import { t } from "../lib/i18n.js";
import { watchEffect } from "../lib/state.js";
import { say } from "../lib/say.js";

const recentKey = `pypi_recent:${home}`;

function readRecent() {
  try {
    const names = JSON.parse(localStorage.getItem(recentKey));
    if (Array.isArray(names)) return names;
  } catch {}
  return [];
}

export function createShortcuts(indexState, query) {
  const list = node("nav", "rail-shortcuts");
  const group = node("details");
  const label = node("summary");
  const body = node("div");
  const clear = node("button", "rail-clear-history");
  group.append(label, body);
  let recorded = false;

  watchEffect(() => {
    label.textContent = t("recent");
    list.setAttribute("aria-label", label.textContent);
    clear.textContent = t("clearRecent");
  });
  clear.onclick = () => {
    try { localStorage.removeItem(recentKey); }
    catch { say(t("storageFailed")); return; }
    group.remove();
    document.querySelector(".rail-search-input").focus();
  };

  const refresh = watchEffect(() => {
    const { names } = indexState.value;
    const searching = query.value.key;
    if (!names.length || (searching && (!project || recorded))) {
      group.remove();
      return;
    }
    let recent = readRecent().filter(name => names.includes(name));
    if (!recorded && project && names.includes(project)) {
      recorded = true;
      recent = [project, ...recent.filter(name => name !== project)].slice(0, 10);
      try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
    }
    const focus = document.activeElement;
    if (searching || !recent.length) {
      if (list.contains(focus)) document.querySelector(".rail-search-input").focus();
      group.remove();
      return;
    }
    const restore = body.contains(focus);
    const links = recent.map(name => {
      const link = node("a", "rail-pkg-link");
      link.href = pageOf(name);
      const text = node("span", "rail-pkg-name");
      text.textContent = link.title = name;
      link.append(text);
      return link;
    });
    body.replaceChildren(...links, clear);
    if (!group.parentNode) list.append(group);
    if (restore) (focus === clear ? clear : links.find(link => link.href === focus.href) || label).focus({ preventScroll: true });
  });
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === recentKey) refresh();
  });
  return list;
}
