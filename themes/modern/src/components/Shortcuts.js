import { home, pageOf, project } from "../lib/site.js";
import { t } from "../lib/i18n.js";
import { watchEffect } from "../lib/state.js";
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
  const list = document.createElement("div");
  list.className = "rail-shortcuts";
  let recorded = false;
  const append = (items, recent) => {
    if (!items.length) return;
    const label = document.createElement("summary");
    label.textContent = t(recent ? "recent" : "favorites");
    const group = document.createElement("details");
    group.open = !recent;
    group.appendChild(label);
    for (const name of items) {
      const link = document.createElement("a");
      link.href = pageOf(name);
      link.className = "rail-pkg-link";
      const text = document.createElement("span");
      text.className = "rail-pkg-name";
      text.textContent = link.title = name;
      link.append(text);
      group.append(link);
    }
    if (recent) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "group-more";
      clear.textContent = t("clearRecent");
      clear.onclick = () => {
        try { localStorage.removeItem(recentKey); }
        catch { say(t("storageFailed")); return; }
        render();
        document.querySelector(".rail-search-input").focus();
      };
      group.appendChild(clear);
    }
    list.appendChild(group);
  };
  const render = () => {
    const { names } = indexState.value;
    list.replaceChildren();
    if (!names.length) return;
    let recent = pinned(recentKey).filter(name => names.includes(name));
    if (!recorded && project && names.includes(project)) {
      recorded = true;
      recent = [project, ...recent.filter(name => name !== project)].slice(0, 10);
      try { localStorage.setItem(recentKey, JSON.stringify(recent)); } catch {}
    }
    if (query.value) return;
    append(pinned().filter(name => names.includes(name)), false);
    append(recent, true);
  };
  watchEffect(render);
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === key || event.key === recentKey) render();
  });
  return { list, render };
}

export function createPin(name, refresh) {
  const button = document.createElement("button");
  button.className = "pkg-pin";
  button.type = "button";
  button.innerHTML = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8" fill="none"><path d="m12 2 3.1 6.4 7 1-5.1 5 1.2 7L12 18l-6.2 3.4 1.2-7-5.1-5 7-1Z"/></svg>';
  const render = () => {
    const active = pinned().includes(name);
    button.setAttribute("aria-pressed", String(active));
    button.title = t(active ? "unpin" : "pin");
    button.setAttribute("aria-label", button.title);
  };
  watchEffect(render);
  window.addEventListener("storage", (event) => { if (event.key === key) render(); });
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
