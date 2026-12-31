<script setup>
import { h, onMounted, render as mount, useTemplateRef, watch } from "vue";
import CopyButton from "../components/CopyButton.vue";
import { render } from "../lib/readme.js";

const props = defineProps({ body: String, type: String });
const box = useTemplateRef("box");
const show = () => {
  box.value.replaceChildren(render(props.body, props.type));
  for (const code of box.value.querySelectorAll("pre")) {
    const frame = document.createElement("div"), place = document.createElement("div");
    frame.className = "code-frame";
    code.tabIndex = 0;
    code.replaceWith(frame);
    frame.append(code, place);
    mount(h(CopyButton, { class: "btn btn-square btn-sm bg-base-100", text: code.textContent.trimEnd(), label: "复制代码" }), place);
  }
  for (const table of box.value.querySelectorAll("table")) {
    const frame = document.createElement("div");
    frame.className = "overflow-x-auto";
    table.replaceWith(frame);
    frame.append(table);
  }
};
onMounted(show);
watch(() => [props.body, props.type], show);
</script>

<template>
  <div ref="box" class="readme prose max-w-[74ch] wrap-anywhere"></div>
</template>

<style>
.readme { --tw-prose-body: var(--color-base-content); --tw-prose-headings: var(--color-base-content); --tw-prose-links: var(--color-primary); --tw-prose-bold: var(--color-base-content); --tw-prose-code: var(--color-base-content); --tw-prose-pre-code: var(--color-base-content); --tw-prose-pre-bg: var(--color-soft); --tw-prose-quotes: var(--color-base-content); --tw-prose-quote-borders: var(--color-primary); --tw-prose-counters: var(--color-dim); --tw-prose-bullets: var(--color-outline); --tw-prose-hr: var(--color-base-300); --tw-prose-th-borders: var(--color-base-300); --tw-prose-td-borders: var(--color-base-300); font-size: 0.9375rem; }
.readme > :first-child { margin-top: 0; }
.readme > hr:last-child { display: none; }
.readme :not(pre) > code { padding: 0.1em 0.35em; border-radius: 0.35rem; background: var(--color-soft); font-weight: 500; }
.readme :not(pre) > code::before, .readme :not(pre) > code::after { content: none; }
.readme a:not([href]) { color: inherit; text-decoration: none; }
.readme pre { border-radius: 0.9rem; }
.code-frame { position: relative; }
.code-frame > div { position: absolute; top: 0.5rem; right: 0.5rem; opacity: 0; transition: opacity 140ms; }
.code-frame:is(:hover, :focus-within) > div { opacity: 1; }
@media (hover: none) { .code-frame > div { opacity: 1; } }
</style>
