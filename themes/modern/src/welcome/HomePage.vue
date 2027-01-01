<script setup>
import { computed, ref, shallowRef, useTemplateRef } from "vue";
import { ArrowDownRight, LogIn, RotateCw } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import FitText from "../components/FitText.vue";
import ProjectFinder from "../components/ProjectFinder.vue";
import ProjectTable from "../components/ProjectTable.vue";
import SiteFooter from "../components/SiteFooter.vue";
import SiteNav from "../components/SiteNav.vue";
import { loadIndex, projects } from "../lib/api.js";
import { language, t } from "../lib/i18n.js";
import { home, host, search, simple, untrusted } from "../lib/site.js";
import WheelYard from "./WheelYard.vue";

const { version, files } = document.body.dataset;
const setup = {
  pip: `pip config set global.index-url ${simple}${untrusted ? `\npip config set global.trusted-host ${host}` : ""}`,
  uv: `[[tool.uv.index]]\nurl = "${simple}"\ndefault = true`,
  upload: `twine upload --repository-url ${home} dist/*`,
};

const index = shallowRef(), words = ref(""), finder = useTemplateRef("finder");
const load = async (again) => {
  index.value = null;
  index.value = await loadIndex(again);
};
load();
const newest = computed(() => {
  const all = projects.value;
  return (index.value?.names || []).toSorted((one, two) => {
    const a = all.get(one).time, b = all.get(two).time;
    return a < b ? 1 : a > b ? -1 : 0;
  });
});
const found = computed(() => (words.value ? search(newest.value, words.value) : newest.value));
const empty = computed(() => index.value?.names?.length === 0);
const lines = computed(() => t("headline").split("/"));
</script>

<template>
  <header class="stage home">
    <WheelYard v-if="newest.length" :names="found" :bar="finder?.$el" />
    <SiteNav />
    <h1 class="wrap relative pointer-events-none" :aria-label="lines.join(' ')">
      <span v-if="language !== 'en'" class="giant" aria-hidden="true"><span v-for="letter in lines[0]" :key="letter">{{ letter }}</span></span>
      <FitText v-for="line in lines" v-else :key="line" :text="line" :tall="160" aria-hidden="true" />
    </h1>
    <div class="wrap pointer-events-none relative mt-7 max-md:mt-5">
      <ProjectFinder ref="finder" class="pointer-events-auto max-w-180" big @search="words = $event" />
      <p v-if="newest.length" class="legend mt-4 max-w-180 text-on-stage">{{ words ? t("matching", found.length) : t("legend") }}</p>
    </div>
    <section v-if="index?.locked || index?.failed || empty" class="notice wrap relative mt-14 max-md:mt-9">
      <template v-if="index.locked">
        <h2 class="text-3xl font-bold">{{ t("signInToSee") }}</h2>
        <a class="btn btn-sun mt-5 px-7" :href="simple"><LogIn :size="19" aria-hidden="true" />{{ t("signIn") }}</a>
      </template>
      <template v-else-if="index.failed">
        <h2 class="text-3xl font-bold">{{ t("indexFailed") }}</h2>
        <button type="button" class="btn btn-sun mt-5 px-7" @click="load(true)"><RotateCw :size="19" aria-hidden="true" />{{ t("retry") }}</button>
      </template>
      <template v-else>
        <h2 class="text-3xl font-bold">{{ t("empty") }}</h2>
        <p class="mt-2 text-lg text-on-stage">{{ t("emptyHelp") }}</p>
      </template>
    </section>
  </header>
  <CommandDock :key="empty" name="setup" :choices="setup" :first="empty ? 'upload' : ''" />

  <main v-if="newest.length" class="recent wrap pt-14 max-md:pt-9">
    <header class="mb-4 flex items-end justify-between gap-5">
      <h2 class="text-3xl font-bold max-md:text-2xl">{{ t("recent") }}</h2>
      <a class="btn btn-soft" :href="simple">{{ t("all") }}<ArrowDownRight :size="18" class="-rotate-45" aria-hidden="true" /></a>
    </header>
    <ProjectTable :names="newest.slice(0, 8)" :label="t('recent')" />
  </main>

  <SiteFooter>
    <span>pypiserver {{ version }}</span>
    <span><template v-if="index?.names">{{ t("projects", index.names.length) }}, </template>{{ t("files", Number(files)) }}</span>
  </SiteFooter>
</template>

<style>
/* The wheels lie on the floor, which is the lower edge of the first screen. */
.home { display: flex; flex-direction: column; min-height: calc(100svh - 4.5rem); padding-bottom: clamp(9rem, 22svh, 14rem); }
.home:has(.notice) { padding-bottom: 3rem; }
.giant { display: flex; justify-content: space-between; margin-inline: -0.03em; font: 400 min(20.7vw, 34svh) / 0.95 var(--font-giant); }
.legend { width: fit-content; background: var(--stage); padding: 0.25rem 0.5rem; }
@media (width < 48rem) { .home { min-height: calc(100svh - 8.5rem); } }
</style>
