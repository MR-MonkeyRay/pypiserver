<script setup>
import { computed, ref, useTemplateRef, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";
import { t } from "../lib/i18n.js";
import BuildCell from "./BuildCell.vue";
import FileRow from "./FileRow.vue";
import TickBox from "./TickBox.vue";
import { count } from "./selection.js";

const props = defineProps({ builds: Object });
const unfolded = ref(false), picked = ref("");
watch(() => props.builds.best?.url, () => { picked.value = ""; });
const rare = computed(() => props.builds.rows.filter((row) => row.rare));
const rows = computed(() => (unfolded.value ? props.builds.rows : props.builds.rows.filter((row) => !row.rare)));
const shown = computed(() => {
  if (picked.value) {
    for (const row of rows.value) {
      const file = row.files.find((item) => item.url === picked.value);
      if (file) return file;
    }
  }
  return props.builds.best;
});
// A column stands for the builds in sight, never for folded ones.
const columns = computed(() => props.builds.columns.map((column) => ({
  ...column, files: rows.value.map((row) => row.cells.get(column.name)).filter(Boolean),
})).filter((column) => column.files.length));
const more = computed(() => {
  const label = t("morePlatforms", rare.value.length);
  const hidden = rare.value.reduce((sum, row) => sum + count(row.files), 0);
  return hidden ? t("chosen", label, hidden) : label;
});

const box = useTemplateRef("box"), table = useTemplateRef("table");
// File sizes and translated labels can widen the table without resizing its box.
const reveal = () => {
  // Keep the previewed build in sight, including behind the sticky row label.
  const cell = box.value.querySelector(".seen");
  if (!cell) return;
  const bounds = cell.getBoundingClientRect();
  const start = box.value.querySelector("th[scope=row]").getBoundingClientRect().right;
  const end = box.value.getBoundingClientRect().right;
  box.value.scrollLeft += Math.min(0, bounds.left - start) + Math.max(0, bounds.right - end + 4);
};
useResizeObserver([box, table], reveal);
watch(shown, reveal, { flush: "post" });
</script>

<template>
  <FileRow v-if="shown" :key="shown.url" :file="shown" :badge="shown === builds.best ? t('best') : ''" />
  <div ref="box" class="grid-box mt-3 overflow-x-auto pb-2">
    <table ref="table" class="builds border-separate border-spacing-0">
      <thead>
        <tr>
          <td></td>
          <th v-for="column in columns" :key="column.name" scope="col">
            <label class="head justify-center font-wide font-semibold" :title="t('wholeColumn', column.full)"><TickBox :files="column.files" :label="t('chooseFiles', column.files.length, column.full)" />{{ column.name }}</label>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.kind">
          <th scope="row"><label class="head text-sm font-medium" :title="t('wholeRow')"><TickBox :files="row.files" :label="t('chooseFiles', row.files.length, row.kind)" />{{ row.kind }}</label></th>
          <td v-for="column in columns" :key="column.name">
            <BuildCell v-if="row.cells.has(column.name)" :file="row.cells.get(column.name)" :best="row.cells.get(column.name) === builds.best" :seen="row.cells.get(column.name) === shown" @look="picked = $event.url" />
          </td>
        </tr>
      </tbody>
    </table>
  </div>
  <div v-if="rare.length && !unfolded" class="unfold mt-2 text-center">
    <button type="button" class="btn btn-soft" @click="unfolded = true">{{ more }}</button>
  </div>
  <template v-for="file in builds.others" :key="file.url">
    <FileRow v-if="file !== shown" :file="file" :badge="file === builds.best ? t('best') : ''" class="mt-1" />
  </template>
</template>

<style>
.builds :is(th, td) { padding: 0.3rem; text-align: center; }
.builds tr:has(.best) > * { padding-top: 1rem; }
.builds :is(th, td):first-child { position: sticky; left: 0; z-index: 1; padding-left: 0; background: var(--ground); text-align: left; }
.builds .head { display: flex; align-items: center; gap: 0.5rem; min-height: 2.75rem; padding-inline: 0.5rem; border-radius: 99px; white-space: nowrap; }
.builds .head:hover, .builds .head:has(:checked, :indeterminate) { background: var(--sunk); }
</style>
