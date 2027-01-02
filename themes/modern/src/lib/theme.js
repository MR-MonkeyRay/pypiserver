import { ref } from "./state.js";

const mql = typeof globalThis.matchMedia === "function"
  ? globalThis.matchMedia("(prefers-color-scheme: dark)")
  : null;

const reducedMql = typeof globalThis.matchMedia === "function"
  ? globalThis.matchMedia("(prefers-reduced-motion: reduce)")
  : null;

export const effectiveTheme = ref(mql?.matches ? "dark" : "light");

function applyTheme(theme) {
  effectiveTheme.value = theme;
  document.documentElement.dataset.theme = theme;
}

mql?.addEventListener?.("change", ({ matches }) => {
  applyTheme(matches ? "dark" : "light");
});

export function toggleAdaptiveTheme(originEl) {
  const next = effectiveTheme.value === "dark" ? "light" : "dark";
  const apply = () => applyTheme(next);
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
