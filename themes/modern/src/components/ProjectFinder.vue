<script setup>
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import { onClickOutside, onKeyStroke } from "@vueuse/core";
import { Search } from "@lucide/vue";
import { learn, loadIndex, projects } from "../lib/api.js";
import { normal, pageOf, recent, search, simple } from "../lib/site.js";
import MarkedName from "./MarkedName.js";

defineProps({ big: Boolean });
const form = useTemplateRef("form"), input = useTemplateRef("input");
const typed = ref(""), open = ref(false), active = ref(0), index = shallowRef();
const words = computed(() => normal(typed.value));
const shown = computed(() => {
  const names = index.value?.names || [];
  return words.value ? search(names, words.value).slice(0, 7) : recent.value.filter((name) => names.includes(name));
});
const visible = computed(() => open.value && Boolean(index.value) && Boolean(words.value || shown.value.length));
const look = async () => {
  open.value = true;
  const answer = await loadIndex();
  // A server that did not answer may do so at the next try.
  index.value = answer.failed ? await loadIndex(true) : answer;
};
watch(shown, (names) => {
  active.value = 0;
  names.forEach((name) => learn(name, { urgent: true }).catch(() => {}));
});
const move = (step) => {
  const count = shown.value.length;
  if (visible.value && count) active.value = (active.value + step + count) % count;
};
const go = (event) => {
  const name = visible.value && shown.value[active.value];
  if (name) {
    event.preventDefault();
    location.href = pageOf(name);
  } else if (!words.value) event.preventDefault();
};
const leave = (event) => {
  if (!visible.value) return input.value.blur();
  // The browser would empty the field as well.
  event.preventDefault();
  open.value = false;
};
onClickOutside(form, () => { open.value = false; });
onKeyStroke("/", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  event.preventDefault();
  input.value.focus();
  nextTick(() => input.value.select());
});
</script>

<template>
  <form ref="form" class="finder relative w-full" :class="{ big }" :action="simple" role="search" @submit="go" @focusout="$event.relatedTarget && !form.contains($event.relatedTarget) && (open = false)">
    <Search class="pointer-events-none absolute top-1/2 z-10 -translate-y-1/2" :class="big ? 'left-6 text-dim max-md:left-5' : 'left-3.5 text-on-field'" :size="big ? 24 : 19" aria-hidden="true" />
    <input ref="input" v-model="typed" name="q" type="search" placeholder="查找包" aria-label="查找包" autocomplete="off" autocapitalize="off" spellcheck="false"
      role="combobox" aria-autocomplete="list" aria-controls="hits" :aria-expanded="visible" :aria-activedescendant="visible && shown.length ? `hit-${active}` : null"
      @focus="look" @input="look" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.esc="leave">
    <kbd class="kbd absolute top-1/2 -translate-y-1/2 border-0 max-md:hidden pointer-coarse:hidden" :class="big ? 'right-5 bg-soft text-dim' : 'right-3 bg-[#bdeaf012] text-on-field'" aria-hidden="true">/</kbd>
    <Transition name="pop">
      <div v-if="visible" class="hits absolute inset-x-0 top-full z-30 mt-2.5 origin-top rounded-box bg-base-100 p-2 text-base-content shadow-float">
        <p v-if="!words" class="px-3.5 pt-1.5 pb-1 text-[13px] text-dim">最近看过</p>
        <div v-if="shown.length" id="hits" role="listbox" :aria-label="words ? '匹配的项目' : '最近看过的项目'">
          <a v-for="(name, at) in shown" :id="`hit-${at}`" :key="name" role="option" tabindex="-1" :href="pageOf(name)" :aria-selected="at === active"
            class="flex min-h-11 items-center justify-between gap-4 rounded-field px-3.5 font-figure text-[17px] font-medium aria-selected:bg-secondary" @pointermove="active = at">
            <span class="truncate"><MarkedName :name="name" :words="words" /></span>
            <span class="flex-none text-[15px] text-dim tabular-nums">{{ projects.get(name)?.version }}</span>
          </a>
        </div>
        <p v-else class="px-3.5 py-2 text-sm text-dim">{{ index.locked ? "需要登录，按回车继续" : index.failed ? "服务器没有响应" : "没有匹配的项目" }}</p>
      </div>
    </Transition>
  </form>
</template>

<style>
.finder input { width: 100%; height: 2.75rem; padding: 0 3rem 0 2.6rem; border-radius: 99px; background: rgb(190 235 240 / 0.12); color: #fff; font-size: 1rem; transition: background 140ms, box-shadow 200ms; }
.finder input:focus { background: rgb(190 235 240 / 0.2); }
.finder input::placeholder { color: var(--color-on-field); opacity: 1; }
.finder:focus-within > kbd { display: none; }
.finder.big input { height: 4.5rem; padding: 0 4.5rem 0 4.1rem; border: 1px solid var(--edge); background: var(--search); color: var(--color-base-content); font: 500 1.375rem/1 var(--font-figure); box-shadow: 0 0 0 0 rgb(143 240 217 / 0), 0 20px 50px -16px rgb(0 0 0 / 0.6); }
.finder.big input::placeholder { color: var(--color-dim); }
.finder.big input:focus { outline: 0; box-shadow: 0 0 0 5px rgb(143 240 217 / 0.35), 0 20px 50px -16px rgb(0 0 0 / 0.6); }
@media (width < 48rem) {
  .finder input { padding-right: 1rem; }
  .finder.big input { height: 3.625rem; padding: 0 1.5rem 0 3.4rem; font-size: 1.125rem; }
}
</style>
