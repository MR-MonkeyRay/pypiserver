<script setup>
import { computed, ref, shallowRef, useTemplateRef } from "vue";
import { useResizeObserver, useScroll } from "@vueuse/core";
import BuildCell from "./BuildCell.vue";
import FileRow from "./FileRow.vue";
import TickBox from "./TickBox.vue";
import { count } from "./selection.js";

const props = defineProps({ builds: Object });
const unfolded = ref(false), touched = shallowRef(null);
const shown = computed(() => touched.value || props.builds.best);
const rare = computed(() => props.builds.rows.filter((row) => row.rare));
const rows = computed(() => (unfolded.value ? props.builds.rows : props.builds.rows.filter((row) => !row.rare)));
// A column stands for the builds in sight, never for folded ones.
const columns = computed(() => props.builds.columns.map((column) => ({
  ...column, files: rows.value.map((row) => row.cells.get(column.name)).filter(Boolean),
})).filter((column) => column.files.length));
const hidden = computed(() => count(rare.value.flatMap((row) => row.files)));

const box = useTemplateRef("box");
const { arrivedState, measure } = useScroll(box);
useResizeObserver(box, () => {
  // The recommended build may start out of sight on a narrow window.
  const best = box.value.querySelector(".best"), edge = box.value.getBoundingClientRect().right;
  if (best) box.value.scrollLeft += Math.max(0, best.getBoundingClientRect().right - edge + 48);
  measure();
});
</script>

<template>
  <FileRow v-if="shown" :key="shown.name" :file="shown" :badge="shown === builds.best ? '推荐' : '刚才点的'" :tickable="false" />
  <div class="relative mt-3">
    <div ref="box" class="grid-box overflow-x-auto pb-2">
      <table class="builds border-separate border-spacing-0">
        <thead>
          <tr>
            <td></td>
            <th v-for="column in columns" :key="column.name" scope="col">
              <label class="head justify-center font-figure text-[15px] font-medium" :title="`${column.full}，整列`"><TickBox class="checkbox-xs" :files="column.files" :label="`选择 ${column.full} 的 ${column.files.length} 个文件`" />{{ column.name }}</label>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.kind">
            <th scope="row"><label class="head pr-3 text-sm font-normal" title="整行"><TickBox class="checkbox-xs" :files="row.files" :label="`选择 ${row.kind} 的 ${row.files.length} 个文件`" />{{ row.kind }}</label></th>
            <td v-for="column in columns" :key="column.name">
              <BuildCell v-if="row.cells.has(column.name)" :file="row.cells.get(column.name)" :best="row.cells.get(column.name) === builds.best" @touch="touched = $event" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="edge pointer-events-none absolute inset-y-0 -right-1 w-14 transition-opacity" :class="{ 'opacity-0': arrivedState.right }" aria-hidden="true"></div>
  </div>
  <div v-if="rare.length && !unfolded" class="unfold mt-2 text-center">
    <button type="button" class="btn btn-secondary rounded-full" @click="unfolded = true">其他 {{ rare.length }} 个平台{{ hidden ? `，已选 ${hidden}` : "" }}</button>
  </div>
  <FileRow v-for="file in builds.others" :key="file.name" :file="file" class="mt-1" />
</template>

<style>
.builds :is(th, td) { padding: 0.18rem; text-align: center; }
.builds :is(th, td):first-child { position: sticky; left: 0; z-index: 2; padding-left: 0; background: var(--color-base-100); text-align: left; }
.head { display: flex; align-items: center; gap: 0.5rem; min-height: 2.4rem; padding-inline: 0.4rem; border-radius: 0.65rem; color: var(--color-dim); white-space: nowrap; cursor: pointer; transition: background 140ms, color 140ms; }
.head:hover, .head:has(:checked, :indeterminate) { background: var(--color-secondary); color: var(--color-secondary-content); }
tbody .head { color: var(--color-base-content); }
.edge { background: linear-gradient(to right, transparent, var(--color-base-100)); }
</style>
