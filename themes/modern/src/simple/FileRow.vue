<script setup>
import { computed } from "vue";
import { Download } from "@lucide/vue";
import CopyButton from "../components/CopyButton.vue";
import FileName from "../components/FileName.js";
import { bytes, day } from "../lib/format.js";
import { say } from "../lib/say.js";
import TickBox from "./TickBox.vue";
import { chosen } from "./selection.js";
import { useWeight } from "./useWeight.js";

const props = defineProps({ file: Object, badge: String, brief: Boolean, tickable: { type: Boolean, default: true } });
const weight = useWeight(() => props.file);
// The server may be set up to use another algorithm than SHA-256.
const digest = computed(() => (props.file.algorithm || "").toUpperCase().replace(/^SHA(\d)/, "SHA-$1").replace(/_/g, "-"));
</script>

<template>
  <div class="file -mx-3 flex items-center gap-1 rounded-2xl px-3 py-2.5 transition-colors " :class="[tickable && chosen.has(file) ? 'bg-secondary' : 'hover:bg-soft', brief ? '' : 'max-md:flex-wrap max-md:py-3']">
    <component :is="tickable ? 'label' : 'div'" class="flex min-w-0 flex-1 items-center gap-3.5" :class="{ 'cursor-pointer': tickable, 'max-md:basis-full': !brief }">
      <TickBox v-if="tickable" :files="[file]" :label="`选择 ${file.name}`" />
      <span class="min-w-0">
        <span v-if="brief" class="flex items-center gap-2 font-medium">{{ file.python }}<span v-if="badge" class="badge badge-sm badge-primary rounded-full font-semibold">{{ badge }}</span></span>
        <span class="title block font-mono" :class="brief ? 'truncate text-xs text-dim' : 'text-sm leading-normal wrap-anywhere'"><FileName :name="file.name" /></span>
        <span v-if="!brief" class="about flex flex-wrap items-center gap-x-3.5 text-[13.5px] text-dim">
          <span v-if="badge" class="badge badge-sm badge-primary rounded-full font-semibold">{{ badge }}</span>
          <span>{{ file.about }}</span><span title="服务器上文件的修改时间">{{ day(weight.date) }}</span>
        </span>
      </span>
    </component>
    <span class="size text-right font-figure text-base font-medium tabular-nums" :class="brief ? 'mx-1' : ['mx-3 min-w-20 max-md:mx-0 max-md:mr-auto max-md:min-w-0 max-md:text-left', { 'max-md:ml-9': tickable }]">{{ bytes(weight.size) }}</span>
    <CopyButton v-if="file.hash && !brief" class="btn btn-ghost btn-sm rounded-full text-dim max-md:h-11 pointer-coarse:h-11" :text="file.hash" :label="`复制 ${digest}`" :short="digest" />
    <a class="get-one btn btn-ghost btn-circle text-primary max-md:size-11" :href="file.href" :download="file.name" title="下载" :aria-label="`下载 ${file.name}`" @click="say(`开始下载 ${file.name}`)"><Download :size="20" aria-hidden="true" /></a>
  </div>
</template>
