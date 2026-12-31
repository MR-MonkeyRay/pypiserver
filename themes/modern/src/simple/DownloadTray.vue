<script setup>
/* What is chosen floats above the page until it is dropped. */
import { computed, ref, useTemplateRef, watch } from "vue";
import { onClickOutside, useClipboard } from "@vueuse/core";
import { Check, ChevronUp, Download, Link, Square, TriangleAlert, X } from "@lucide/vue";
import FileName from "../components/FileName.js";
import { weigh, weights } from "../lib/api.js";
import { bytes } from "../lib/format.js";
import { say } from "../lib/say.js";
import { cancel, choose, chosen, forget, heavy, saveArchive, saveEach, task, total } from "./selection.js";

const files = computed(() => [...chosen]);
const groups = computed(() => Object.entries(Object.groupBy(files.value, (file) => ` ${file.version}`)));
const open = ref(false), tray = useTemplateRef("tray");
// Every size is one request: leave the sum out for a very long list.
watch(files, (list) => {
  forget();
  if (!list.length) open.value = false;
  if (list.length <= 200) list.forEach((file) => weigh(file.url));
});
const sum = computed(() => total(files.value));
const apart = computed(() => files.value.length === 1 || heavy(files.value));
const save = () => (apart.value ? saveEach : saveArchive)(files.value);
const trouble = computed(() => task.failed.length > 0 || /登录|中断|无法/.test(task.note));
const drop = () => {
  cancel();
  chosen.clear();
  say("已取消选择");
};
const { copy, copied } = useClipboard({ legacy: true, copiedDuring: 1600 });
onClickOutside(tray, () => { open.value = false; });
</script>

<template>
  <Transition name="tray">
    <section v-if="files.length" ref="tray" class="tray fixed bottom-5 left-1/2 z-40 w-max max-w-[calc(100%-1.5rem)] text-white max-md:bottom-3" aria-label="已选文件" @keydown.esc="open = false">
      <Transition name="rise">
        <div v-if="open" id="tray-list" class="absolute bottom-full left-1/2 mb-2.5 w-[min(36rem,100vw-1.5rem)] -translate-x-1/2 overflow-hidden rounded-box bg-base-100 text-base-content shadow-float">
          <div class="max-h-[min(22rem,50dvh)] overflow-y-auto px-5 py-3">
            <template v-for="[version, list] in groups" :key="version">
              <h3 class="mt-1.5 font-figure text-sm font-medium text-dim">{{ version }}</h3>
              <ul>
                <li v-for="file in list" :key="file.name" class="flex min-h-9 items-center gap-3 border-base-300 py-1 leading-normal not-first:border-t">
                  <TriangleAlert v-if="task.failed.includes(file.name)" :size="16" class="flex-none text-error" aria-label="下载失败" />
                  <span class="min-w-0 flex-1 font-mono text-[13px] wrap-anywhere"><FileName :name="file.name" /></span>
                  <span class="flex-none font-figure text-sm font-medium text-dim tabular-nums">{{ bytes(weights.get(file.url)?.size) }}</span>
                  <button type="button" class="btn btn-ghost btn-circle btn-sm flex-none text-dim pointer-coarse:size-11" :disabled="task.running" title="移除" :aria-label="`移除 ${file.name}`" @click="choose([file], false)"><X :size="16" aria-hidden="true" /></button>
                </li>
              </ul>
            </template>
          </div>
          <div class="flex flex-wrap gap-1 border-t border-base-300 px-3 py-2">
            <button type="button" class="each btn btn-ghost btn-sm pointer-coarse:h-11" :disabled="task.running" @click="saveEach(files)"><Download :size="16" aria-hidden="true" />逐个下载</button>
            <button type="button" class="links btn btn-ghost btn-sm pointer-coarse:h-11" @click="copy(files.map((file) => file.href).join('\n')); say('已复制链接');"><component :is="copied ? Check : Link" :size="16" aria-hidden="true" />复制链接</button>
          </div>
        </div>
      </Transition>
      <div class="bar flex items-center gap-2 rounded-full p-2 whitespace-nowrap">
        <button type="button" class="drop on-field-button text-on-field!" title="取消选择" aria-label="取消选择" @click="drop"><X :size="20" aria-hidden="true" /></button>
        <button type="button" class="list-toggle flex h-11 cursor-pointer items-center gap-2 rounded-full px-3 transition-colors hover:bg-[#bdeaf024]" :aria-expanded="open" aria-controls="tray-list" @click="open = !open">
          <span><b class="mr-1 font-figure text-[19px] font-semibold tabular-nums">{{ files.length }}</b>个文件</span>
          <span class="total font-figure font-medium text-on-field tabular-nums max-sm:hidden">{{ bytes(sum) }}</span>
          <ChevronUp :size="17" class="text-on-field transition-[rotate]" :class="{ 'rotate-180': open }" aria-hidden="true" />
        </button>
        <span v-if="task.note" class="note max-w-60 truncate pr-1 text-sm max-md:absolute max-md:bottom-full max-md:left-1/2 max-md:mb-2 max-md:-translate-x-1/2 max-md:rounded-full max-md:bg-neutral max-md:px-4 max-md:py-1.5 max-md:shadow-float" :class="trouble ? 'text-[#ff9078]' : 'text-accent'">{{ task.note }}</span>
        <button v-if="task.running" type="button" class="stop btn btn-accent relative min-w-34 overflow-hidden rounded-full border-0" @click="cancel">
          <span class="absolute inset-0 origin-left bg-white/70 transition-transform duration-200" :style="{ transform: `scaleX(${task.share})` }"></span>
          <Square :size="14" class="relative" fill="currentColor" aria-hidden="true" /><span class="relative tabular-nums">停止 {{ task.label }}</span>
        </button>
        <button v-else type="button" class="save btn btn-accent min-w-28 rounded-full border-0" @click="save"><Download :size="18" aria-hidden="true" />{{ files.length === 1 ? "下载" : apart ? "逐个下载" : trouble ? "重试" : "打包下载" }}</button>
      </div>
    </section>
  </Transition>
</template>

<style>
.tray { translate: -50% 0; }
.tray > .bar { background: radial-gradient(18rem 8rem at 85% 0, var(--glow), transparent) var(--color-neutral); box-shadow: var(--shadow-float), inset 0 0 0 1px rgb(190 235 240 / 0.14); }
.tray-enter-active { transition: translate 380ms cubic-bezier(0.3, 1.25, 0.5, 1); }
.tray-leave-active { transition: translate 220ms ease-in; }
.tray-enter-from, .tray-leave-to { translate: -50% calc(100% + 3.75rem); }
.rise-enter-active, .rise-leave-active { transition: opacity 160ms, transform 160ms var(--ease-out); }
.rise-enter-from, .rise-leave-to { opacity: 0; transform: translateY(0.6rem); }
/* The last lines of the page stay readable above the tray. */
#app:has(.tray) footer { padding-bottom: 7rem; }
</style>
