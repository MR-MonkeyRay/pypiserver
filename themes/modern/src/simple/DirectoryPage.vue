<script setup>
import { computed, nextTick, ref, shallowRef, useTemplateRef } from "vue";
import { onKeyStroke, useIntersectionObserver, useWindowScroll } from "@vueuse/core";
import { ArrowDown, ArrowUp, Search, X } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import ProjectTable, { columns } from "../components/ProjectTable.vue";
import SiteFooter from "../components/SiteFooter.vue";
import SiteNav from "../components/SiteNav.vue";
import { loadIndex, projects } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { home, normal, pageOf, search } from "../lib/site.js";

const props = defineProps({ names: Array });
const input = useTemplateRef("input"), table = useTemplateRef("table"), more = useTemplateRef("more");
const typed = ref(new URLSearchParams(location.search).get("q") || "");
const words = computed(() => normal(typed.value));
const by = ref({ key: "name", way: 1 });
const rows = shallowRef([]), drawn = ref(0), active = ref(-1);
const portion = 120;
const reading = ref(true), failed = ref(false);
const arrange = () => {
  const { key, way } = by.value;
  const found = words.value ? search(props.names, words.value) : props.names;
  if (key !== "name") {
    const value = (name) => projects.value.get(name)?.[key] ?? "";
    rows.value = found.toSorted((one, two) => {
      const a = value(one), b = value(two);
      return a === b ? 0 : a === "" ? 1 : b === "" ? -1 : a < b ? -way : way;
    });
  } else rows.value = way < 0 ? found.toReversed() : found;
  drawn.value = portion;
  active.value = words.value && rows.value.length ? 0 : -1;
};
const sort = (column) => {
  const way = by.value.key === column.key ? -by.value.way : column.first;
  by.value = { key: column.key, way };
  arrange();
  say(t(way > 0 ? "sortedUp" : "sortedDown", t(column.label)));
};
const selected = computed(() => columns.find(({ key }) => key === by.value.key));
const change = () => {
  const url = new URL(location);
  if (words.value) url.searchParams.set("q", typed.value.trim());
  else url.searchParams.delete("q");
  history.replaceState(history.state, "", url);
  arrange();
};
const clear = () => {
  typed.value = "";
  change();
  input.value.focus();
};
const move = async (step) => {
  active.value = Math.max(0, Math.min(active.value + step, rows.value.length - 1));
  if (active.value >= drawn.value) drawn.value += portion;
  await nextTick();
  table.value?.$el.tBodies[0].rows[active.value]?.scrollIntoView({ block: "nearest" });
};
const go = () => {
  const name = rows.value[active.value];
  if (name) location.href = pageOf(name);
};
onKeyStroke("/", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || !input.value) return;
  event.preventDefault();
  input.value.focus();
  input.value.select();
});
const { y } = useWindowScroll();
useIntersectionObserver(more, ([entry]) => { if (entry.isIntersecting) drawn.value += portion; }, { rootMargin: "300px" });
const load = async () => {
  reading.value = true;
  const result = await loadIndex(failed.value);
  reading.value = false;
  failed.value = !result.names;
  if (by.value.key !== "name") arrange();
};
arrange();
if (props.names.length) load();
</script>

<template>
  <header class="stage">
    <SiteNav here />
    <div class="wrap flex flex-wrap items-end justify-between gap-x-6 gap-y-5 pt-5 pb-9 max-md:pb-6">
      <h1 class="count" aria-live="polite">
        <b class="font-wide font-extrabold tabular-nums">{{ rows.length }}</b>
        <span>{{ t(words ? 'matching' : 'projects', rows.length).replace(/^\d+\s*/, '') }}</span>
      </h1>
      <form v-if="names.length" class="relative mb-1.5 w-full max-w-140 md:flex-1 md:basis-72" role="search" @submit.prevent="go">
        <Search class="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-navy" :size="22" aria-hidden="true" />
        <input ref="input" v-model="typed" type="search" name="q" :placeholder="t('filter')" :aria-label="t('filterProjects')" autocomplete="off" autocapitalize="off" spellcheck="false"
          class="field h-15 px-14 font-wide text-lg font-semibold" @input="change" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.esc="input.blur()">
        <button v-if="typed" type="button" class="btn btn-bare btn-round absolute top-2 right-2 text-navy" :aria-label="t('clearFilter')" @click="clear"><X :size="20" aria-hidden="true" /></button>
        <kbd v-else class="absolute top-4 right-5 font-mono text-lg text-navy max-md:hidden pointer-coarse:hidden" aria-hidden="true">/</kbd>
      </form>
    </div>
  </header>
  <main v-if="!names.length">
    <CommandDock name="upload" :choices="{ upload: `twine upload --repository-url ${home} dist/*` }" />
    <p class="wrap pt-10 text-xl">{{ t('empty') }}</p>
  </main>
  <main v-else class="wrap pt-4">
    <div v-if="failed" class="mb-4 flex items-center gap-3" role="status">{{ t('indexFailed') }}<button class="btn btn-soft" @click="load">{{ t('retry') }}</button></div>
    <div v-if="rows.length" class="mb-3 flex items-center justify-end gap-2 text-sm md:hidden">
      <label for="order" class="text-dim">{{ t('sort') }}</label>
      <select id="order" class="menu" :value="by.key" @change="sort(columns.find(c => c.key === $event.target.value))">
        <template v-for="column in columns" :key="column.key"><option v-if="column.first" :value="column.key">{{ t(column.label) }}</option></template>
      </select>
      <button type="button" class="way btn btn-soft btn-round" :aria-label="t(by.way > 0 ? 'turnDown' : 'turnUp')" @click="sort(selected)"><component :is="by.way > 0 ? ArrowUp : ArrowDown" :size="18" aria-hidden="true" /></button>
    </div>
    <ProjectTable v-if="rows.length" ref="table" :names="rows.slice(0, drawn)" :label="t('all')" :words="words" :active="active" :reading="reading" :by="by" @sort="sort" />
    <div v-else class="py-12 text-center text-dim">{{ t('noMatch') }}<button type="button" class="btn btn-soft mx-auto mt-4 flex" @click="clear">{{ t('clearFilter') }}</button></div>
    <button v-if="drawn < rows.length" ref="more" class="btn btn-soft mt-4" @click="drawn += portion">{{ t('more') }}</button>
    <button v-if="y > 1400" type="button" class="btn btn-round btn-sun fixed right-5 bottom-5 z-20" :aria-label="t('toFilter')" @click="input.focus(); input.scrollIntoView({ block: 'center' })"><ArrowUp :size="22" aria-hidden="true" /></button>
  </main>
  <SiteFooter><span>pypiserver</span><span>{{ t('projects', names.length) }}</span></SiteFooter>
</template>

<style>
.count { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.16em; font: 400 clamp(2.5rem, 8vw, 8rem)/1 var(--font-giant); }
.count b { font-size: 1.55em; line-height: 0.88; font-stretch: 80%; color: var(--color-sun); }
.count:lang(en) span { font: 750 0.78em/1 var(--font-wide); letter-spacing: -0.04em; }
</style>
