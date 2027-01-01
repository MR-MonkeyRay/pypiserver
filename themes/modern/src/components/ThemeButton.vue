<script setup>
import { computed } from "vue";
import { useColorMode, usePreferredReducedMotion } from "@vueuse/core";
import { Moon, Sun, SunMoon } from "@lucide/vue";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";

const mode = useColorMode({ attribute: "data-theme", storageKey: "theme", emitAuto: true, disableTransition: false });
const motion = usePreferredReducedMotion();
const themes = { auto: { label: "themeAuto", icon: SunMoon }, light: { label: "themeLight", icon: Sun }, dark: { label: "themeDark", icon: Moon } };
const theme = computed(() => themes[mode.value] || themes.auto);

// The first press always changes what is on screen, the last one goes back to
// following the system.
const next = () => {
  const other = mode.system.value === "dark" ? "light" : "dark";
  const turn = ["auto", other, mode.system.value];
  return turn[(turn.indexOf(mode.value) + 1) % 3];
};
const change = async ({ currentTarget }) => {
  const root = document.documentElement;
  const swap = () => {
    mode.value = next();
    // The browser takes its picture of the new theme right after this.
    root.dataset.theme = mode.state.value;
    say(t("theme", t(theme.value.label)));
  };
  if (!document.startViewTransition || motion.value === "reduce") return swap();
  const { left, top, width, height } = currentTarget.getBoundingClientRect();
  root.style.setProperty("--from", `${left + width / 2}px ${top + height / 2}px`);
  root.classList.add("switching");
  await document.startViewTransition(swap).finished.catch(() => {});
  root.classList.remove("switching");
};
</script>

<template>
  <button type="button" class="theme btn btn-stage btn-round" :title="t('theme', t(theme.label))" :aria-label="t('themeSwitch', t(theme.label))" @click="change">
    <component :is="theme.icon" :size="21" aria-hidden="true" />
  </button>
</template>
