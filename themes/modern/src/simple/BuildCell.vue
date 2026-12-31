<script setup>
import { computed } from "vue";
import { Check } from "@lucide/vue";
import { bytes } from "../lib/format.js";
import TickBox from "./TickBox.vue";
import { chosen } from "./selection.js";
import { useWeight } from "./useWeight.js";

const props = defineProps({ file: Object, best: Boolean });
defineEmits(["touch"]);
const weight = useWeight(() => props.file);
const on = computed(() => chosen.has(props.file));
</script>

<template>
  <label class="cell" :class="{ on, best }" :title="file.name" @change="$emit('touch', file)">
    <TickBox class="sr-only" :files="[file]" :label="`选择 ${file.name}，${file.about}`" />
    <span v-if="best" class="best-mark">推荐</span>
    <Check v-if="on" class="pop-in flex-none" :size="12" :stroke-width="3" aria-hidden="true" />
    <span>{{ bytes(weight.size) || "…" }}</span>
  </label>
</template>

<style>
.cell { position: relative; display: flex; align-items: center; justify-content: center; gap: 0.2rem; min-width: 4.5rem; height: 2.4rem; padding: 0 0.2rem; white-space: nowrap; border-radius: 0.65rem; background: var(--color-soft); font: 500 0.9rem/1.4 var(--font-figure); font-variant-numeric: tabular-nums; cursor: pointer; transition: background 140ms, color 140ms, box-shadow 140ms, scale 140ms; }
.cell:hover { background: var(--color-secondary); color: var(--color-secondary-content); }
.cell:active { scale: 0.95; }
.cell.best { box-shadow: inset 0 0 0 2px var(--color-primary); }
.cell.on { background: var(--color-primary); color: var(--color-primary-content); box-shadow: 0 6px 14px -6px var(--color-primary); }
.cell:has(:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.best-mark { position: absolute; top: -0.6rem; left: 50%; translate: -50% 0; padding: 0 0.4rem; border-radius: 99px; background: var(--color-primary); color: var(--color-primary-content); font: 600 0.6875rem/1.1rem var(--font-sans); white-space: nowrap; }
@media (pointer: coarse) { .cell { height: 2.75rem; } }
</style>
