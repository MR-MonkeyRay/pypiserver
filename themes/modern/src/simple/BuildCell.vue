<script setup>
import { computed } from "vue";
import { weigh } from "../lib/api.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import TickBox from "./TickBox.vue";
import { chosen } from "./selection.js";

const props = defineProps({ file: Object, best: Boolean, seen: Boolean });
defineEmits(["look"]);
const size = computed(() => bytes(weigh(props.file).size) || "…");
</script>

<template>
  <div class="cell" :class="{ on: chosen.has(file.url), best, seen }" :title="file.name">
    <span v-if="best" class="best-mark tag">{{ t("best") }}</span>
    <label class="grid w-8 place-items-center pointer-coarse:w-11"><TickBox :files="[file]" :label="t('choose', t('about', file.name, file.about))" /></label>
    <button type="button" class="cell-look" :aria-pressed="seen" :aria-label="t('look', t('about', file.about, size))" @click="$emit('look', file)">{{ size }}</button>
  </div>
</template>

<style>
/* The box ticks a file for the archive, the figure only shows its details. */
.cell { position: relative; display: flex; min-height: 2.75rem; padding-left: 0.25rem; border-radius: 99px; background: var(--sunk); transition: background 140ms; }
.cell:hover, .cell.on { background: var(--line); }
.cell.seen { outline: 2px solid var(--link); outline-offset: -2px; }
.cell-look { flex: 1; min-width: 4.6rem; padding-inline: 0.25rem 0.8rem; border-radius: 99px; text-align: right; color: var(--link); font: 600 0.875rem var(--font-wide); white-space: nowrap; }
.cell-look:hover { text-decoration: underline; }
.best-mark { position: absolute; top: -0.85rem; left: 50%; translate: -50% 0; pointer-events: none; }
</style>
