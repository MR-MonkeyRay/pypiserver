<script setup>
import { shallowRef, watch } from "vue";
import { projectNames } from "../lib/api.js";
import { ChevronDown, ExternalLink } from "@lucide/vue";
import { t } from "../lib/i18n.js";
import { normal, pageOf } from "../lib/site.js";

const props = defineProps({ info: Object });
const names = shallowRef();
watch(() => props.info, async ({ needs, extras }) => {
  if (needs.length || extras.length) names.value = await projectNames();
}, { immediate: true });
</script>

<template>
  <section v-if="info.needs.length || info.extras.length" class="needs">
    <h2 class="mb-3 text-xl font-bold">{{ t('needs') }} <span class="ml-1 font-wide text-base font-medium text-dim">{{ info.needs.length }}</span></h2>
    <template v-for="[extra, list] in [['', info.needs], ...info.extras]" :key="extra">
      <component :is="extra ? 'details' : 'div'" class="group border-line not-first:border-t">
        <summary v-if="extra" class="flex min-h-11 list-none items-center justify-between gap-3 text-dim hover:text-ink"><span class="wrap-anywhere">{{ t('optional', extra) }}</span><span class="flex items-center gap-1.5 font-wide tabular-nums">{{ list.length }}<ChevronDown :size="16" class="transition-[rotate] group-open:rotate-180" aria-hidden="true" /></span></summary>
        <ul>
          <li v-for="need in list" :key="need.label + need.range + need.marker" class="flex justify-between gap-3 border-line py-2 font-wide font-medium wrap-anywhere not-first:border-t">
            <a v-if="names?.has(normal(need.name))" class="link" :href="pageOf(normal(need.name))">{{ need.label }}</a>
            <span v-else :title="names ? t('notHere') : null">{{ need.label }}</span>
            <span class="min-w-0 text-right text-dim">{{ need.range }}<small v-if="need.marker && !extra" class="block font-sans text-[13px]">{{ need.marker }}</small></span>
          </li>
        </ul>
      </component>
    </template>
  </section>
  <section v-if="info.sites.length" class="sites">
    <h2 class="mb-2 text-xl font-bold">{{ t('links') }}</h2>
    <a v-for="site in info.sites" :key="site.href" :href="site.href" :title="site.href" rel="noopener noreferrer" class="-mx-2 flex min-h-14 items-center gap-3 px-2 transition-colors hover:bg-sunk">
      <span class="min-w-0 leading-snug"><span class="block truncate text-link">{{ site.name || t('homepage') }}</span><span class="block truncate text-[13px] text-dim">{{ site.host }}</span></span><ExternalLink :size="15" class="ml-auto flex-none text-dim" aria-hidden="true" />
    </a>
  </section>
</template>
