<script setup>
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from "vue";
import { onClickOutside, onKeyStroke } from "@vueuse/core";
import { Search } from "@lucide/vue";
import { loadIndex, projects } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { normal, pageOf, recent, search, simple } from "../lib/site.js";
import MarkedName from "./MarkedName.js";
import WheelMark from "./WheelMark.vue";

defineProps({ big: Boolean });
const emit = defineEmits(["search"]);
const form = useTemplateRef("form"), input = useTemplateRef("input");
// Nothing is active until the arrow keys choose, so that Enter lists all matches.
const typed = ref(""), open = ref(false), active = ref(-1), index = shallowRef();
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
watch(shown, () => { active.value = -1; });
watch(active, (at) => {
  if (at >= 0) document.getElementById(`hit-${at}`)?.scrollIntoView({ block: "nearest" });
}, { flush: "post" });
watch(words, (value) => emit("search", value));
const move = (step) => {
  const count = shown.value.length;
  if (visible.value && count) active.value = active.value < 0 && step < 0 ? count - 1 : (active.value + step + count) % count;
};
const go = (event) => {
  const name = (visible.value && shown.value[active.value]) || shown.value.find((item) => normal(item) === words.value);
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
    <Search class="pointer-events-none absolute top-1/2 z-10 -translate-y-1/2 text-[#0b1040]" :class="big ? 'left-7 max-md:left-5' : 'left-4'" :size="big ? 26 : 19" :stroke-width="2.4" aria-hidden="true" />
    <input ref="input" v-model="typed" class="field" name="q" type="search" :placeholder="t('find')" :aria-label="t('find')" autocomplete="off" autocapitalize="off" spellcheck="false"
      role="combobox" aria-autocomplete="list" aria-controls="hits" :aria-expanded="visible" :aria-activedescendant="visible && active >= 0 ? `hit-${active}` : null"
      @focus="look" @input="look" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.esc="leave">
    <kbd class="absolute top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-[#eef0fc] font-mono text-sm text-[#4d5479] max-md:hidden pointer-coarse:hidden" :class="big ? 'right-6' : 'right-2.5'" aria-hidden="true">/</kbd>
    <Transition name="pop">
      <div v-if="visible" class="hits absolute inset-x-0 top-full z-30 mt-2 max-h-[min(27rem,50dvh)] overflow-y-auto bg-ground p-2 text-ink">
        <p v-if="!words" class="px-3 pt-1.5 pb-1 text-[0.8125rem] text-dim">{{ t("seen") }}</p>
        <div v-if="shown.length" id="hits" role="listbox" :aria-label="t(words ? 'matches' : 'seen')">
          <a v-for="(name, at) in shown" :id="`hit-${at}`" :key="name" role="option" tabindex="-1" :href="pageOf(name)" :aria-selected="at === active" data-project-link
            class="roll flex min-h-12 items-center gap-3 px-3 font-wide text-[1.0625rem] font-semibold aria-selected:bg-sunk" @pointermove="active = at">
            <WheelMark :name="name" :versions="projects.get(name)?.versions" class="size-7 flex-none" />
            <span class="min-w-0 flex-1 truncate"><MarkedName :name="name" :words="words" /></span>
            <span class="flex-none text-[0.9375rem] font-medium text-dim">{{ projects.get(name)?.version }}</span>
          </a>
        </div>
        <p v-else class="px-3 py-2 text-sm text-dim">{{ t(index.locked ? "signInToSearch" : index.failed ? "noAnswer" : "noMatch") }}</p>
      </div>
    </Transition>
  </form>
</template>

<style>
.finder .field { height: 2.75rem; padding: 0 3rem 0 2.75rem; font-size: 1rem; }
.finder:focus-within > kbd { display: none; }
.finder.big .field { height: 4.5rem; padding: 0 4rem 0 4.25rem; font: 600 1.375rem/1 var(--font-wide); }
/* Square, because it is a piece of the ground. The line keeps it apart from the
   ground of the page in the dark. */
.hits { outline: 2px solid var(--navy); }
:root[data-theme="dark"] .hits { outline-color: var(--edge); }
@media (width < 48rem) {
  .finder.big .field { height: 3.75rem; padding: 0 1.5rem 0 3.4rem; font-size: 1.125rem; }
}
</style>
