<script setup>
import { computed, ref, watchEffect } from "vue";
import { weigh, weights } from "../lib/api.js";
import { bytes, day, percent } from "../lib/format.js";
import SizeChart from "./SizeChart.vue";
import TickBox from "./TickBox.vue";

const props = defineProps({ story: Array, current: String, latest: String });
const emit = defineEmits(["pick"]);

const few = 12, many = 100, charted = 80;
const drawn = ref(few);
// Say what was weighed: a source archive is not what most people install.
const measure = computed(() => {
  const [{ file }] = props.story;
  const same = props.story.every((item) => item.file.kind === file.kind);
  return (same && { wheel: "wheel 大小", source: "源码包大小" }[file.kind]) || "大小";
});
watchEffect(() => props.story.slice(0, Math.max(charted, drawn.value + 1)).forEach((item) => weigh(item.file.url)));

const facts = computed(() => props.story.map((item) => ({ ...item, ...weights.get(item.file.url) })));
const change = (at) => {
  const one = facts.value[at], before = facts.value[at + 1];
  return one.size && before?.size && one.type === before.type ? (one.size / before.size - 1) * 100 : null;
};
const rows = computed(() => facts.value.slice(0, drawn.value).map((item, at) => ({ ...item, change: change(at) })));
// The chart waits for all its points, so that it does not redraw all the time.
const points = computed(() => {
  const part = props.story.slice(0, charted);
  if (!part.every((item) => weights.has(item.file.url))) return [];
  const known = facts.value.slice(0, charted).map((item, at) => ({ ...item, change: change(at) }))
    .filter((item) => item.size && item.date && item.type === props.story[0].type).sort((one, two) => one.date - two.date);
  // Files copied in one go share a date: there is no history to draw.
  return known.length > 3 && known.at(-1).date - known[0].date > 1728e5 ? known : [];
});
</script>

<template>
  <SizeChart v-if="points.length" :points="points" :current="current" :measure="measure" @pick="(version, stay) => emit('pick', version, stay)" />
  <table class="past w-full border-separate border-spacing-0">
    <thead>
      <tr class="text-right text-[13px] whitespace-nowrap text-dim">
        <td class="w-12 text-left"><label class="flex size-11 cursor-pointer items-center justify-center"><TickBox :files="story.flatMap((item) => item.all)" :label="`选择全部 ${story.length} 个版本的文件`" /></label></td>
        <th scope="col" class="px-2 text-left font-medium">版本</th>
        <th scope="col" class="px-3 font-medium">日期</th>
        <th scope="col" class="px-3 font-medium max-sm:px-1.5">{{ measure }}</th>
        <th scope="col" class="px-3 font-medium max-sm:hidden" title="较上一版">变化</th>
        <th scope="col" class="px-3 font-medium max-sm:hidden">文件</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="item in rows" :key="item.version" class="row version-row font-figure text-base font-medium tabular-nums" :class="{ on: item.version === current }">
        <td class="tick-cell"><label class="flex size-11 cursor-pointer items-center justify-center"><TickBox :files="item.all" :label="`选择 ${item.version} 的 ${item.all.length} 个文件`" /></label></td>
        <td class="text-left!"><a class="inline-flex min-h-9 items-center gap-2.5 rounded-md text-[17px] pointer-coarse:min-h-11" :href="`#${encodeURIComponent(item.version)}`" :aria-current="item.version === current ? 'true' : null" @click="emit('pick', item.version)">{{ item.version }}<span v-if="item.version === latest" class="badge badge-sm badge-secondary rounded-full font-sans">最新</span></a></td>
        <td class="text-dim">{{ day(item.date) }}</td>
        <td>{{ bytes(item.size) }}</td>
        <!-- Only growth that matters is coloured: it is what a reader should notice. -->
        <td class="max-sm:hidden" :class="item.change >= 1 ? 'text-warning' : 'text-dim'">{{ percent(item.change) }}</td>
        <td class="text-dim max-sm:hidden">{{ item.all.length }}</td>
      </tr>
    </tbody>
  </table>
  <div v-if="story.length > drawn" class="mt-3 text-center">
    <button type="button" class="older btn btn-secondary rounded-full" @click="drawn += many">更早的 {{ Math.min(many, story.length - drawn) }} 个版本</button>
  </div>
</template>

<style>
.version-row > td { padding-block: 0; }
.version-row > .tick-cell { padding: 0; }
@media (width < 40rem) {
  .version-row:is(:hover, .on) > td:nth-child(4) { border-radius: 0 0.75rem 0.75rem 0; }
}
.version-row:has(.tick:checked) > td { background: var(--color-secondary); border-top-color: transparent; }
</style>
