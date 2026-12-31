<script setup>
import { computed, nextTick, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import { useEventListener, useMediaQuery } from "@vueuse/core";
import { CalendarDays, ChevronDown, CodeXml, Download, Files, LogIn, Scale, UserRound } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import ProjectFinder from "../components/ProjectFinder.vue";
import SiteField from "../components/SiteField.vue";
import SiteFooter from "../components/SiteFooter.vue";
import { login, stable, typical } from "../lib/api.js";
import { arrange, readVersions } from "../lib/files.js";
import { bytes, day } from "../lib/format.js";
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
import { useWeight } from "./useWeight.js";

const props = defineProps({ links: Array });
document.title = `${project} - Python 包索引`;
visit(project);

/* ---------- Which version ---------- */
const versions = readVersions(props.links);
const order = [...versions.keys()], everything = [...versions.values()].flat();
const latest = order.find(stable) || order[0];
const hash = ref(location.hash);
useEventListener("hashchange", () => { hash.value = location.hash; });
const current = computed(() => {
  let wanted = "";
  try { wanted = decodeURIComponent(hash.value.slice(1)); } catch {}
  return versions.has(wanted) ? wanted : latest;
});
const files = computed(() => versions.get(current.value) || []);
const builds = computed(() => arrange(files.value));
const story = order.map((version) => {
  const all = versions.get(version), name = typical(all.map((file) => file.name));
  const file = all.find((item) => item.name === name);
  return { version, all, file, type: file.kind + (file.plat || "") };
});

/* ---------- What is in it ---------- */
const read = new Map();
const info = shallowRef(null), trouble = ref("");
const learn = async () => {
  const version = current.value;
  trouble.value = "";
  if (!read.has(version)) read.set(version, describe(files.value));
  try {
    const facts = await read.get(version);
    if (version === current.value) info.value = facts;
  } catch (error) {
    read.delete(version);
    if (version !== current.value) return;
    info.value = null;
    trouble.value = error.message === "locked" ? "locked" : error.message === "unreadable" ? "unreadable" : "failed";
  }
};
watch(current, learn, { immediate: true });
// The column is there while its content is on the way, so that nothing jumps.
const beside = computed(() => !trouble.value && (!info.value || info.value.needs.length + info.value.extras.length + info.value.sites.length > 0));
const signIn = async () => {
  if (await login(files.value[0].url).catch(() => false)) learn();
};

/* ---------- The one file most people want ---------- */
const single = computed(() => {
  const [first] = files.value;
  return files.value.length === 1 || first?.plat === "any" ? first : builds.value?.best || null;
});
const weight = useWeight(() => single.value || files.value[0]);

/* ---------- Tabs ---------- */
const narrow = useMediaQuery("(width < 48rem)");
const tab = ref("files");
const tabs = computed(() => [
  { key: "files", label: "文件", count: files.value.length },
  ...info.value?.body ? [{ key: "readme", label: "说明" }] : [],
  ...order.length > 1 ? [{ key: "versions", label: "版本", count: order.length }] : [],
]);
const shown = computed(() => (tabs.value.some(({ key }) => key === tab.value) ? tab.value : "files"));
// A tab that was opened keeps its state, one that never was costs nothing.
const opened = reactive(new Set(["files"]));
watch(shown, (key) => opened.add(key));
const bar = useTemplateRef("bar"), body = useTemplateRef("body");
const step = async (way) => {
  const at = tabs.value.findIndex(({ key }) => key === shown.value);
  tab.value = tabs.value[(at + way + tabs.value.length) % tabs.value.length].key;
  await nextTick();
  bar.value.querySelector("[aria-selected=true]").focus();
};
const browse = () => {
  tab.value = "files";
  body.value.scrollIntoView({ behavior: "smooth" });
};
const pick = (version, stay) => {
  location.hash = encodeURIComponent(version);
  say(`已切换到版本 ${version}`);
  if (stay) return;
  tab.value = "files";
  scrollTo({ top: 0, behavior: "smooth" });
};

const install = computed(() => ({
  pip: `pip install ${project}==${current.value} --index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""}`,
  uv: `uv pip install ${project}==${current.value} --default-index ${simple}`,
}));
const notes = computed(() => [
  { name: "需要的 Python 版本", icon: CodeXml, text: info.value?.python && `Python ${info.value.python}` },
  { name: "许可证", icon: Scale, text: info.value?.license },
  { name: "作者", icon: UserRound, text: info.value?.author },
  { name: "文件更新", icon: CalendarDays, text: day(weight.value.date) },
].filter((note) => note.text));
</script>

<template>
  <SiteField>
    <template #bar><ProjectFinder class="max-w-80" /></template>
    <div class="quote flex items-center justify-between gap-x-14 gap-y-5 pt-6 pb-17 max-lg:flex-col max-lg:items-start max-md:pt-3 max-md:pb-13">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 class="font-figure text-[46px] leading-tight font-medium wrap-anywhere max-md:text-[34px]" style="view-transition-name: project">{{ project }}</h1>
          <div class="pick relative flex h-11 items-center gap-2.5 rounded-full bg-[#bdeaf024] px-4 font-figure text-xl font-medium transition-colors" :class="{ 'pr-3 hover:bg-[#bdeaf03d]': order.length > 1 }">
            <span>{{ current }}</span><span v-if="current === latest" class="fresh font-sans text-[13px] text-accent">最新</span>
            <template v-if="order.length > 1">
              <ChevronDown :size="19" aria-hidden="true" />
              <select class="absolute inset-0 w-full cursor-pointer opacity-0" aria-label="选择版本" :value="current" @change="pick($event.target.value, true)">
                <option v-for="version in order" :key="version" :value="version" class="bg-base-100 text-base-content">{{ version }}</option>
              </select>
            </template>
          </div>
        </div>
        <p class="summary mt-3 min-h-7 max-w-[60ch] text-[17px] text-on-field">
          <template v-if="trouble === 'locked'"><button type="button" class="sign-in btn btn-sm rounded-full border-0 bg-[#bdeaf024] text-white hover:bg-[#bdeaf03d]" @click="signIn"><LogIn :size="16" aria-hidden="true" />登录后查看包信息</button></template>
          <template v-else-if="trouble === 'failed'">包信息没有加载成功 <button type="button" class="link text-white" @click="learn">重试</button></template>
          <template v-else>{{ trouble ? "没有可读取的包信息" : info?.summary }}</template>
        </p>
        <ul class="notes mt-3 flex min-h-6 flex-wrap gap-x-5 gap-y-1.5 text-sm">
          <li v-for="note in notes" :key="note.name" class="flex max-w-[34ch] items-center gap-1.5" :title="`${note.name}：${note.text}`"><component :is="note.icon" :size="16" class="flex-none text-accent" aria-hidden="true" /><span class="sr-only">{{ note.name }}：</span><span class="truncate">{{ note.text }}</span></li>
        </ul>
      </div>
      <div class="flex items-center gap-2.5 max-lg:flex-wrap lg:flex-none lg:flex-col lg:items-stretch">
        <a v-if="single" class="get btn btn-accent btn-lg rounded-full border-0 px-6 text-base" :href="single.href" :download="single.name" :title="single.name" @click="say(`开始下载 ${single.name}`)"><Download :size="20" aria-hidden="true" />{{ single === builds?.best ? "下载推荐文件" : "下载" }}<span class="font-figure font-semibold tabular-nums">{{ bytes(weight.size) }}</span></a>
        <button v-if="!single || builds" type="button" class="browse btn rounded-full border-0 bg-[#bdeaf024] font-medium text-white shadow-none hover:bg-[#bdeaf03d]" :class="single ? 'max-lg:hidden' : 'btn-lg'" @click="browse"><Files :size="18" aria-hidden="true" />全部 {{ files.length }} 个文件</button>
      </div>
    </div>
  </SiteField>

  <main class="wrap">
    <CommandDock name="tool" :choices="install" />
    <div ref="body" class="mt-6.5 grid scroll-mt-4 grid-cols-1 items-start gap-5.5 max-md:mt-4.5 max-md:gap-3.5" :class="{ 'lg:grid-cols-[minmax(0,1fr)_320px]': beside }">
      <section class="sheet min-w-0 px-6 pt-3 pb-5 max-md:px-4 max-md:pb-4">
        <div ref="bar" class="sections tabs tabs-border mb-3 -ml-4 flex-nowrap max-md:-ml-3" role="tablist" aria-label="包的内容" @keydown.right.prevent="step(1)" @keydown.left.prevent="step(-1)">
          <button v-for="{ key, label, count } in tabs" :id="`tab-${key}`" :key="key" type="button" role="tab" class="tab h-12 gap-2 px-4 text-base max-md:px-3" :class="{ 'tab-active font-semibold': key === shown }" :aria-selected="key === shown" :aria-controls="`panel-${key}`" :tabindex="key === shown ? 0 : -1" @click="tab = key">{{ label }}<span v-if="count" class="font-figure font-medium text-dim tabular-nums">{{ count }}</span></button>
        </div>

        <div v-show="shown === 'files'" id="panel-files" role="tabpanel" aria-labelledby="tab-files">
          <label v-if="files.length > 1" class="all mb-1 inline-flex min-h-10 cursor-pointer items-center gap-3.5 text-sm text-dim"><TickBox :files="files" :label="`选择 ${current} 的全部 ${files.length} 个文件`" />全选</label>
          <template v-if="builds"><component :is="narrow ? BuildList : BuildGrid" :key="current" :builds="builds" /></template>
          <FileRow v-for="file in files" v-else :key="file.name" :file="file" :tickable="everything.length > 1" />
        </div>
        <div v-if="opened.has('readme') && info?.body" v-show="shown === 'readme'" id="panel-readme" role="tabpanel" aria-labelledby="tab-readme" class="pt-2"><ReadmeText :body="info.body" :type="info.type" /></div>
        <div v-if="opened.has('versions')" v-show="shown === 'versions'" id="panel-versions" role="tabpanel" aria-labelledby="tab-versions"><VersionTable :story="story" :current="current" :latest="latest" @pick="pick" /></div>
      </section>
      <aside v-if="beside" class="grid min-w-0 grid-cols-1 gap-5.5 max-md:gap-3.5">
        <SideFacts v-if="info" :info="info" />
        <div v-else class="skeleton h-56 rounded-box bg-base-100"></div>
      </aside>
    </div>
  </main>

  <SiteFooter><span>pypiserver</span><span>{{ order.length }} 个版本，{{ everything.length }} 个文件</span></SiteFooter>
  <DownloadTray />
</template>

<style>
.sections .tab { --tab-p: 0.75rem; color: var(--color-dim); }
.sections .tab-active { color: var(--color-base-content); }
.sections .tab-active::before { border-color: var(--color-primary) !important; }
.get { box-shadow: 0 10px 26px -10px rgb(143 240 217 / 0.6); }
.get:hover { translate: 0 -2px; box-shadow: 0 16px 32px -10px rgb(143 240 217 / 0.7); }
</style>
