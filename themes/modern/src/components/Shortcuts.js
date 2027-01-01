import { home, pageOf } from "../lib/site.js";
import { t } from "../lib/i18n.js";
import { watchEffect } from "../lib/state.js";
import { say } from "../lib/say.js";

const key = `pypi_pins:${home}`;

function pinned() {
  try {
    const names = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(names)) return names;
  } catch {}
  return [];
}

export function createShortcuts(indexState, query) {
  const list = document.createElement("div");
  list.className = "rail-shortcuts";
  const render = () => {
    const { names } = indexState.value;
    list.replaceChildren();
    if (!names.length || query.value) return;
    const label = document.createElement("summary");
    label.textContent = t("favorites");
    const group = document.createElement("details");
    group.open = true;
    group.appendChild(label);
    for (const name of pinned()) {
      if (!names.includes(name)) continue;
      const link = document.createElement("a");
      link.href = pageOf(name);
      link.className = "rail-pkg-link";
      const text = document.createElement("span");
      text.className = "rail-pkg-name";
      text.textContent = link.title = name;
      link.append(text);
      group.append(link);
    }
    if (group.childElementCount > 1) list.appendChild(group);
  };
  watchEffect(render);
  window.addEventListener("storage", (event) => { if (event.key === key) render(); });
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
