<script setup>
/* The commands stand on the floor of the stage. */
import { computed } from "vue";
import { useStorage } from "@vueuse/core";
import { t } from "../lib/i18n.js";
import CopyButton from "./CopyButton.vue";

// Label of a tool -> its command.
const props = defineProps({ name: String, choices: Object, first: String });
const kept = useStorage(props.name, "");
const tools = computed(() => Object.keys(props.choices));
const tool = computed({
  get: () => (tools.value.includes(kept.value) ? kept.value : props.first || tools.value[0]),
  set: (value) => { kept.value = value; },
});
const command = computed(() => props.choices[tool.value]);
// Long commands wrap, but never inside an option such as --index-url.
const words = computed(() => command.value.split(/(\s+)/));
</script>

<template>
  <div class="dock floor">
    <div class="wrap flex min-h-18 items-center gap-x-5 gap-y-1 py-3 max-md:flex-wrap">
      <div class="flex flex-none gap-1" role="group" :aria-label="t('tools')">
        <button v-for="item in tools" :key="item" type="button" class="tool btn btn-stage btn-small px-4" :aria-pressed="item === tool" @click="tool = item">{{ item === "upload" ? t("upload") : item }}</button>
      </div>
      <pre class="command min-w-0 flex-1 py-1 font-mono text-[0.9375rem] whitespace-pre-wrap wrap-anywhere max-md:order-1 max-md:basis-full max-md:text-sm" tabindex="0"><span v-for="(word, at) in words" :key="at" :class="{ 'whitespace-nowrap': word.startsWith('--') }">{{ word }}</span></pre>
      <CopyButton class="btn-sun btn-round max-md:ml-auto" :text="command" :label="t('copyCommand')" />
    </div>
  </div>
</template>

<style>
.dock { position: relative; z-index: 10; view-transition-name: dock; }
.tool[aria-pressed="true"] { background: #fff; color: var(--navy); }
</style>
