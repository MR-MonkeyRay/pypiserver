<script setup>
import { CodeXml, Cpu, Monitor } from "@lucide/vue";
import { t } from "../lib/i18n.js";

const target = defineModel({ required: true });
defineProps({ best: Object });
const versions = Array.from({ length: 10 }, (_, index) => `3.${15 - index}`);
</script>

<template>
  <fieldset class="mb-2 min-w-0 pt-2" :aria-label="t('wheelTarget')">
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <label class="col-span-2 grid min-w-0 gap-1 sm:col-span-1">
        <span class="flex items-center gap-1.5 text-sm text-dim"><Monitor :size="16" aria-hidden="true" />{{ t('platform') }}</span>
        <select v-model="target.platform" name="platform" class="menu min-w-0">
          <option value="">{{ t('unspecified') }}</option>
          <option value="windows">Windows</option>
          <option value="macos">macOS</option>
          <option value="linux">Linux (glibc)</option>
          <option value="musllinux">Linux (musl)</option>
        </select>
      </label>
      <label class="grid min-w-0 gap-1">
        <span class="flex items-center gap-1.5 text-sm text-dim"><Cpu :size="16" aria-hidden="true" />{{ t('architecture') }}</span>
        <select v-model="target.arch" name="arch" class="menu min-w-0">
          <option value="">{{ t('unspecified') }}</option>
          <option value="x86_64">{{ target.platform === 'macos' ? 'Intel' : 'x86-64' }}</option>
          <option value="arm64">{{ target.platform === 'macos' ? t('apple') : 'ARM64' }}</option>
          <option value="x86">{{ t('detail', 'x86', t('bits32')) }}</option>
        </select>
      </label>
      <label class="grid min-w-0 gap-1">
        <span class="flex items-center gap-1.5 text-sm text-dim"><CodeXml :size="16" aria-hidden="true" />CPython</span>
        <select v-model="target.python" name="python" class="menu min-w-0">
          <option value="">{{ t('unspecified') }}</option>
          <option v-for="version in versions" :key="version">{{ version }}</option>
        </select>
      </label>
    </div>
    <p role="status" class="mt-2 text-sm text-dim wrap-anywhere">{{ best ? t('matchTags', best.about) : target.platform && target.arch && target.python ? t('noWheel') : t('chooseTarget') }}</p>
  </fieldset>
</template>
