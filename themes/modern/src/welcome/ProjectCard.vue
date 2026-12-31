<script setup>
import { computed } from "vue";
import { projects } from "../lib/api.js";
import { ago, bytes } from "../lib/format.js";
import { pageOf } from "../lib/site.js";

const props = defineProps({ name: String });
const facts = computed(() => projects.get(props.name));
const shine = ({ currentTarget, clientX, clientY }) => {
  const { left, top } = currentTarget.getBoundingClientRect();
  currentTarget.style.setProperty("--px", `${clientX - left}px`);
  currentTarget.style.setProperty("--py", `${clientY - top}px`);
};
</script>

<template>
  <a class="parcel sheet" :href="pageOf(name)" data-project-link @pointermove="shine">
    <span class="flex items-center justify-between gap-3">
      <b class="truncate font-figure text-xl leading-tight font-semibold" :title="name">{{ name }}</b>
      <span v-if="facts" class="badge badge-secondary h-6.5 max-w-32 flex-none rounded-full font-figure text-[14.5px] font-semibold tabular-nums"><span class="truncate">{{ facts.version }}</span></span>
    </span>
    <time v-if="facts?.day" class="mt-0.5 block text-[13.5px] text-dim" :datetime="facts.day" :title="facts.day">{{ ago(facts.day) }}</time>
    <span v-if="facts" class="mt-auto flex items-baseline justify-between gap-3 font-figure text-[15px] font-medium text-dim tabular-nums">
      <span>{{ bytes(facts.size) }}</span><span>{{ facts.versions }} 个版本</span>
    </span>
  </a>
</template>

<style>
.parcel { position: relative; z-index: 0; display: flex; flex-direction: column; height: 136px; padding: 1.1rem 1.25rem; overflow: hidden; transition: translate 260ms var(--ease-out), box-shadow 260ms var(--ease-out); animation: arrive 420ms var(--ease-out) backwards; animation-delay: calc(var(--at) * 30ms); }
/* The steps of the logo show under the pointer. */
.parcel::before { content: ""; position: absolute; inset: 0; z-index: -1; background: radial-gradient(11rem 8rem at var(--px, 100%) var(--py, 100%), var(--color-secondary), transparent); opacity: 0; transition: opacity 260ms; }
.parcel:hover { translate: 0 -5px; box-shadow: var(--shadow-lift); }
.parcel:hover::before { opacity: 1; }
.parcel:active { translate: 0 -1px; }
@keyframes arrive { from { opacity: 0; translate: 0 10px; } }
</style>
