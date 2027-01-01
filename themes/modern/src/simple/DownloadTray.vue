<script setup>
import { computed, ref, useTemplateRef, watch } from "vue";
import { onClickOutside, useClipboard } from "@vueuse/core";
import { Check, ChevronUp, Download, Link, Square, TriangleAlert, X } from "@lucide/vue";
import FileName from "../components/FileName.js";
import { weigh } from "../lib/api.js";
import { versionLabel } from "../lib/files.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { cancel, choose, chosen, forget, heavy, saveArchive, saveEach, task, total } from "./selection.js";

const files = computed(() => [...chosen.values()]);
const groups = computed(() => Map.groupBy(files.value, (file) => file.version));
const open = ref(false), tray = useTemplateRef("tray"), toggle = useTemplateRef("toggle");
watch(files, (list) => {
  forget();
  if (!list.length) open.value = false;
});
const sum = computed(() => total(files.value));
const apart = computed(() => files.value.length === 1 || heavy(files.value, sum.value) || task.note === "tooBig");
const save = () => (apart.value ? saveEach : saveArchive)(files.value);
const trouble = computed(() => ["signInToGet", "broken", "tooBig", "noneSaved", "someSaved"].includes(task.note));
const drop = () => {
  cancel();
  chosen.clear();
  say(t("dropped"));
};
const { copy, copied } = useClipboard({ legacy: true, copiedDuring: 1600 });
const links = async () => {
  await copy(files.value.map((file) => file.href).join("\n"));
  say(t("copiedLinks"));
};
onClickOutside(tray, () => { open.value = false; });
</script>

<template>
  <Transition name="tray">
    <section v-if="files.length" ref="tray" class="tray fixed bottom-3 left-1/2 z-40 flex w-[min(36rem,100%-1rem)] flex-col-reverse items-center gap-2 text-sm md:bottom-5" :aria-label="t('tray')" @keydown.esc="open = false; toggle.focus()">
      <div class="bar flex max-w-full items-center gap-1 rounded-full border border-edge bg-navy p-1.5 text-white sm:gap-2 sm:p-2">
        <button type="button" class="drop btn btn-round btn-stage" :title="t('drop')" :aria-label="t('drop')" @click="drop"><X :size="20" aria-hidden="true" /></button>
        <button ref="toggle" type="button" class="list-toggle btn btn-stage px-1.5 sm:px-3" :aria-expanded="open" :aria-controls="open ? 'tray-list' : null" @click="open = !open">
          <span class="font-wide tabular-nums max-[26rem]:sr-only">{{ t("files", files.length) }}</span>
          <span class="font-wide tabular-nums min-[26rem]:hidden" aria-hidden="true">{{ files.length }}</span>
          <span class="total font-wide text-[#dce2ff] tabular-nums max-sm:hidden">{{ bytes(sum) }}</span>
          <ChevronUp :size="17" class="transition-[rotate]" :class="{ 'rotate-180': open }" aria-hidden="true" />
        </button>
        <button v-if="task.running" type="button" class="stop btn btn-sun relative min-w-32 overflow-hidden max-sm:px-3" @click="cancel">
          <span class="absolute inset-0 origin-left bg-white/70 transition-transform" :style="{ transform: `scaleX(${task.share})` }"></span>
          <Square :size="14" class="relative" fill="currentColor" aria-hidden="true" /><span class="relative tabular-nums">{{ t("stop") }} {{ task.label }}</span>
        </button>
        <button v-else type="button" class="save btn btn-sun max-sm:px-3 max-sm:text-[13px]" @click="save"><Download :size="18" class="max-[26rem]:hidden" aria-hidden="true" />{{ t(files.length === 1 ? 'download' : apart ? 'each' : trouble ? 'retry' : 'archive') }}</button>
      </div>
      <p v-if="task.note" class="note bg-navy px-4 py-2 text-center" :class="trouble ? 'text-[#ffb09e]' : 'text-sun'">{{ task.message }}</p>
      <Transition name="pop">
        <div v-if="open" id="tray-list" class="w-full overflow-y-auto border-2 border-ink bg-ground">
          <div class="px-4 py-2">
            <template v-for="[version, list] in groups" :key="version">
              <h3 class="mt-1.5 font-wide font-semibold wrap-anywhere text-dim">{{ versionLabel(version) }}</h3>
              <ul>
                <li v-for="file in list" :key="file.url" class="flex min-h-10 items-center gap-2 border-line py-1 not-first:border-t">
                  <TriangleAlert v-if="task.failed.has(file.url)" :size="16" class="flex-none text-alarm" role="img" :aria-label="t('failed')" />
                  <span class="min-w-0 flex-1 font-mono text-[13px] wrap-anywhere" :title="file.url"><FileName :name="file.name" /></span>
                  <span class="flex-none font-wide font-medium text-dim tabular-nums">{{ bytes(weigh(file).size) }}</span>
                  <button type="button" class="btn btn-bare btn-round btn-small text-dim" :disabled="task.running" :title="t('remove')" :aria-label="t('removeWhat', file.name)" @click="choose([file], false)"><X :size="16" aria-hidden="true" /></button>
                </li>
              </ul>
            </template>
          </div>
          <div class="flex flex-wrap gap-1 border-t border-line p-2">
            <button type="button" class="each btn btn-bare btn-small" :disabled="task.running" @click="saveEach(files)"><Download :size="16" aria-hidden="true" />{{ t("each") }}</button>
            <button type="button" class="links btn btn-bare btn-small" @click="links"><component :is="copied ? Check : Link" :size="16" aria-hidden="true" />{{ t(copied ? "copied" : "copyLinks") }}</button>
          </div>
        </div>
      </Transition>
    </section>
  </Transition>
</template>

<style>
.tray { translate: -50% 0; pointer-events: none; }
.tray > * { pointer-events: auto; }
#tray-list { max-height: min(26rem, 100dvh - 12rem); }
#tray-list :focus-visible { outline-color: var(--link); }
.tray-enter-active, .tray-leave-active { transition: translate 240ms var(--ease-out); }
.tray-enter-from, .tray-leave-to { translate: -50% calc(100% + 2rem); }
/* The last lines of the page stay readable above the tray. */
#app:has(.tray) footer { padding-bottom: 10rem; }
</style>
