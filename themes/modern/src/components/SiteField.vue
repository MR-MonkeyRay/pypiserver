<script setup>
import { useTemplateRef } from "vue";
import { usePreferredReducedMotion } from "@vueuse/core";
import { home, simple } from "../lib/site.js";
import LogoMark from "./LogoMark.vue";
import ThemeButton from "./ThemeButton.vue";

defineProps({ here: Boolean });
const field = useTemplateRef("field"), motion = usePreferredReducedMotion();
const follow = ({ pointerType, clientX, clientY }) => {
  if (pointerType !== "mouse" || motion.value === "reduce") return;
  const { left, top, width, height } = field.value.getBoundingClientRect();
  field.value.style.setProperty("--x", `${((clientX - left) / width) * 100}%`);
  field.value.style.setProperty("--y", `${((clientY - top) / height) * 100}%`);
};
const settle = () => {
  field.value.style.removeProperty("--x");
  field.value.style.removeProperty("--y");
};
</script>

<template>
  <header ref="field" class="field" @pointermove="follow" @pointerleave="settle">
    <nav class="wrap flex min-h-16 items-center gap-2 md:min-h-18 md:gap-3">
      <a class="brand group flex min-h-11 flex-none items-center gap-3 rounded-lg font-semibold md:mr-3" :href="home" aria-label="Python 包索引">
        <LogoMark /><span class="max-md:hidden">Python 包索引</span>
      </a>
      <a class="everything flex-none rounded-full px-4 py-2 text-on-field transition-colors hover:bg-[#bdeaf024] hover:text-white aria-[current]:bg-[#bdeaf024] aria-[current]:text-white max-md:px-3" :href="simple" :aria-current="here ? 'page' : null">全部项目</a>
      <div class="ml-auto flex min-w-0 flex-1 justify-end"><slot name="bar" /></div>
      <ThemeButton />
    </nav>
    <div class="wrap"><slot /></div>
  </header>
</template>
