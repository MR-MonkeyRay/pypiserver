<script setup>
import { computed } from "vue";
import { language, languages, speak, t } from "../lib/i18n.js";

const at = computed(() => languages.findIndex(({ code }) => code === language.value));
</script>

<template>
  <div class="languages relative flex" role="group" :aria-label="t('language')">
    <svg class="knob absolute top-1 left-1 size-9" viewBox="-18 -18 36 36" :style="{ transform: `translateX(${at * 2.5}rem) rotate(${at * 127}deg)` }" aria-hidden="true">
      <circle r="18" fill="#fff" /><path d="M0-18A18 18 0 0 1 9-15.6L7.4-12.8A14.8 14.8 0 0 0 0-14.8Z" fill="#ff5a36" />
    </svg>
    <button v-for="{ code, name, short } in languages" :key="code" type="button" class="relative h-11 w-10 rounded-full text-[0.9375rem] font-bold transition-colors duration-200" :class="code === language ? 'text-[#0b1040]' : 'text-white'"
      :lang="code" :title="name" :aria-label="name" :aria-pressed="code === language" @click="speak(code)">{{ short }}</button>
  </div>
</template>

<style>
/* The knob is a wheel of 18 pixels: it turns 127 degrees on its way of 40. */
.languages { padding-inline: 0.125rem; border-radius: 99px; background: rgb(255 255 255 / 0.18); }
.knob { transition: transform 380ms var(--ease-out); }
</style>
