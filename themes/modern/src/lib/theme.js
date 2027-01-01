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

function detectEffective() {
  const saved = readSaved();
  if (saved) return saved;
  return mql?.matches ? "dark" : "light";
}

export const effectiveTheme = ref(detectEffective());

function syncDom(theme) {
  const root = globalThis.document?.documentElement;
  if (root) root.dataset.theme = theme;
}

syncDom(effectiveTheme.value);

if (mql?.addEventListener) {
  mql.addEventListener("change", (e) => {
    if (!readSaved()) {
      const next = e.matches ? "dark" : "light";
      effectiveTheme.value = next;
      syncDom(next);
    }
  });
}

export function toggleAdaptiveTheme(originEl) {
  const next = effectiveTheme.value === "dark" ? "light" : "dark";
  const apply = () => {
    effectiveTheme.value = next;
    syncDom(next);
    try {
      localStorage.setItem("theme", next);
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
