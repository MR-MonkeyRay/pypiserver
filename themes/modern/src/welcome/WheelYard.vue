<script setup>
/* Every project is a wheel: the larger its file, the larger the wheel, with one
   ring for each version. The canvas is a picture for the pointer only; search
   and the lists reach the same projects. */
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { usePreferredReducedMotion, useResizeObserver } from "@vueuse/core";
import WheelMark from "../components/WheelMark.vue";
import { projects } from "../lib/api.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { pageOf } from "../lib/site.js";
import { look, navy, rings, wedge } from "../lib/wheel.js";
import { createYard, step } from "../lib/yard.js";

// Names, the most important first, and the element that wheels can lie on.
const props = defineProps({ names: Array, bar: Object });
const canvas = useTemplateRef("canvas"), stage = useTemplateRef("stage"), cover = useTemplateRef("cover");
const motion = usePreferredReducedMotion();
const yard = createYard();
let brush, scale = 1, width = 0, floor = 0, made = 0, frame = 0, before = 0, late = 0, slow = false;

/* ---------- Pictures ---------- */
const labelled = 50;
const canvasOf = (r) => {
  const size = Math.ceil(r * 2 * scale) + 4, sheet = document.createElement("canvas"), pen = sheet.getContext("2d");
  sheet.width = sheet.height = size;
  pen.translate(size / 2, size / 2);
  pen.scale(scale, scale);
  return [sheet, pen];
};
const disc = (pen, r, color) => {
  pen.beginPath();
  pen.arc(0, 0, r, 0, 7);
  pen.fillStyle = color;
  pen.fill();
};
/** The turning part, and for large wheels a cap with the name that never turns. */
const picture = (name, r) => {
  const { tread, wedge: second, turn, wide } = look(name), { version, versions } = projects.value.get(name);
  const rim = Math.max(1.2, r * 0.03), hub = r >= labelled ? 0.64 : 0.24;
  const [sheet, pen] = canvasOf(r);
  disc(pen, r, navy);
  disc(pen, r - rim, tread);
  pen.fillStyle = second;
  pen.fill(new Path2D(wedge(r - rim, turn, wide)));
  pen.strokeStyle = navy;
  pen.lineWidth = Math.max(1, r * 0.026);
  for (const ring of rings(r, versions, hub)) {
    pen.beginPath();
    pen.arc(0, 0, ring, 0, 7);
    pen.stroke();
  }
  disc(pen, r * hub, navy);
  if (r < labelled) return { sheet };
  const [cap, ink] = canvasOf(r * hub), room = r * hub * 1.76;
  ink.textAlign = "center";
  ink.textBaseline = "middle";
  // Long names take two lines, cut where a separator is.
  const cut = name.length > 13 ? [...name.matchAll(/-/g)].map(({ index }) => index).sort((one, two) => Math.abs(one - name.length / 2) - Math.abs(two - name.length / 2))[0] : 0;
  const lines = cut ? [name.slice(0, cut + 1), name.slice(cut + 1)] : [name];
  ink.font = "800 100px Anybody";
  const size = Math.min(r * 0.24, ...lines.map((line) => (100 * room) / ink.measureText(line).width));
  ink.font = `800 ${size}px Anybody`;
  ink.fillStyle = "#fff";
  lines.forEach((line, at) => ink.fillText(line, 0, (at - lines.length / 2) * size * 1.02));
  ink.font = `600 ${Math.max(11, r * 0.14)}px Anybody`;
  ink.fillStyle = tread === "#ffffff" ? second : tread;
  ink.fillText(version, 0, size * (lines.length / 2) + r * 0.08, room * 0.8);
  return { sheet, cap };
};
const paint = () => {
  brush.setTransform(1, 0, 0, 1, 0, 0);
  brush.clearRect(0, 0, canvas.value.width, canvas.value.height);
  for (const { x, y, r, turn, drawn, sheet, cap } of yard.wheels) {
    const grown = r / drawn, cos = Math.cos(turn) * grown, sin = Math.sin(turn) * grown;
    brush.setTransform(cos, sin, -sin, cos, x * scale, y * scale);
    brush.drawImage(sheet, -sheet.width / 2, -sheet.height / 2);
    if (cap) {
      brush.setTransform(grown, 0, 0, grown, x * scale, y * scale);
      brush.drawImage(cap, -cap.width / 2, -cap.height / 2);
    }
  }
};

/* ---------- Time ---------- */
const sweep = () => {
  for (let at = yard.wheels.length - 1; at >= 0; at -= 1) if (yard.wheels[at].loose && yard.wheels[at].y > floor + yard.wheels[at].r * 1.2) yard.wheels.splice(at, 1);
};
// Skip the animation, not the browser's next paint. Never play an entire
// simulation in a resize observer or while handling a search keystroke.
let remaining = 0;
const settle = () => {
  const deadline = performance.now() + 6;
  while (remaining && !yard.asleep) {
    yard.tick();
    if (!(--remaining % 8)) {
      sweep();
      if (performance.now() >= deadline) break;
    }
  }
  if (remaining && !yard.asleep) frame = requestAnimationFrame(run);
  else {
    sweep();
    paint();
    follow();
  }
};
const run = (now) => {
  const passed = Math.min(50, now - before);
  before = now;
  // Remote desktops without a graphics card may take long for each picture.
  late = passed > 34 ? late + 1 : Math.max(0, late - 1);
  if (late > 24 && !dragging) slow = true;
  frame = 0;
  if (!dragging && (slow || motion.value === "reduce")) return settle();
  for (let left = Math.max(1, Math.round(passed / 1000 / step)); left > 0; left -= 1) yard.tick();
  sweep();
  paint();
  follow();
  if (!yard.asleep) frame = requestAnimationFrame(run);
};
const start = () => {
  yard.wake();
  remaining = 1800;
  if (frame || !seen) return;
  before = performance.now();
  frame = requestAnimationFrame(run);
};

/* ---------- Which wheels ---------- */
// The same start for the same project, so that a reload looks familiar.
const chance = (id) => ((Math.imul(id + 1, 2654435761) >>> 0) % 1000) / 1000;
const fill = () => {
  if (!width || !props.names) return;
  const some = props.names.slice(0, Math.min(90, Math.ceil((width * floor) / 7000)));
  // Files differ by a factor of thousands: a root keeps the small ones in sight.
  const weight = (name) => Math.max(projects.value.get(name).size || 0, 2e3) ** 0.42;
  const all = some.reduce((sum, name) => sum + weight(name), 0), most = Math.min(165, width * 0.21, floor * 0.2);
  const radius = (name) => Math.max(13, Math.min(most, Math.sqrt((width * floor * 0.25 * weight(name)) / all / Math.PI)));
  const wanted = new Set(some);
  over.value = null;
  drop();
  for (let at = yard.wheels.length - 1; at >= 0; at -= 1) {
    const wheel = yard.wheels[at];
    if (wheel.loose || (wheel.y < -wheel.r && !wanted.has(wheel.name))) yard.wheels.splice(at, 1);
    else wheel.loose = !wanted.has(wheel.name);
  }
  const { right = 0 } = room().bar || {};
  for (const name of some) {
    const r = radius(name), there = yard.wheels.find((wheel) => wheel.name === name && !wheel.loose);
    if (there) {
      if (Math.abs(there.drawn - r) > 0.5) Object.assign(there, { cap: null, drawn: r, goal: r }, picture(name, r));
      continue;
    }
    const id = made += 1, spot = chance(id * 7);
    // Enter beside the search field, leaving the heading legible.
    const from = right ? right + r : 0;
    yard.wheels.push({
      id, name, r, goal: 0, drawn: r, loose: false, ...picture(name, r),
      x: Math.max(r, Math.min(width - r, from + spot * (width - from))), y: -r - chance(id * 5) * floor * Math.min(3, 0.4 + some.length / 25),
      vx: (chance(id * 11) - 0.5) * (right ? 200 : 700), vy: 0, turn: chance(id * 13) * 6, spin: (chance(id * 17) - 0.5) * 8,
    });
  }
  start();
};
const room = () => {
  const frame = stage.value.getBoundingClientRect(), bar = props.bar?.getBoundingClientRect();
  return { width, floor, bar: bar && bar.width < width * 0.8 && { left: bar.left - frame.left, right: bar.right - frame.left, top: bar.top - frame.top, height: bar.height } };
};
const resize = () => {
  const { clientWidth, clientHeight } = stage.value;
  const ratio = Math.min(2, devicePixelRatio || 1);
  if (clientWidth === width && clientHeight === floor && ratio === scale) return;
  scale = ratio;
  width = clientWidth;
  floor = clientHeight;
  Object.assign(canvas.value, { width: width * scale, height: floor * scale });
  yard.resize(room());
  fill();
};
let seen = true;
const watcher = new IntersectionObserver(([{ isIntersecting }]) => {
  seen = isIntersecting;
  if (seen && !yard.asleep) start();
  if (!seen) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
});
onMounted(async () => {
  brush = canvas.value.getContext("2d");
  // The names are drawn once: wait for their letters.
  await document.fonts.load("800 20px Anybody").catch(() => {});
  if (!canvas.value) return;
  resize();
  watcher.observe(stage.value);
});
watch(() => props.names, fill, { flush: "post" });
useResizeObserver(stage, () => { if (width) resize(); });
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  watcher.disconnect();
});

/* ---------- The pointer ---------- */
// A real link lies over the wheel under the pointer, so that it opens like any
// other link: in a new tab, from its menu, or as the start of a page transition.
const over = shallowRef(null), spot = ref({}), moved = ref(false);
const facts = computed(() => over.value && projects.value.get(over.value.name));
let dragging = false, origin = null;
const follow = () => {
  if (over.value) spot.value = { left: `${over.value.x}px`, top: `${over.value.y}px`, "--r": `${over.value.r}px` };
};
const place = ({ clientX, clientY }) => {
  const { left, top } = stage.value.getBoundingClientRect();
  return [clientX - left, clientY - top];
};
const hover = (event) => {
  if (dragging) return;
  over.value = frame && (slow || motion.value === "reduce") ? null : yard.at(...place(event)) || null;
  follow();
};
const grab = (event) => {
  if (event.button) return;
  hover(event);
  moved.value = false;
  if (over.value && event.pointerType === "mouse") origin = place(event);
};
const drag = (event) => {
  if (!origin || !over.value || !cover.value) return hover(event);
  const [x, y] = place(event);
  if (!dragging) {
    if (Math.hypot(x - origin[0], y - origin[1]) < 6) return;
    dragging = moved.value = true;
    cover.value.setPointerCapture(event.pointerId);
    yard.grab(over.value, x, y);
  }
  yard.drag(Math.max(0, Math.min(width, x)), Math.min(floor, y));
  start();
};
const leave = () => {
  if (!dragging) over.value = origin = null;
};
const openWheel = (event) => {
  if (frame && (slow || motion.value === "reduce")) return;
  const wheel = yard.at(...place(event));
  if (wheel && !moved.value) location.href = pageOf(wheel.name);
};
const drop = () => {
  origin = null;
  if (!dragging) return;
  dragging = false;
  yard.drop();
  start();
};
</script>

<template>
  <div ref="stage" class="absolute inset-0 overflow-hidden" aria-hidden="true" @pointermove="drag" @pointerdown="grab" @pointerup="drop" @pointercancel="drop" @pointerleave="leave">
    <canvas ref="canvas" class="absolute inset-0 size-full" @click="openWheel"></canvas>
    <a v-if="over" ref="cover" class="cover" :href="pageOf(over.name)" :style="spot" tabindex="-1" draggable="false" data-project-link @click="moved && $event.preventDefault()">
      <WheelMark :name="over.name" :versions="facts?.versions" class="cover-mark" />
      <span class="cover-text" :class="{ below: over.y - over.r < 70, left: over.x > stage.clientWidth - 150, right: over.x < 150 }"><b>{{ over.name }}</b> {{ facts?.version }}<small v-if="facts">{{ [bytes(facts.size), t('versions', facts.versions)].filter(Boolean).join(' · ') }}</small></span>
    </a>
  </div>
</template>

<style>
.cover { position: absolute; width: calc(var(--r) * 2); height: calc(var(--r) * 2); translate: -50% -50%; border-radius: 50%; outline: 4px solid #fff; cursor: grab; touch-action: pan-y; user-select: none; }
.cover:active { cursor: grabbing; }
/* Only there for the transition to the page of the project. */
.cover-mark { width: 100%; height: 100%; opacity: 0; }
.cover-mark[style] { opacity: 1; }
.cover-text { position: absolute; bottom: calc(100% + 0.75rem); left: 50%; translate: -50% 0; padding: 0.45rem 0.9rem; background: #fff; color: var(--navy); font: 500 0.9375rem/1.35 var(--font-wide); white-space: nowrap; pointer-events: none; }
.cover-text.below { top: calc(100% + 0.75rem); bottom: auto; }
.cover-text.left { right: 0; left: auto; translate: none; }
.cover-text.right { left: 0; translate: none; }
.cover-text b { font-weight: 800; }
.cover-text small { display: block; font-size: 0.8125rem; color: #4d5479; }
</style>
