<script setup>
import { computed } from "vue";
import { choose, count, task } from "./selection.js";

const props = defineProps({ files: Array, label: String });
const held = computed(() => count(props.files));
</script>

<template>
  <input type="checkbox" class="tick" :aria-label="label" :disabled="task.running" :checked="held > 0 && held === files.length" :indeterminate.prop="held > 0 && held < files.length" @change="choose(files, $event.target.checked)">
</template>
