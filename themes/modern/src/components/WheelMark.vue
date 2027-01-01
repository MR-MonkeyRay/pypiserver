<script setup>
import { computed } from "vue";
import { look, navy, rings, wedge } from "../lib/wheel.js";

const props = defineProps({ name: String, versions: { type: Number, default: 2 } });
const colors = computed(() => look(props.name));
</script>

<template>
  <svg class="wheel" viewBox="-16 -16 32 32" aria-hidden="true">
    <circle r="15" :fill="colors.tread" :stroke="navy" stroke-width="1.6" />
    <path :d="wedge(14.2, colors.turn, colors.wide)" :fill="colors.wedge" />
    <circle v-for="r in rings(15, Math.min(versions, 3), 0.42)" :key="r" :r="r" fill="none" :stroke="navy" stroke-width="1" />
    <circle r="3.6" :fill="navy" />
  </svg>
</template>
