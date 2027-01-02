import { node } from "../lib/dom.js";
import { home, pageOf, project } from "../lib/site.js";
import { t } from "../lib/i18n.js";
import { ref, watchEffect } from "../lib/state.js";
import { say } from "../lib/say.js";

const key = `pypi_pins:${home}`;

const recentKey = `pypi_recent:${home}`;

function pinned(storageKey = key) {
  try {
    const names = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(names)) return names;
  } catch {}
  return [];
}

export function createShortcuts(indexState, query) {
  const list = node("nav", "rail-shortcuts");
  const favorites = ref(new Set(pinned()));
  let recorded = false;
  const opened = { favorites: true, recent: false };
  const append = (items, recent) => {
    if (!items.length) return;
    const label = node("summary");
    const type = recent ? "recent" : "favorites";
    label.textContent = t(type);
    const group = node("details");
    group.dataset.section = type;
    group.open = opened[type];
    group.ontoggle = () => { if (group.isConnected) opened[type] = group.open; };
    const body = node("div");
    group.append(label, body);
    for (const name of items) {
      const link = node("a");
      link.href = pageOf(name);
      link.className = "rail-pkg-link";
      const text = node("span", "rail-pkg-name");
      text.textContent = link.title = name;
      link.append(text);
      body.append(link);
    }
    if (recent) {
      const clear = node("button");
      clear.type = "button";
      clear.className = "group-more";
      clear.textContent = t("clearRecent");
      clear.onclick = () => {
        try { localStorage.removeItem(recentKey); }
        catch { say(t("storageFailed")); return; }
        render();
        document.querySelector(".rail-search-input").focus();
      };
      body.appendChild(clear);
    }
    list.appendChild(group);
  };
  const render = () => {
    const { names } = indexState.value;
    if (query.value.key && (!project || recorded)) {
      if (list.firstChild) list.replaceChildren();
      return;
    }
    const focus = document.activeElement;
    const section = list.contains(focus) && focus.closest("details")?.dataset.section;
    list.replaceChildren();
    if (!names.length) return;
    let recent = pinned(recentKey).filter(name => names.includes(name));
    if (!recorded && project && names.includes(project)) {
      recorded = true;
      recent = [project, ...recent.filter(name => name !== project)].slice(0, 10);
      try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
    }
    if (query.value.key) return;
    append([...favorites.value].filter(name => names.includes(name)), false);
    append(recent, true);
    if (section) {
      const group = list.querySelector(`[data-section="${section}"]`);
      const target = group && Array.from(group.querySelectorAll("a, button, summary"))
        .find(el => el.tagName === focus.tagName && el.href === focus.href);
      (target || group?.firstElementChild || document.querySelector(".rail-search-input")).focus({ preventScroll: true });
    }
  };
  const refresh = watchEffect(render);
  const refreshPins = () => { favorites.value = new Set(pinned()); };
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === key) refreshPins();
    else if (event.key === recentKey) refresh();
  });
  return { list, favorites, render: refreshPins };
}

export function createPin(name, refresh) {
  const button = node("button", "pkg-pin");
  button.type = "button";
  button.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8" fill="none"><path d="m12 2 3.1 6.4 7 1-5.1 5 1.2 7L12 18l-6.2 3.4 1.2-7-5.1-5 7-1Z"/></svg>';
  const render = () => {
    const active = pinned().includes(name);
    button.setAttribute("aria-pressed", String(active));
    button.title = t(active ? "unpin" : "pin");
    button.setAttribute("aria-label", button.title);
  };
  watchEffect(render);
  window.addEventListener("storage", (event) => { if (!event.key || event.key === key) render(); });
  button.onclick = () => {
    const names = new Set(pinned());
    if (names.has(name)) names.delete(name);
    else names.add(name);
    try { localStorage.setItem(key, JSON.stringify([...names])); }
    catch { say(t("storageFailed")); return; }
    render();
    refresh();
  };
  return button;
}
