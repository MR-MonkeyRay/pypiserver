<script setup>
/* The builds on a narrow window: one platform at a time. */
import { computed, ref } from "vue";
import FileRow from "./FileRow.vue";
import TickBox from "./TickBox.vue";
import { count } from "./selection.js";

const props = defineProps({ builds: Object });
const at = ref(0);
const row = computed(() => props.builds.rows[at.value]);
// The newest Python first.
const files = computed(() => row.value.files.toReversed());
</script>

<template>
  <div class="platform mb-1 flex items-center gap-3.5">
    <TickBox :files="row.files" :label="`选择 ${row.kind} 的 ${row.files.length} 个文件`" />
    <select v-model="at" class="select h-11 flex-1 bg-soft" aria-label="平台">
      <option v-for="(item, place) in builds.rows" :key="item.kind" :value="place">{{ item.kind }}，{{ item.files.length }} 个{{ count(item.files) ? `，已选 ${count(item.files)}` : "" }}</option>
    </select>
  </div>
  <FileRow v-for="file in files" :key="file.name" :file="file" :badge="file === builds.best ? '推荐' : ''" brief />
  <FileRow v-for="file in builds.others" :key="file.name" :file="file" />
</template>
