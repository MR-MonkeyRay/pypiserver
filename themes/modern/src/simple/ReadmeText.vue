<script setup>
import { h, onBeforeUnmount, onMounted, render as mount, useTemplateRef, watch } from "vue";
import CopyButton from "../components/CopyButton.vue";
import { language, t } from "../lib/i18n.js";
import { render } from "../lib/readme.js";

const props = defineProps({ body: String, type: String });
const box = useTemplateRef("box");
let places = [];
const clear = () => {
  places.forEach((place) => mount(null, place));
  places = [];
};
const show = () => {
  clear();
  box.value.replaceChildren(render(props.body, props.type));
  for (const code of box.value.querySelectorAll("pre")) {
    const frame = document.createElement("div"), place = document.createElement("div");
    frame.className = "code-frame";
    code.tabIndex = 0;
    code.replaceWith(frame);
    frame.append(code, place);
    mount(h(CopyButton, { class: "btn-round btn-small bg-ground", text: code.textContent.trimEnd(), label: t("copyCode") }), place);
    places.push(place);
  }
  for (const table of box.value.querySelectorAll("table")) {
    const frame = document.createElement("div");
    frame.className = "overflow-x-auto";
    table.replaceWith(frame);
    frame.append(table);
  }
};
onMounted(show);
watch(() => [props.body, props.type, language.value], show);
onBeforeUnmount(clear);
</script>

<template>
  <div ref="box" class="readme max-w-[74ch] wrap-anywhere"></div>
</template>

<style>
.readme { line-height: 1.75; }
.readme :is(h2, h3, h4, h5, h6) { margin-block: 1.2em 0.4em; font: 700 1.2rem/1.2 var(--font-wide); }
.readme h2 { font-size: 2rem; }
.readme h3 { font-size: 1.5rem; }
.readme :is(p, blockquote, pre, table, ul, ol, dl, hr) { margin-block: 1em; }
.readme > :first-child { margin-top: 0; }
.readme :is(ul, ol) { padding-left: 1.5em; list-style: disc; }
.readme ol { list-style: decimal; }
.readme blockquote { padding-left: 1rem; border-left: 3px solid var(--link); }
.readme :is(td, th) { padding: 0.5em 1em; border-bottom: 1px solid var(--line); }
.readme :not(pre) > code { padding: 0.1em 0.35em; background: var(--sunk); }
.readme a[href] { color: var(--link); text-decoration: underline; }
.readme pre { overflow-x: auto; padding: 1rem 3.75rem 1rem 1rem; background: var(--sunk); font-size: 0.875rem; }
.code-frame { position: relative; }
.code-frame > div { position: absolute; top: 0.5rem; right: 0.5rem; opacity: 0; transition: opacity 140ms; }
.code-frame:is(:hover, :focus-within) > div { opacity: 1; }
@media (hover: none) { .code-frame > div { opacity: 1; } }
</style>
