<script setup>
import { computed } from "vue";
import { useStorage } from "@vueuse/core";
import CopyButton from "./CopyButton.vue";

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
  <div class="dock-sheet flex min-h-17 items-center gap-x-4 gap-y-2 p-2.5 max-md:flex-wrap">
    <div class="tabs tabs-box flex-none flex-nowrap bg-soft p-1 shadow-none" role="group" aria-label="选择工具">
      <button v-for="item in tools" :key="item" type="button" class="tab px-4 max-md:h-10" :class="{ 'tab-active font-semibold': item === tool }" :aria-pressed="item === tool" @click="tool = item">{{ item }}</button>
    </div>
    <pre class="command min-w-0 flex-1 px-1 py-1.5 font-mono text-sm whitespace-pre-wrap wrap-anywhere max-md:order-1 max-md:basis-full" tabindex="0"><span v-for="(word, at) in words" :key="at" :class="{ 'whitespace-nowrap': word.startsWith('--') }">{{ word }}</span></pre>
    <CopyButton class="btn btn-square btn-primary size-12 max-md:ml-auto" :text="command" label="复制命令" />
  </div>
</template>
