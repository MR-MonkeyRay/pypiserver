<script setup>
/* The builds on a narrow window: one platform at a time. */
import { computed, ref, watch } from "vue";
import { t } from "../lib/i18n.js";
import FileRow from "./FileRow.vue";
import TickBox from "./TickBox.vue";
import { count } from "./selection.js";

const props = defineProps({ builds: Object });
const picked = ref("");
watch(() => props.builds.best?.url, () => { picked.value = ""; });
const row = computed(() => props.builds.rows.find((item) => item.files[0].url === picked.value) || props.builds.rows[0]);
// The newest Python first.
const files = computed(() => row.value ? row.value.files.toReversed() : []);
const option = (item) => {
  const label = t("about", item.kind, t("files", item.files.length));
  const held = count(item.files);
  return held ? t("chosen", label, held) : label;
};
</script>

<template>
  <FileRow v-if="builds.best?.plat === 'any'" :file="builds.best" :badge="t('best')" />
  <div v-if="row" class="platform mb-2 flex items-center">
    <label class="-ml-3 grid size-11 place-items-center"><TickBox :files="row.files" :label="t('chooseFiles', row.files.length, row.kind)" /></label>
    <select class="menu min-w-0 flex-1" :aria-label="t('buildPlatform')" :value="row.files[0].url" @change="picked = $event.target.value">
      <option v-for="item in builds.rows" :key="item.files[0].url" :value="item.files[0].url">{{ option(item) }}</option>
    </select>
  </div>
  <FileRow v-for="file in files" :key="file.url" :file="file" :badge="file === builds.best ? t('best') : ''" brief />
  <template v-for="file in builds.others" :key="file.url">
    <FileRow v-if="file !== builds.best" :file="file" />
  </template>
</template>
