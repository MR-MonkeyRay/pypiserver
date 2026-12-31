<script setup>
import { computed, nextTick, ref, shallowRef, useTemplateRef } from "vue";
import { onKeyStroke, useWindowScroll } from "@vueuse/core";
import { ArrowDown, ArrowUp, ArrowUpDown, Search, X } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import SiteField from "../components/SiteField.vue";
import SiteFooter from "../components/SiteFooter.vue";
import { learn, projects } from "../lib/api.js";
import { say } from "../lib/say.js";
import { vSeen } from "../lib/seen.js";
import { home, normal, pageOf, search } from "../lib/site.js";
import ProjectRow from "./ProjectRow.vue";

const props = defineProps({ names: Array });
document.title = "全部项目 - Python 包索引";

const columns = [
  { key: "name", label: "项目", first: 1 },
  { key: "version", label: "版本" },
  { key: "day", label: "日期", first: -1 },
  { key: "size", label: "大小", first: -1 },
  { key: "versions", label: "历史版本", first: -1 },
];
const input = useTemplateRef("input"), body = useTemplateRef("body");
const typed = ref(new URLSearchParams(location.search).get("q") || "");
const words = computed(() => normal(typed.value));
const by = ref({ key: "name", way: 1 });
const rows = shallowRef([]), drawn = ref(0), active = ref(-1);
const portion = 120;

const arrange = () => {
  const { key, way } = by.value;
  const found = search(props.names, words.value);
  if (key !== "name") {
    const value = (name) => projects.get(name)?.[key] || "";
    found.sort((one, two) => {
      const a = value(one), b = value(two);
      // What is not known stays at the end, whichever way the rest goes.
      return a === b ? 0 : a === "" ? 1 : b === "" ? -1 : a < b ? -way : way;
    });
  } else if (way < 0) found.reverse();
  rows.value = found;
  drawn.value = portion;
  active.value = words.value && found.length ? 0 : -1;
};

/* Sorting by a fact needs it for every row, not only for those on screen. */
const job = shallowRef(null), read = ref(0);
const gather = async () => {
  job.value?.stop.abort();
  const missing = search(props.names, words.value).filter((name) => !projects.has(name));
  if (!missing.length) {
    job.value = null;
    return true;
  }
  const mine = { stop: new AbortController(), total: missing.length };
  job.value = mine;
  read.value = 0;
  const { signal } = mine.stop;
  await Promise.allSettled(missing.map((name) => learn(name, { signal }).finally(() => {
    if (job.value === mine) read.value += 1;
  })));
  if (job.value !== mine) return false;
  job.value = null;
  return !signal.aborted;
};
const sort = async (key, way) => {
  if (key !== "name" && !(await gather())) return;
  if (key === "name") job.value?.stop.abort();
  by.value = { key, way };
  arrange();
  say(`按${columns.find((column) => column.key === key).label}${way > 0 ? "升序" : "降序"}排列`);
};
const press = ({ key, first }) => sort(key, by.value.key === key ? -by.value.way : first);

const change = async () => {
  const url = new URL(location);
  if (words.value) url.searchParams.set("q", typed.value.trim());
  else url.searchParams.delete("q");
  history.replaceState(history.state, "", url);
  arrange();
  if (by.value.key !== "name" && (await gather())) arrange();
};
const clear = () => {
  typed.value = "";
  change();
  input.value.focus();
};

/* Rows ask for their facts when they come into view, and give up when they
   leave before it is their turn. */
const asking = new Map();
const look = (name, visible) => {
  if (!visible) {
    asking.get(name)?.abort();
    asking.delete(name);
  } else if (!projects.has(name) && !asking.has(name)) {
    const stop = new AbortController();
    asking.set(name, stop);
    learn(name, { signal: stop.signal, urgent: true }).catch(() => {}).finally(() => {
      if (asking.get(name) === stop) asking.delete(name);
    });
  }
};

const move = async (step) => {
  active.value = Math.max(0, Math.min(active.value + step, Math.min(drawn.value, rows.value.length) - 1));
  await nextTick();
  body.value.children[active.value]?.scrollIntoView({ block: "nearest" });
};
const go = () => {
  const name = rows.value[Math.max(active.value, 0)];
  if (name) location.href = pageOf(name);
};
onKeyStroke("/", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || !input.value) return;
  event.preventDefault();
  input.value.focus();
  input.value.select();
});
const { y } = useWindowScroll();
const top = () => {
  scrollTo({ top: 0, behavior: "smooth" });
  input.value.focus({ preventScroll: true });
};
arrange();
</script>

<template>
  <SiteField here>
    <h1 class="pt-6 pb-17 font-figure text-[46px] leading-tight font-medium max-md:pt-3 max-md:pb-14 max-md:text-[34px]" aria-live="polite">
      {{ names.length ? `${rows.length} 个${words ? "匹配" : "项目"}` : "还没有包" }}
    </h1>
  </SiteField>

  <main v-if="!names.length" class="wrap">
    <CommandDock name="upload" :choices="{ 上传: `twine upload --repository-url ${home} dist/*` }" />
  </main>
  <main v-else class="wrap">
    <form class="filter dock-sheet flex h-17 items-center" role="search" @submit.prevent="go">
      <Search class="pointer-events-none absolute left-6 text-dim" :size="21" aria-hidden="true" />
      <input ref="input" v-model="typed" type="search" name="q" placeholder="筛选" aria-label="筛选项目" autocomplete="off" autocapitalize="off" spellcheck="false"
        class="h-full w-full rounded-box bg-transparent pr-16 pl-14 font-figure text-[19px] font-medium outline-none placeholder:text-dim placeholder:opacity-100"
        @input="change" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.esc="input.blur()">
      <button v-if="typed" type="button" class="clear btn btn-ghost btn-circle absolute right-3.5 text-dim" title="清除筛选" aria-label="清除筛选" @click="clear"><X :size="20" aria-hidden="true" /></button>
      <kbd v-else class="kbd absolute right-6 border-0 bg-soft text-dim max-md:hidden pointer-coarse:hidden" aria-hidden="true">/</kbd>
    </form>

    <div class="sheet mt-6.5 overflow-clip px-3 py-2 max-md:mt-4.5 max-md:px-2">
      <div v-if="job" class="reading flex items-center gap-4 px-3 py-2 text-sm text-dim">
        <span class="flex-none tabular-nums">读取 {{ read }} / {{ job.total }}</span>
        <progress class="progress progress-primary flex-1" :value="read" :max="job.total" aria-label="读取进度"></progress>
        <button type="button" class="btn btn-ghost btn-sm" @click="job.stop.abort()">停止</button>
      </div>
      <label v-if="rows.length" class="flex items-center justify-end gap-2 px-2 pt-1 text-sm text-dim md:hidden">
        排序
        <select class="select select-ghost w-auto bg-soft font-medium text-base-content" @change="press(columns[$event.target.value])">
          <template v-for="(column, at) in columns" :key="column.key"><option v-if="column.first" :value="at" :selected="by.key === column.key">{{ column.label }}</option></template>
        </select>
      </label>
      <table v-if="rows.length" class="dir w-full table-fixed border-separate border-spacing-0">
        <thead class="max-md:hidden">
          <tr>
            <th v-for="column in columns" :key="column.key" scope="col" :aria-sort="by.key === column.key ? (by.way > 0 ? 'ascending' : 'descending') : null"
              class="sticky top-0 z-10 border-b border-base-300 bg-base-100 px-3 text-right text-[13px] font-medium text-dim first:w-[38%] first:text-left">
              <button v-if="column.first" type="button" class="inline-flex h-11 cursor-pointer items-center gap-1.5 hover:text-base-content" :class="{ 'text-base-content': by.key === column.key }" @click="press(column)">
                {{ column.label }}
                <component :is="by.key !== column.key ? ArrowUpDown : by.way > 0 ? ArrowUp : ArrowDown" :size="14" :class="{ 'opacity-55': by.key !== column.key }" aria-hidden="true" />
              </button>
              <template v-else>{{ column.label }}</template>
            </th>
          </tr>
        </thead>
        <tbody ref="body">
          <ProjectRow v-for="(name, at) in rows.slice(0, drawn)" :key="name" v-seen="(visible) => look(name, visible)" :name="name" :words="words" :active="at === active" />
        </tbody>
      </table>
      <div v-else class="none py-12 text-center text-dim">
        没有匹配的项目
        <button type="button" class="btn btn-secondary mx-auto mt-3.5 flex rounded-full" @click="clear">清除筛选</button>
      </div>
    </div>
    <div v-seen="(visible) => { if (visible && drawn < rows.length) drawn += portion; }" class="h-px"></div>
    <Transition name="pop">
      <button v-if="y > 1400" type="button" class="to-top btn btn-circle btn-lg btn-neutral fixed right-6 bottom-6 z-20 shadow-float max-md:right-4 max-md:bottom-4" title="回到筛选" aria-label="回到筛选" @click="top"><ArrowUp :size="22" aria-hidden="true" /></button>
    </Transition>
  </main>

  <SiteFooter><span>pypiserver</span><span v-if="names.length">{{ names.length }} 个项目</span></SiteFooter>
</template>

<style>
.filter:has(input:focus) { box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 45%, transparent), var(--shadow-float); }
</style>
