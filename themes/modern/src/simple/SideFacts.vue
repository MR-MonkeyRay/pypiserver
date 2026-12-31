<script setup>
import { reactive, watch } from "vue";
import { ChevronDown, ExternalLink } from "@lucide/vue";
import { exists } from "../lib/api.js";
import { normal, pageOf } from "../lib/site.js";

const props = defineProps({ info: Object });
// Which of the needed projects this server has.
const here = reactive(new Map());
const check = (needs) => needs.forEach(async ({ name }) => {
  const target = normal(name);
  if (here.has(target)) return;
  here.set(target, false);
  here.set(target, await exists(pageOf(target)));
});
watch(() => props.info, (info) => check(info.needs), { immediate: true });
</script>

<template>
  <section v-if="info.needs.length || info.extras.length" class="needs sheet px-6 py-5 max-md:px-4">
    <h2 class="mb-2 text-[17px] font-semibold">依赖 <span class="ml-1 font-figure text-base font-medium text-dim">{{ info.needs.length }}</span></h2>
    <ul>
      <li v-for="need in info.needs" :key="need.name + need.range + need.marker" class="flex justify-between gap-5 border-base-300 py-1.5 font-figure text-base font-medium not-first:border-t">
        <a v-if="here.get(normal(need.name))" class="link link-primary link-hover wrap-anywhere" :href="pageOf(normal(need.name))">{{ need.name }}</a>
        <span v-else class="wrap-anywhere" title="这个仓库里没有">{{ need.name }}</span>
        <span class="min-w-0 text-right text-dim">{{ need.range }}<small v-if="need.marker" class="block font-sans text-[13px] wrap-anywhere">{{ need.marker }}</small></span>
      </li>
    </ul>
    <details v-for="[extra, list] in info.extras" :key="extra" class="group border-base-300 not-first:border-t" @toggle="$event.target.open && check(list)">
      <summary class="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-dim hover:text-base-content"><span class="wrap-anywhere">可选 {{ extra }}</span><span class="flex items-center gap-1.5 font-figure tabular-nums">{{ list.length }}<ChevronDown :size="16" class="transition-[rotate] group-open:rotate-180" aria-hidden="true" /></span></summary>
      <ul class="pb-2">
        <li v-for="need in list" :key="need.name + need.range" class="flex justify-between gap-5 py-0.5 font-figure text-[15px] font-medium">
          <a v-if="here.get(normal(need.name))" class="link link-primary link-hover wrap-anywhere" :href="pageOf(normal(need.name))">{{ need.name }}</a><span v-else class="wrap-anywhere">{{ need.name }}</span>
          <span class="min-w-0 text-right text-dim">{{ need.range }}</span>
        </li>
      </ul>
    </details>
  </section>
  <section v-if="info.sites.length" class="sites sheet px-6 py-5 max-md:px-4">
    <h2 class="mb-1.5 text-[17px] font-semibold">链接</h2>
    <a v-for="site in info.sites" :key="site.href" :href="site.href" :title="site.href" rel="noreferrer" class="-mx-3 flex min-h-12 items-center gap-3 rounded-field px-3 transition-colors hover:bg-soft">
      <span class="min-w-0 leading-snug"><span class="block truncate text-primary">{{ site.name }}</span><span class="block truncate text-[13px] text-dim">{{ site.host }}</span></span><ExternalLink :size="15" class="ml-auto flex-none text-dim" aria-hidden="true" />
    </a>
  </section>
</template>
