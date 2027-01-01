<script setup>
import { computed, ref, watch } from "vue";
import { versionLabel } from "../lib/files.js";
import { bytes, day } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { project } from "../lib/site.js";
import { look, rings, wedge } from "../lib/wheel.js";

const props = defineProps({ story: Array, current: String, measure: String });
const emit = defineEmits(["pick"]);
const colors = look(project);
const count = computed(() => props.story.length);
const at = computed(() => props.story.findIndex((item) => item.version === props.current));
// Leave room between spokes on a young project. Older projects fill the circle.
const step = computed(() => 360 / Math.max(count.value, 15));
const sector = computed(() => wedge(374, -step.value / 2, step.value));
const thickness = computed(() => Math.min(21, step.value * 2.2));
const spokes = computed(() => {
  const max = props.story.reduce((size, item) => Math.max(size, item.size || 0), 1);
  return props.story.map(({ version, size, date }, index) => {
    // A short tick marks an unmeasured file without inventing a size.
    const label = versionLabel(version), length = size == null ? 24 : Math.max(2, 201 * size / max);
    const text = [label, bytes(size), day(date)].filter(Boolean).join(" · ");
    const fits = size != null && thickness.value >= 15 && length > 17 + label.length * 10;
    return { index, label, text, size, length, fits, rotation: 180 - index * step.value };
  });
});

/* Drag the wheel itself. Only commit on release: crossing fifty spokes should
   not fetch fifty descriptions or put fifty entries in the browser history. */
const angle = ref(at.value * step.value), moving = ref(false);
const snap = () => {
  const target = at.value * step.value;
  angle.value = count.value < 15 ? target : target + 360 * Math.round((angle.value - target) / 360);
};
watch(at, snap);
const shown = computed(() => {
  if (!moving.value) return at.value;
  const index = Math.round(angle.value / step.value);
  return ((index % count.value) + count.value) % count.value;
});
const hub = computed(() => spokes.value[shown.value]);
const flip = (spoke) => Math.cos((spoke.rotation + shown.value * step.value) * Math.PI / 180) < 0;
const choose = (index) => {
  if (props.story[index] && index !== at.value) emit("pick", props.story[index].version);
  else snap();
};
let drag;
const bearing = (x, y) => Math.atan2(y - drag.cy, x - drag.cx) * 180 / Math.PI;
const grab = (event) => {
  if (count.value < 2 || event.button || drag) return;
  const { left, top, width } = event.currentTarget.getBoundingClientRect();
  const { clientX: x, clientY: y, pointerId: id } = event;
  drag = { id, x, y, cx: left + width / 2, cy: top + width / 2, hit: event.target.closest("[data-at]")?.dataset.at };
  // On touch screens leave the vertical gesture to the page.
  drag.middle = event.pointerType === "touch" || Math.hypot(x - drag.cx, y - drag.cy) < width * 0.15;
  drag.last = bearing(x, y);
  drag.start = angle.value;
  drag.turn = 0;
  event.currentTarget.setPointerCapture(id);
};
const turn = ({ pointerId, clientX: x, clientY: y }) => {
  if (drag?.id !== pointerId || (!moving.value && Math.hypot(x - drag.x, y - drag.y) < 5)) return;
  moving.value = true;
  if (drag.middle) drag.turn = (drag.x - x + drag.y - y) / 2;
  else {
    const next = bearing(x, y);
    drag.turn += (next - drag.last + 540) % 360 - 180;
    drag.last = next;
  }
  const value = drag.start + drag.turn;
  angle.value = count.value < 15 ? Math.max(0, Math.min(value, (count.value - 1) * step.value)) : value;
};
const drop = (event) => {
  if (drag?.id !== event.pointerId) return;
  const index = moving.value ? shown.value : Number(drag.hit);
  drag = null;
  moving.value = false;
  if (event.type === "pointerup") choose(index);
  else snap();
};
const keys = { ArrowLeft: 1, ArrowDown: 1, ArrowRight: -1, ArrowUp: -1 };
const press = (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const index = event.key === "Home" ? count.value - 1 : event.key === "End" ? 0 : at.value + keys[event.key];
  if (Number.isNaN(index)) return;
  event.preventDefault();
  choose(index);
};
</script>

<template>
  <svg class="version-wheel wheel block aspect-square rounded-full font-wide select-none" viewBox="-380 -380 760 760"
    :role="count > 1 ? 'slider' : 'img'" :tabindex="count > 1 ? 0 : null" :aria-label="t(count > 1 ? 'sizesHelp' : 'sizes', measure)"
    :aria-valuemin="count > 1 ? 1 : null" :aria-valuemax="count > 1 ? count : null" :aria-valuenow="count > 1 ? count - shown : null" :aria-valuetext="count > 1 ? hub.text : null"
    @keydown="press" @pointerdown="grab" @pointermove="turn" @pointerup="drop" @pointercancel="drop" @lostpointercapture="drop">
    <g class="rotor" :class="{ moving }" :style="{ transform: `rotate(${angle}deg)` }">
      <g v-memo="[spokes, shown]">
        <circle r="374" :fill="colors.tread" />
        <path :d="wedge(374, colors.turn, colors.wide)" :fill="colors.wedge" />
        <circle v-for="r in rings(374, count, 0.42)" :key="r" :r="r" fill="none" stroke="var(--navy)" stroke-width="2" opacity="0.22" />
        <g v-for="s in spokes" :key="s.index" v-memo="[s, s.index === shown, s.fits && flip(s)]" class="spoke" :data-at="s.index" :transform="`rotate(${s.rotation})`">
          <title>{{ s.text }}</title>
          <path :d="sector" fill="transparent" />
          <rect x="155" :y="-thickness / 2" :width="s.length" :height="thickness" :fill="s.index === shown ? 'var(--color-sun)' : 'var(--navy)'" :stroke="s.index === shown ? 'var(--navy)' : 'none'" :stroke-width="Math.min(3, step)" :opacity="s.size == null ? 0.45 : 1" />
          <text v-if="s.fits" x="165" :class="{ flip: flip(s) }" dominant-baseline="central" font-size="15" font-weight="700" :fill="s.index === shown ? 'var(--navy)' : 'white'">{{ s.label }}</text>
        </g>
      </g>
    </g>
    <path v-if="count > 1" d="M-377 -16L-355 0L-377 16Z" fill="var(--color-sun)" stroke="var(--navy)" stroke-width="3" class="pointer-events-none" />
    <circle class="hub" r="146" fill="var(--stage)" />
    <g text-anchor="middle" fill="white" class="pointer-events-none">
      <text :font-size="Math.min(62, 342 / hub.label.length)" font-weight="800" :y="hub.size == null ? 16 : 4">{{ hub.label }}</text>
      <text v-if="hub.size != null" y="48" font-size="24" font-weight="600">{{ bytes(hub.size) }}</text>
    </g>
  </svg>
</template>

<style>
.version-wheel { view-transition-name: project; }
.version-wheel[role="slider"] { cursor: grab; touch-action: pan-y pinch-zoom; }
.version-wheel .flip { transform-box: fill-box; transform-origin: center; transform: rotate(180deg); }
.version-wheel[role="slider"]:active { cursor: grabbing; }
.version-wheel:focus-visible .hub { stroke: #fff; stroke-width: 7; }
.version-wheel .rotor { transform-origin: 0 0; }
.version-wheel .rotor:not(.moving) { transition: transform 450ms var(--ease-out); }
.version-wheel[role="slider"] .spoke:hover > path { fill: rgb(11 16 64 / 0.14); }
</style>
