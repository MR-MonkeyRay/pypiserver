<script setup>
import { useClipboard } from "@vueuse/core";
import { Check, Copy } from "@lucide/vue";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";

const props = defineProps({ text: String, label: String, short: String });
// Without HTTPS, as on many internal servers, only the old way of copying works.
const { copy, copied } = useClipboard({ legacy: true, copiedDuring: 1600 });
const run = async () => {
  await copy(props.text);
  say(t("copiedWhat", props.label));
};
</script>

<template>
  <button type="button" class="btn" :title="label" :aria-label="label" @click="run">
    <component :is="copied ? Check : Copy" :key="copied" class="turn-in" :size="short ? 16 : 20" aria-hidden="true" />
    <span v-if="short">{{ copied ? t("copied") : short }}</span>
  </button>
</template>

<style>
.turn-in { animation: turn-in 300ms var(--ease-out); }
@keyframes turn-in { from { rotate: -120deg; scale: 0.5; } }
</style>
