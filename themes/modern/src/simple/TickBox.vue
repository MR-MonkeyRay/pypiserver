<script setup>
import { computed } from "vue";
import { choose, count } from "./selection.js";

const props = defineProps({ files: Array, label: String });
const held = computed(() => count(props.files));
</script>

<template>
  <input type="checkbox" class="tick checkbox checkbox-primary checkbox-sm flex-none" :aria-label="label" :checked="held > 0 && held === files.length" :indeterminate.prop="held > 0 && held < files.length" @change="choose(files, $event.target.checked)">
</template>
