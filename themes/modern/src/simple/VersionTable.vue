<script setup>
import { computed, ref } from "vue";
import { versionLabel } from "../lib/files.js";
import { bytes, day, percent } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import TickBox from "./TickBox.vue";

const props = defineProps({ story: Array, current: String, latest: String, measure: String });
const emit = defineEmits(["pick"]);
const few = 12, many = 100;
const drawn = ref(few), years = ref(0);
const maximum = computed(() => props.story.reduce((max, item) => Math.max(max, item.size || 0), 1));
const ranges = computed(() => {
  const newest = props.story.reduce((max, item) => Math.max(max, Number(item.date) || 0), 0);
  const date = new Date(newest);
  return [3, 1].map((years) => ({ years, from: new Date(newest).setFullYear(date.getFullYear() - years) }))
    .filter(({ from }) => props.story.some((item) => item.date && item.date < from));
});
const visible = computed(() => {
  const range = ranges.value.find((item) => item.years === years.value);
  return range ? props.story.filter((item) => item.date >= range.from) : props.story;
});
const all = computed(() => visible.value.flatMap((item) => item.all));
const change = (item) => {
  // Compare adjacent releases of the same distribution type, not two different
  // platforms, or two distant releases that happen to match a date filter.
  const before = props.story[item.index + 1];
  return item.size != null && before?.size && item.type === before.type ? (item.size / before.size - 1) * 100 : null;
};
const rows = computed(() => visible.value.slice(0, drawn.value).map((item) => ({ ...item, change: change(item) })));
const pick = (event, version) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  emit("pick", version);
};
</script>

<template>
  <div v-if="ranges.length" class="mb-3 flex flex-wrap items-center justify-end gap-1" role="group" :aria-label="t('range')">
    <button v-for="n in [0, ...ranges.map((item) => item.years)]" :key="n" type="button" class="btn btn-small" :class="years === n ? 'btn-soft text-link' : 'btn-bare text-dim'" :aria-pressed="years === n" @click="years = n; drawn = few">{{ n ? t('years', n) : t('everything') }}</button>
  </div>
  <table class="past w-full text-right" :aria-label="t('sizes', measure)">
    <thead>
      <tr class="text-sm text-dim">
        <td class="w-11"><label class="grid size-11 place-items-center"><TickBox :files="all" :label="t('chooseVersions', visible.length)" /></label></td>
        <th scope="col" class="text-left">{{ t("version") }}</th>
        <th scope="col" class="max-[30rem]:hidden">{{ t("date") }}</th>
        <th scope="col" class="w-1/3 max-sm:w-1/4">{{ measure }}</th>
        <th scope="col" class="max-sm:hidden" :title="t('changeHelp')">{{ t("change") }}</th>
        <th scope="col" class="max-sm:hidden">{{ t("tabFiles") }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="item in rows" :key="item.version" class="version-row border-t border-line font-wide text-base font-medium tabular-nums hover:bg-sunk max-sm:text-sm" :class="{ on: item.version === current }">
        <td><label class="grid size-11 place-items-center"><TickBox :files="item.all" :label="t('chooseFiles', item.all.length, versionLabel(item.version))" /></label></td>
        <td class="text-left">
          <a class="link inline-flex min-h-11 flex-wrap items-center gap-x-2 py-1 font-semibold wrap-anywhere" :href="`#${encodeURIComponent(item.version)}`" :aria-current="item.version === current ? 'true' : null" @click="pick($event, item.version)">{{ versionLabel(item.version) }}<span v-if="item.version === latest" class="tag">{{ t("latest") }}</span></a>
          <span v-if="item.date" class="block pb-2 text-xs text-dim min-[30rem]:hidden">{{ day(item.date) }}</span>
        </td>
        <td class="whitespace-nowrap text-dim max-[30rem]:hidden">{{ day(item.date) }}</td>
        <td :title="item.file.name">
          <div v-if="item.size != null" class="flex items-center justify-end gap-x-4 gap-y-1 whitespace-nowrap max-lg:flex-col-reverse max-lg:items-end">
            <span class="h-2 w-full bg-line" aria-hidden="true"><span class="block h-full bg-link" :class="{ 'min-w-px': item.size }" :style="{ width: `${100 * item.size / maximum}%` }"></span></span>
            <span class="min-w-[9ch]">{{ bytes(item.size) }}</span>
          </div>
        </td>
        <td class="max-sm:hidden" :class="item.change >= 1 ? 'text-alarm' : 'text-dim'">{{ percent(item.change) }}</td>
        <td class="text-dim max-sm:hidden">{{ item.all.length }}</td>
      </tr>
    </tbody>
  </table>
  <div v-if="visible.length > drawn" class="mt-5 text-center">
    <button type="button" class="older btn btn-soft" @click="drawn += many">{{ t("older", Math.min(many, visible.length - drawn)) }}</button>
  </div>
</template>

<style>
.past th { font-weight: 500; }
.past :is(td, th):not(:first-child) { padding-inline: min(1vw, 0.75rem); }
.version-row.on, .version-row:has(.tick:checked) { background: var(--sunk); }
</style>
