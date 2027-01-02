import { ref } from "./state.js";

const mql = typeof globalThis.matchMedia === "function"
  ? globalThis.matchMedia("(prefers-color-scheme: dark)")
  : null;

const reducedMql = typeof globalThis.matchMedia === "function"
  ? globalThis.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

function readSaved() {
  try {
    const v = localStorage.getItem("theme");
    if (v === "light" || v === "dark") return v;
  } catch {}
  return null;
}

const systemTheme = () => mql?.matches ? "dark" : "light";
const saved = readSaved();
export const automatic = ref(!saved);
export const effectiveTheme = ref(saved || systemTheme());

function syncDom(theme) {
  const root = globalThis.document?.documentElement;
  if (root) root.dataset.theme = theme;
}

syncDom(effectiveTheme.value);

globalThis.addEventListener?.("storage", ({ key }) => {
  if (key && key !== "theme") return;
  const choice = readSaved();
  automatic.value = !choice;
  effectiveTheme.value = choice || systemTheme();
  syncDom(effectiveTheme.value);
});

if (mql?.addEventListener) {
  mql.addEventListener("change", (e) => {
    if (automatic.value) {
      const next = e.matches ? "dark" : "light";
      effectiveTheme.value = next;
      syncDom(next);
    }
  });
}

export function toggleAdaptiveTheme(originEl, follow = false) {
  const next = follow ? systemTheme() : effectiveTheme.value === "dark" ? "light" : "dark";
  const apply = () => {
    automatic.value = follow;
    effectiveTheme.value = next;
    syncDom(next);
    try {
      if (follow) localStorage.removeItem("theme");
      else localStorage.setItem("theme", next);
    } catch {}
  };

  const doc = globalThis.document;
  const root = doc?.documentElement;
  if (
    originEl &&
    typeof originEl.getBoundingClientRect === "function" &&
    typeof doc?.startViewTransition === "function" &&
    !reducedMql?.matches &&
    root?.classList
  ) {
    const rect = originEl.getBoundingClientRect();
    root.style.setProperty("--theme-x", `${Math.round(rect.left + rect.width / 2)}px`);
    root.style.setProperty("--theme-y", `${Math.round(rect.top + rect.height / 2)}px`);
    root.classList.add("theme-switching");
    doc.startViewTransition(apply).finished
      .catch(() => {})
      .finally(() => root.classList.remove("theme-switching"));
  } else {
    apply();
  }
  return next;
}
