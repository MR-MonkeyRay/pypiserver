<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { useColorMode, useElementSize } from "@vueuse/core";
import UPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { bytes, day, percent } from "../lib/format.js";

const props = defineProps({ points: Array, current: String, measure: String });
const emit = defineEmits(["pick"]);

const newest = computed(() => props.points.at(-1).date);
const ranges = computed(() => [["全部", 0], ["3 年", 3], ["1 年", 1]].map(([label, years]) => {
  const from = years ? new Date(newest.value).setFullYear(newest.value.getFullYear() - years) : 0;
  return { label, years, from, count: props.points.filter((point) => point.date >= from).length };
}).filter((range, at, all) => !at || (range.count > 2 && range.count < all[0].count)));
// Recent years say more than one odd release long ago.
const years = ref(ranges.value.find((range) => range.years === 3 && range.count > 5)?.years || 0);
const range = computed(() => ranges.value.find((item) => item.years === years.value) || ranges.value[0]);

const chosen = computed(() => props.points.findIndex((point) => point.version === props.current));
const hovered = ref(null);
const shown = computed(() => props.points[hovered.value ?? chosen.value] || props.points.at(-1));

const box = useTemplateRef("box"), { width } = useElementSize(box);
const mode = useColorMode({ attribute: "data-theme", storageKey: "theme", disableTransition: false });
const steps = [0, 1, 2, 3].flatMap((power) => [1, 2, 5, 10, 20, 50, 100, 200, 500].map((step) => step * 1024 ** power));
const two = (number) => String(number).padStart(2, "0");
const month = 28 * 86400;
let plot;
const draw = () => {
  plot?.destroy();
  if (!width.value) return;
  const style = getComputedStyle(box.value), color = (name) => style.getPropertyValue(`--color-${name}`).trim();
  const line = color("primary"), text = color("dim"), rule = color("base-300"), ground = color("base-100");
  const font = `500 13px ${style.getPropertyValue("--font-figure")}`;
  const axis = { stroke: text, font, ticks: { show: false } };
  plot = new UPlot({
    width: width.value,
    height: 200,
    legend: { show: false },
    padding: [12, 14, 0, 0],
    cursor: { y: false, drag: { x: false, y: false }, points: { size: 11, width: 2, stroke: ground, fill: line } },
    scales: {
      x: { range: () => {
        const from = Math.max(range.value.from / 1000, props.points[0].date / 1000), to = newest.value / 1000;
        return [from - (to - from) * 0.015, to];
      } },
      y: { range: (_, low, high) => {
        // A change below a tenth of the size should not look like a leap.
        const span = Math.max(high - low, high * 0.1), middle = (low + high) / 2;
        return [Math.max(0, middle - span * 0.65), middle + span * 0.65];
      } },
    },
    axes: [
      { ...axis, size: 30, grid: { show: false }, space: 70, values: (_, marks, __, ___, step) => marks.map((mark) => {
        const date = new Date(mark * 1000), year = date.getFullYear();
        if (step >= 12 * month) return String(year);
        return step >= month ? `${year}-${two(date.getMonth() + 1)}` : `${two(date.getMonth() + 1)}-${two(date.getDate())}`;
      }) },
      { ...axis, side: 1, size: 70, incrs: steps, space: 44, grid: { stroke: rule, width: 1 }, values: (_, marks) => marks.map((mark) => bytes(mark) || "0") },
    ],
    series: [{}, {
      stroke: line,
      width: 2,
      paths: UPlot.paths.stepped({ align: 1 }),
      fill: ({ ctx, bbox }) => {
        const shade = ctx.createLinearGradient(0, bbox.top, 0, bbox.top + bbox.height);
        shade.addColorStop(0, `${line}48`);
        shade.addColorStop(1, `${line}00`);
        return shade;
      },
      points: { show: props.points.length <= 60, size: 6, width: 1.5, stroke: line, fill: ground },
    }],
    hooks: {
      setCursor: [({ cursor }) => { hovered.value = cursor.left >= 0 ? cursor.idx : null; }],
      ready: [({ over }) => {
        over.style.cursor = "pointer";
        over.addEventListener("click", () => { if (hovered.value != null) emit("pick", props.points[hovered.value].version); });
      }],
      draw: [(own) => {
        const point = props.points[chosen.value];
        if (!point || point.date < range.value.from) return;
        const { ctx } = own, ratio = devicePixelRatio;
        ctx.beginPath();
        ctx.arc(own.valToPos(point.date / 1000, "x", true), own.valToPos(point.size, "y", true), 6 * ratio, 0, 7);
        Object.assign(ctx, { fillStyle: line, strokeStyle: ground, lineWidth: 2 * ratio });
        ctx.fill();
        ctx.stroke();
      }],
    },
  }, [props.points.map((point) => point.date / 1000), props.points.map((point) => point.size)], box.value);
};
onMounted(() => watch([width, range, () => mode.value, () => props.points], draw, { immediate: true, flush: "post" }));
watch(chosen, () => plot?.redraw(false));
onBeforeUnmount(() => plot?.destroy());

const keys = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };
const press = (event) => {
  const at = event.key === "Home" ? 0 : event.key === "End" ? props.points.length - 1 : chosen.value + keys[event.key];
  if (Number.isNaN(at)) return;
  event.preventDefault();
  if (props.points[at]) emit("pick", props.points[at].version, true);
};
</script>

<template>
  <section class="chart mb-5" :aria-label="`各版本的${measure}`">
    <header class="mb-1 flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1">
      <div class="now flex flex-wrap gap-x-4 font-figure text-[17px] font-medium tabular-nums" aria-hidden="true">
        <span>{{ shown.version }}</span><span>{{ bytes(shown.size) }}</span><span class="text-dim">{{ percent(shown.change) }}</span><span class="text-dim">{{ day(shown.date) }}</span>
      </div>
      <div v-if="ranges.length > 1" class="tabs tabs-box tabs-sm bg-soft p-1 shadow-none" role="group" aria-label="时间范围">
        <button v-for="item in ranges" :key="item.label" type="button" class="tab" :class="{ 'tab-active': item === range }" :aria-pressed="item === range" @click="years = item.years">{{ item.label }}</button>
      </div>
    </header>
    <div ref="box" class="plot h-[200px] rounded-lg" tabindex="0" role="slider" :aria-label="`各版本的${measure}，用左右方向键切换版本`" aria-valuemin="1" :aria-valuemax="points.length" :aria-valuenow="chosen + 1"
      :aria-valuetext="chosen < 0 ? '当前版本不在图中' : `${current}，${day(points[chosen].date)}，${bytes(points[chosen].size)}`" @keydown="press"></div>
  </section>
</template>

<style>
.plot .u-cursor-x { border-right: 1px dashed var(--color-outline); }
</style>
