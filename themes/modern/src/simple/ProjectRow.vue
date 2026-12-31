<script setup>
import { computed } from "vue";
import MarkedName from "../components/MarkedName.js";
import { projects } from "../lib/api.js";
import { bytes } from "../lib/format.js";
import { pageOf } from "../lib/site.js";

const props = defineProps({ name: String, words: String, active: Boolean });
const facts = computed(() => projects.get(props.name));
</script>

<template>
  <tr class="row project-row font-figure text-base font-medium tabular-nums" :class="{ on: active }">
    <td class="text-left">
      <a class="block truncate rounded-md text-lg max-md:text-[17px] max-md:whitespace-normal max-md:wrap-anywhere" :href="pageOf(name)" data-project-link><b class="font-medium"><MarkedName :name="name" :words="words" /></b></a>
      <span class="flex flex-wrap gap-x-3.5 text-sm text-dim md:hidden"><span>{{ facts?.day || "\u00a0" }}</span><span>{{ bytes(facts?.size) }}</span><span v-if="facts">{{ facts.versions }} 个版本</span></span>
    </td>
    <td class="truncate max-md:w-28">{{ facts?.version }}</td>
    <td class="text-dim max-md:hidden">{{ facts?.day }}</td>
    <td class="text-dim max-md:hidden">{{ bytes(facts?.size) }}</td>
    <td class="text-dim max-md:hidden">{{ facts?.versions }}</td>
  </tr>
</template>

<style>
/* Tables: right-aligned figures, one quiet rule per row. A highlighted row is
   one rounded shape without the rules around it. */
.row > td { height: 2.9rem; padding: 0.375rem 0.75rem; border-top: 1px solid var(--color-base-300); text-align: right; white-space: nowrap; transition: background 140ms; }
.row > td:first-child { text-align: left; }
.row:first-child > td { border-top-color: transparent; }
.row:is(:hover, .on) > td { border-top-color: transparent; background: var(--color-soft); }
.row:is(:hover, .on) + .row > td { border-top-color: transparent; }
.row:is(:hover, .on) > td:first-child { border-radius: 0.75rem 0 0 0.75rem; }
.row:is(:hover, .on) > td:last-child { border-radius: 0 0.75rem 0.75rem 0; }
.row:is(:hover, .on) a { color: var(--color-primary); }
@media (width < 48rem) {
  .row > td { padding: 0.55rem; }
  .project-row:is(:hover, .on) > td:nth-child(2) { border-radius: 0 0.75rem 0.75rem 0; }
}
</style>
