<script setup>
import { computed } from "vue";
import { useColorMode, usePreferredReducedMotion } from "@vueuse/core";
import { Moon, Sun, SunMoon } from "@lucide/vue";
import { say } from "../lib/say.js";

const mode = useColorMode({ attribute: "data-theme", storageKey: "theme", emitAuto: true, disableTransition: false });
const motion = usePreferredReducedMotion();
const themes = { auto: { label: "跟随系统", icon: SunMoon }, light: { label: "浅色", icon: Sun }, dark: { label: "深色", icon: Moon } };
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
    say(`主题：${theme.value.label}`);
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
  <button type="button" class="theme on-field-button" :title="`主题：${theme.label}`" :aria-label="`主题：${theme.label}，点击切换`" @click="change">
    <component :is="theme.icon" :size="21" aria-hidden="true" />
  </button>
</template>

<style>
.on-field-button {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: 99px;
  color: #fff;
  cursor: pointer;
  transition: background 140ms;
}
.on-field-button:hover { background: rgb(190 235 240 / 0.14); }
</style>
