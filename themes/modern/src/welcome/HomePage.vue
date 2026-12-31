<script setup>
import { computed, ref, shallowRef } from "vue";
import { LogIn, RotateCw } from "@lucide/vue";
import CommandDock from "../components/CommandDock.vue";
import ProjectFinder from "../components/ProjectFinder.vue";
import SiteField from "../components/SiteField.vue";
import SiteFooter from "../components/SiteFooter.vue";
import { learn, loadIndex, projects } from "../lib/api.js";
import { home, host, recent, simple, untrusted } from "../lib/site.js";
import ProjectCard from "./ProjectCard.vue";

const { version, files } = document.body.dataset;
const setup = {
  pip: `pip config set global.index-url ${simple}${untrusted ? `\npip config set global.trusted-host ${host}` : ""}`,
  uv: `[[tool.uv.index]]\nurl = "${simple}"\ndefault = true`,
  上传: `twine upload --repository-url ${home} dist/*`,
};

const shelf = 8;
// Finding the newest of many projects would mean asking about each of them.
const many = 150;
const index = shallowRef(), title = ref(""), cards = shallowRef([]), waiting = ref(0);
const load = async (again) => {
  index.value = null;
  index.value = await loadIndex(again);
  const { names } = index.value;
  if (!names?.length) return;
  const all = names.length <= many;
  const seen = recent.value.filter((name) => names.includes(name));
  const some = all ? names : seen.length ? seen : names.slice(0, shelf);
  title.value = all ? "最近更新" : seen.length ? "最近看过" : "项目";
  waiting.value = Math.min(shelf, some.length);
  await Promise.allSettled(some.map((name) => learn(name)));
  const dated = some.filter((name) => projects.get(name)?.day);
  const newest = (one, two) => (projects.get(one).day < projects.get(two).day ? 1 : -1);
  cards.value = (all && dated.length ? dated.sort(newest) : some).slice(0, shelf);
  waiting.value = 0;
};
load();
const empty = computed(() => index.value?.names?.length === 0);
</script>

<template>
  <SiteField>
    <h1 class="sr-only">查找 Python 包</h1>
    <div class="mx-auto max-w-[760px] pt-11 pb-24 max-md:pt-4 max-md:pb-16"><ProjectFinder big /></div>
  </SiteField>

  <main class="wrap">
    <CommandDock :key="empty" name="setup" :choices="setup" :first="empty ? '上传' : ''" />

    <section v-if="index?.locked || index?.failed || empty" class="notice mx-auto mt-16 max-w-md text-center max-md:mt-10">
      <template v-if="index.locked">
        <h2 class="text-xl font-semibold">登录后查看项目</h2>
        <a class="btn btn-primary btn-lg mt-5 rounded-full px-7" :href="simple"><LogIn :size="19" aria-hidden="true" />登录</a>
      </template>
      <template v-else-if="index.failed">
        <h2 class="text-xl font-semibold">项目列表没有加载成功</h2>
        <button type="button" class="btn btn-primary btn-lg mt-5 rounded-full px-7" @click="load(true)"><RotateCw :size="19" aria-hidden="true" />重试</button>
      </template>
      <template v-else>
        <h2 class="text-xl font-semibold">仓库里还没有包</h2>
        <p class="mt-2 text-dim">用上面的命令上传第一个，然后刷新页面。</p>
      </template>
    </section>

    <section v-else-if="cards.length || waiting" class="recent mt-11 max-md:mt-8">
      <header class="mx-1 mb-3.5 flex items-center justify-between">
        <h2 class="text-[17px] font-semibold">{{ title }}</h2>
        <a class="link link-primary link-hover" :href="simple">全部</a>
      </header>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4.5 max-md:gap-3">
        <template v-if="waiting"><div v-for="at in waiting" :key="at" class="skeleton h-[136px] rounded-box bg-base-100"></div></template>
        <ProjectCard v-for="(name, at) in cards" v-else :key="name" :name="name" :style="{ '--at': at }" />
      </div>
    </section>
  </main>

  <SiteFooter>
    <span>pypiserver {{ version }}</span>
    <span>{{ index?.names ? `${index.names.length} 个项目，` : "" }}{{ files }} 个文件</span>
  </SiteFooter>
</template>
