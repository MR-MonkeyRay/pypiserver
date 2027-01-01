<script>
export const columns = [
  { key: "name", label: "project", first: 1 },
  { key: "version", label: "version" },
  { key: "time", label: "date", first: -1 },
  { key: "size", label: "size", first: -1 },
  { key: "versions", label: "releases", first: -1 },
];
</script>

<script setup>
import { ArrowDown, ArrowUp, ArrowUpDown } from "@lucide/vue";
import { projects } from "../lib/api.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { pageOf } from "../lib/site.js";
import MarkedName from "./MarkedName.js";
import WheelMark from "./WheelMark.vue";

defineProps({ names: Array, label: String, words: String, active: Number, reading: Boolean, by: Object });
defineEmits(["sort"]);
</script>

<template>
  <table class="dir w-full table-fixed border-separate border-spacing-0 text-right" :aria-label="label">
    <thead class="max-md:sr-only">
      <tr>
        <th v-for="column in columns" :key="column.key" scope="col" :aria-sort="by?.key === column.key ? (by.way > 0 ? 'ascending' : 'descending') : null"
          class="sticky top-0 z-10 h-11 border-b border-line bg-ground px-3 text-sm font-medium text-dim first:w-[38%] first:text-left">
          <button v-if="by && column.first" type="button" class="inline-flex h-11 items-center gap-1.5 hover:text-ink max-md:hidden" :class="{ 'text-ink': by.key === column.key }" @click="$emit('sort', column)">
            {{ t(column.label) }}<component :is="by.key !== column.key ? ArrowUpDown : by.way > 0 ? ArrowUp : ArrowDown" :size="14" aria-hidden="true" />
          </button>
          <span :class="{ 'md:hidden': by && column.first }">{{ t(column.label) }}</span>
        </th>
      </tr>
    </thead>
    <tbody class="font-wide font-medium tabular-nums">
      <tr v-for="(name, at) in names" :key="name" :class="{ on: at === active }">
        <td class="text-left">
          <a class="flex min-h-11 items-center gap-3 text-lg font-bold" :href="pageOf(name)" data-project-link>
            <WheelMark :name="name" :versions="projects.get(name)?.versions" class="size-8 flex-none" />
            <span class="min-w-0 truncate max-md:whitespace-normal max-md:wrap-anywhere"><MarkedName :name="name" :words="words" /></span>
          </a>
          <span v-if="projects.has(name)" class="ml-11 flex flex-wrap gap-x-3 text-sm text-dim md:hidden">{{ projects.get(name).day }} <span>{{ bytes(projects.get(name).size) }}</span><span>{{ t('versions', projects.get(name).versions) }}</span></span>
        </td>
        <td class="wrap-anywhere max-md:w-1/4"><span v-if="reading" class="waiting inline-block h-4 w-14 align-middle"></span>{{ projects.get(name)?.version }}</td>
        <td class="text-dim max-md:hidden">{{ projects.get(name)?.day }}</td>
        <td class="max-md:hidden">{{ bytes(projects.get(name)?.size) }}</td>
        <td class="text-dim max-md:hidden">{{ projects.get(name)?.versions }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style>
.dir td { border-bottom: 1px solid var(--line); padding: 0.45rem 0.75rem; }
.dir tr:is(:hover, :focus-within, .on) td { background: var(--sunk); }
.dir tr:is(:hover, :focus-within, .on) a { color: var(--link); }
.dir a > * { transition: transform 320ms var(--ease-out); }
.dir a:is(:hover, :focus-visible) > * { transform: translateX(8px); }
.dir a:is(:hover, :focus-visible) .wheel { transform: translateX(8px) rotate(29deg); }
@media (width < 48rem) { .dir td { padding: 0.5rem 0.25rem; } }
</style>
