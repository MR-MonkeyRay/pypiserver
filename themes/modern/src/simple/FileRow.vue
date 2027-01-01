<script setup>
import { computed } from "vue";
import { Download } from "@lucide/vue";
import CopyButton from "../components/CopyButton.vue";
import FileName from "../components/FileName.js";
import { weigh } from "../lib/api.js";
import { bytes, day } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import TickBox from "./TickBox.vue";
import { chosen } from "./selection.js";

const props = defineProps({ file: Object, badge: String, brief: Boolean, tickable: { type: Boolean, default: true } });
const weight = computed(() => weigh(props.file));
// The server may be set up to use another algorithm than SHA-256.
const digest = computed(() => (props.file.algorithm || "").toUpperCase().replace(/^SHA(\d)/, "SHA-$1").replace(/_/g, "-"));
</script>

<template>
  <div class="file -mx-3 flex items-center gap-1 border-b border-line py-2 pr-1 pl-3 transition-colors hover:bg-sunk" :class="{ 'bg-sunk': tickable && chosen.has(file.url), 'max-md:flex-wrap': !brief }">
    <component :is="tickable ? 'label' : 'div'" class="flex min-h-11 min-w-0 flex-1 items-center gap-3" :class="{ 'max-md:basis-full': !brief }">
      <TickBox v-if="tickable" :files="[file]" :label="t('choose', file.name)" />
      <span class="min-w-0 flex-1 wrap-anywhere">
        <span v-if="brief" class="flex flex-wrap items-center gap-x-2 font-semibold">{{ file.python }}<span v-if="badge" class="tag">{{ badge }}</span></span>
        <span class="title block font-mono" :class="brief ? 'truncate text-xs text-dim' : 'text-sm leading-normal'" :title="file.name">{{ brief ? file.name : '' }}<FileName v-if="!brief" :name="file.name" /></span>
        <span v-if="!brief" class="about mt-1 flex flex-wrap items-center gap-x-3 text-sm text-dim">
          <span v-if="badge" class="tag">{{ badge }}</span>
          <span>{{ file.about }}</span><span :title="t('fileDate')">{{ day(weight.date) }}</span>
        </span>
      </span>
    </component>
    <span class="size font-wide text-sm font-semibold whitespace-nowrap tabular-nums" :class="brief ? 'mx-1' : ['mr-2 ml-3 max-md:mr-auto max-md:ml-0', { 'max-md:ml-8': tickable }]">{{ bytes(weight.size) }}</span>
    <CopyButton v-if="file.hash" class="btn-bare text-dim" :class="brief ? 'btn-round' : 'btn-small max-md:min-h-11'" :text="file.hash" :label="t('copyWhat', digest)" :short="brief ? '' : digest" />
    <a class="get-one btn btn-bare btn-round text-link" :href="file.href" :download="file.name" :title="t('download')" :aria-label="t('downloadWhat', file.name)" @click="say(t('downloading', file.name))"><Download :size="20" aria-hidden="true" /></a>
  </div>
</template>
