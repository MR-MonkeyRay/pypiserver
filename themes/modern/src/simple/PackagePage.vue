<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import { useEventListener, useMediaQuery, useStorage } from "@vueuse/core";
import { CalendarDays, CodeXml, Download, Files, LogIn, Scale, UserRound } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import FitText from "../components/FitText.vue";
import ProjectFinder from "../components/ProjectFinder.vue";
import SiteFooter from "../components/SiteFooter.vue";
import SiteNav from "../components/SiteNav.vue";
import { loadWeights, login, weigh } from "../lib/api.js";
import { arrange, readVersions, recommend, stable, typical, versionLabel } from "../lib/files.js";
import { bytes, day } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { describe } from "../lib/metadata.js";
import { say } from "../lib/say.js";
import { host, project, simple, untrusted, visit } from "../lib/site.js";
import BuildGrid from "./BuildGrid.vue";
import BuildList from "./BuildList.vue";
import DownloadTray from "./DownloadTray.vue";
import FileRow from "./FileRow.vue";
import ReadmeText from "./ReadmeText.vue";
import SideFacts from "./SideFacts.vue";
import TickBox from "./TickBox.vue";
import VersionTable from "./VersionTable.vue";
import VersionWheel from "./VersionWheel.vue";
import WheelTarget from "./WheelTarget.vue";

const props = defineProps({ links: Array });
visit(project);
loadWeights().catch(() => {});

/* ---------- Which version ---------- */
const versions = computed(() => readVersions(props.links));
const order = computed(() => [...versions.value.keys()]);
const latest = computed(() => order.value.find(stable) || order.value[0]);
const hash = ref(location.hash);
useEventListener("hashchange", () => { hash.value = location.hash; });
const current = computed(() => {
  let wanted = "";
  try { wanted = decodeURIComponent(hash.value.slice(1)); } catch {}
  return versions.value.has(wanted) ? wanted : latest.value;
});
const files = computed(() => versions.value.get(current.value) || []);
const target = useStorage("wheelTarget", { platform: "", arch: "", python: "" });
const wheels = computed(() => files.value.some((file) => file.kind === "wheel"));
// The spokes and the history table measure the same representative file.
const story = computed(() => order.value.map((version, index) => {
  const all = versions.value.get(version);
  const name = all.length > 1 && typical(all.map((file) => file.name));
  const file = name ? all.find((item) => item.name === name) : all[0];
  return { index, version, all, file, type: file.kind + (file.plat || ""), ...weigh(file) };
}));
const measure = computed(() => {
  const kind = story.value[0]?.file.kind;
  const same = story.value.every((item) => item.file.kind === kind);
  return t((same && { wheel: "wheelSize", source: "sourceSize" }[kind]) || "size");
});

/* ---------- What is in it ---------- */
const read = new Map();
const info = shallowRef(null), trouble = ref("");
let pending;
onBeforeUnmount(() => pending?.abort());
const learn = async () => {
  const version = current.value;
  pending?.abort();
  trouble.value = "";
  info.value = read.get(version) || null;
  if (info.value) {
    read.delete(version);
    read.set(version, info.value);
    return;
  }
  pending = new AbortController();
  const { signal } = pending;
  try {
    const facts = await describe(files.value, signal);
    if (signal.aborted) return;
    info.value = facts;
    // Keep only completed versions, most recently viewed last.
    if (read.size === 8) read.delete(read.keys().next().value);
    read.set(version, facts);
  } catch (error) {
    if (signal.aborted) return;
    trouble.value = error.message === "locked" ? "locked" : error.message === "unreadable" ? "unreadable" : "failed";
  }
};
watch(current, learn, { immediate: true });
const beside = computed(() => !trouble.value && (!info.value || info.value.needs.length + info.value.extras.length + info.value.sites.length > 0));
const signIn = async () => {
  const { signal } = pending;
  if (await login(files.value[0].url, signal).catch(() => false) && !signal.aborted) {
    if (weight.value.size == null) loadWeights().catch(() => {});
    learn();
  }
};

/* ---------- The one file most people want ---------- */
const recommended = computed(() => recommend(files.value, target.value, info.value?.python));
const builds = computed(() => arrange(files.value, recommended.value));
const single = computed(() => recommended.value || (files.value.length === 1 ? files.value[0] : null));
const weight = computed(() => (files.value.length ? weigh(single.value || files.value[0]) : {}));
const notes = computed(() => [
  { name: t("needsPython"), icon: CodeXml, text: info.value?.python && `Python ${info.value.python}` },
  { name: t("license"), icon: Scale, text: info.value?.license },
  { name: t("author"), icon: UserRound, text: info.value?.author },
  { name: t("updated"), icon: CalendarDays, text: day(weight.value.date) },
].filter((note) => note.text));
// A wheel's build number belongs in the URL, not in an install requirement.
const install = computed(() => {
  const release = files.value[0]?.release;
  const spec = release && /^[\da-z.!_+-]+$/i.test(release) ? `${project}==${release}` : project;
  return {
    pip: `pip install ${spec} --index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""}`,
    uv: `uv pip install ${spec} --default-index ${simple}`,
  };
});

/* ---------- Tabs ---------- */
const narrow = useMediaQuery("(width < 48rem)"), reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
const tab = ref("files");
const tabs = computed(() => [
  { key: "files", label: t("tabFiles"), count: files.value.length },
  ...info.value?.body ? [{ key: "readme", label: t("tabReadme") }] : [],
  ...order.value.length > 1 ? [{ key: "versions", label: t("tabVersions"), count: order.value.length }] : [],
]);
const shown = computed(() => (tabs.value.some(({ key }) => key === tab.value) ? tab.value : "files"));
// A tab that was opened keeps its state, one that never was costs nothing.
const opened = reactive(new Set(["files"]));
watch(shown, (key) => opened.add(key));
const bar = useTemplateRef("bar"), picker = useTemplateRef("picker");
const focusTab = () => bar.value.querySelector("[aria-selected=true]").focus({ preventScroll: true });
const step = (way) => {
  const at = tabs.value.findIndex(({ key }) => key === shown.value);
  tab.value = tabs.value[(at + way + tabs.value.length) % tabs.value.length].key;
  nextTick(focusTab);
};
const browse = () => {
  tab.value = "files";
  nextTick(focusTab);
  bar.value.scrollIntoView({ behavior: reduced.value ? "instant" : "smooth" });
};
const pick = (version, stay) => {
  location.hash = encodeURIComponent(version);
  hash.value = location.hash;
  say(t("switched", versionLabel(version)));
  if (stay) return;
  tab.value = "files";
  picker.value.focus({ preventScroll: true });
  scrollTo({ top: 0, behavior: reduced.value ? "instant" : "smooth" });
};
</script>

<template>
  <header class="stage">
    <SiteNav><ProjectFinder v-if="!narrow" class="max-w-80" /></SiteNav>
    <div v-if="narrow" class="wrap relative z-20 mb-4"><ProjectFinder /></div>
    <div class="quote relative overflow-clip">
      <h1 class="wrap relative z-1"><FitText :text="project" :tall="narrow ? 104 : 224" :least="34" /></h1>
      <div class="wrap">
        <div class="details flex min-w-0 flex-col items-start justify-center py-8 max-md:py-5">
          <div class="flex max-w-full items-center gap-3">
            <select v-if="order.length > 1" ref="picker" class="pick menu min-w-0 bg-white font-wide text-xl text-navy" :aria-label="t('chooseVersion')" :value="current" @change="pick($event.target.value, true)">
              <option v-for="version in order" :key="version" :value="version">{{ versionLabel(version) }}</option>
            </select>
            <span v-else class="font-wide text-2xl font-semibold wrap-anywhere">{{ versionLabel(current) }}</span>
            <span v-if="current === latest" class="fresh font-semibold text-sun">{{ t('latest') }}</span>
          </div>
          <p class="summary mt-4 min-h-7 max-w-[60ch] text-lg leading-snug wrap-anywhere">
            <button v-if="trouble === 'locked'" type="button" class="sign-in btn btn-stage border border-on-stage text-base" @click="signIn"><LogIn :size="18" aria-hidden="true" />{{ t("signInForInfo") }}</button>
            <template v-else-if="trouble === 'failed'">{{ t("infoFailed") }} <button type="button" class="btn btn-stage underline" @click="learn">{{ t("retry") }}</button></template>
            <template v-else>{{ trouble ? t("noInfo") : info?.summary }}</template>
          </p>
          <ul class="notes mt-3 flex min-h-6 max-w-full flex-wrap gap-x-5 gap-y-1.5 text-sm text-on-stage">
            <li v-for="note in notes" :key="note.name" class="flex max-w-full items-center gap-1.5" :title="t('about', note.name, note.text)"><component :is="note.icon" :size="16" class="flex-none" aria-hidden="true" /><span class="sr-only">{{ note.name }}: </span><span class="max-w-[34ch] truncate">{{ note.text }}</span></li>
          </ul>
          <div class="mt-6 flex max-w-full flex-wrap items-center gap-3">
            <a v-if="single" class="get btn btn-sun min-h-14 max-w-full flex-wrap gap-y-0 px-6 py-2 text-lg max-md:min-h-12 max-md:px-4 max-md:text-base" :href="single.href" :download="single.name" :title="single.name" @click="say(t('downloading', single.name))"><Download :size="20" aria-hidden="true" />{{ t(recommended ? 'downloadBest' : 'download') }}<span v-if="weight.size != null" class="font-wide text-base">{{ bytes(weight.size) }}</span></a>
            <button v-if="files.length > 1" type="button" class="browse btn text-base" :class="single ? 'btn-stage border border-on-stage' : 'btn-sun min-h-14 px-6'" @click="browse"><Files :size="18" aria-hidden="true" />{{ t("allFiles", files.length) }}</button>
          </div>
        </div>
      </div>
      <VersionWheel v-if="story.length" :story="story" :current="current" :measure="measure" @pick="pick($event, true)" />
    </div>
  </header>
  <CommandDock name="tool" :choices="install" />

  <main class="wrap grid grid-cols-1 items-start gap-10 pt-8 max-md:pt-4" :class="{ 'lg:grid-cols-[minmax(0,1fr)_18rem] xl:gap-16': beside }">
    <section class="min-w-0">
      <div ref="bar" class="sections mb-3 flex scroll-mt-4 flex-wrap gap-x-7 border-b border-line max-md:gap-x-4" role="tablist" :aria-label="t('contents')" @keydown.right.prevent="step(1)" @keydown.left.prevent="step(-1)">
        <button v-for="{ key, label, count } in tabs" :id="`tab-${key}`" :key="key" type="button" role="tab" class="flex min-h-13 items-center gap-2 border-b-3 border-transparent text-lg font-semibold text-dim hover:text-ink aria-selected:border-link aria-selected:text-ink max-md:gap-1 max-md:text-base" :aria-selected="key === shown" :aria-controls="`panel-${key}`" :tabindex="key === shown ? 0 : -1" @click="tab = key">{{ label }}<span v-if="count" class="font-wide text-sm font-medium text-dim max-[26rem]:sr-only">{{ count }}</span></button>
      </div>
      <div v-show="shown === 'files'" id="panel-files" role="tabpanel" aria-labelledby="tab-files">
        <WheelTarget v-if="wheels" v-model="target" :best="recommended" />
        <label v-if="files.length > 1" class="all mb-1 inline-flex min-h-11 items-center gap-3 text-sm text-dim"><TickBox :files="files" :label="t('chooseFiles', files.length, versionLabel(current))" />{{ t("chooseAll") }}</label>
        <component :is="narrow ? BuildList : BuildGrid" v-if="builds" :key="current" :builds="builds" />
        <template v-else><FileRow v-for="file in files" :key="file.url" :file="file" :badge="file === recommended ? t('best') : ''" :tickable="links.length > 1" /></template>
      </div>
      <div v-if="info?.body" v-show="shown === 'readme'" id="panel-readme" role="tabpanel" aria-labelledby="tab-readme" class="pt-2" tabindex="0"><ReadmeText v-if="opened.has('readme')" :body="info.body" :type="info.type" /></div>
      <div v-if="order.length > 1" v-show="shown === 'versions'" id="panel-versions" role="tabpanel" aria-labelledby="tab-versions"><VersionTable v-if="opened.has('versions')" :story="story" :current="current" :latest="latest" :measure="measure" @pick="pick" /></div>
    </section>
    <aside v-if="beside" class="grid min-w-0 grid-cols-1 gap-8">
      <SideFacts v-if="info" :info="info" />
      <div v-else class="waiting h-40"></div>
    </aside>
  </main>

  <SiteFooter><span>pypiserver</span><span>{{ t("about", t("versions", order.length), t("files", links.length)) }}</span></SiteFooter>
  <DownloadTray />
</template>

<style>
.quote { --diameter: min(54vw, 52rem); }
.quote h1 span span { -webkit-text-stroke: 0.055em var(--stage); paint-order: stroke fill; }
.quote h1 { pointer-events: none; }
.quote h1 span span { pointer-events: auto; user-select: all; }
.pick { color-scheme: light; }
@media (width >= 48rem) {
  .quote .details { width: calc(100% - var(--diameter) * 0.92); min-height: max(20rem, var(--diameter) * 0.54); }
  .quote .version-wheel { position: absolute; width: var(--diameter); right: calc(var(--diameter) * -0.11); bottom: clamp(6rem, 8vw, 8rem); translate: 0 50%; }
}
@media (width < 48rem) {
  .quote .version-wheel { width: min(94vw, 26rem); margin: 0 auto max(-28vw, -7.75rem); }
}
</style>
