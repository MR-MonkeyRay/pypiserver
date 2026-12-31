<script setup>
import { useClipboard } from "@vueuse/core";
import { Check, Copy } from "@lucide/vue";
import { say } from "../lib/say.js";

const props = defineProps({ text: String, label: String, short: String });
// Without HTTPS, as on many internal servers, only the old way of copying works.
const { copy, copied } = useClipboard({ legacy: true, copiedDuring: 1600 });
const run = async () => {
  await copy(props.text);
  say(`${props.label}：已复制`);
};
</script>

<template>
  <button type="button" class="copy cursor-pointer" :title="label" :aria-label="label" @click="run">
    <Check v-if="copied" class="pop-in" :size="short ? 15 : 20" aria-hidden="true" />
    <Copy v-else :size="short ? 15 : 20" aria-hidden="true" />
    <span v-if="short">{{ copied ? "已复制" : short }}</span>
  </button>
</template>

<style>
.pop-in { animation: pop-in 260ms cubic-bezier(0.3, 1.5, 0.5, 1); }
@keyframes pop-in { from { scale: 0.4; } }
</style>
