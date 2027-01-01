<script setup>
import { t } from "../lib/i18n.js";
import { home, simple } from "../lib/site.js";
import LanguageSwitch from "./LanguageSwitch.vue";
import ThemeButton from "./ThemeButton.vue";
import WheelMark from "./WheelMark.vue";

defineProps({ here: Boolean });
</script>

<template>
  <nav class="wrap relative z-20 flex min-h-18 items-center gap-x-5 max-md:min-h-16 max-md:gap-x-2">
    <a class="roll flex min-h-11 flex-none items-center gap-3 rounded-full font-semibold" :href="home" :aria-label="t('site')">
      <WheelMark name="pip" class="size-9" /><span class="max-md:hidden">{{ t("site") }}</span>
    </a>
    <a class="btn btn-stage max-md:px-2 max-md:text-sm aria-[current]:bg-white/18" :href="simple" :aria-current="here ? 'page' : null">{{ t("all") }}</a>
    <div class="ml-auto flex min-w-0 flex-1 justify-end max-md:hidden"><slot /></div>
    <div class="flex items-center gap-1 max-md:ml-auto"><LanguageSwitch /><ThemeButton /></div>
  </nav>
</template>

<style>
/* A wheel turns as far as it travels. */
.roll .wheel { transition: rotate 500ms var(--ease-out); }
.roll:hover .wheel { rotate: 1turn; }
@media (width < 23rem) { .stage nav { gap: 0; padding-inline: 0.5rem; } }
</style>
