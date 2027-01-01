<script setup>
/* One line of text that fills its box: short ones stretch, long ones narrow, and
   only then the letters get smaller. What is still too long wraps. */
import { nextTick, onMounted, useTemplateRef, watch } from "vue";
import { useResizeObserver } from "@vueuse/core";

const props = defineProps({ text: String, tall: { type: Number, default: 200 }, least: { type: Number, default: 40 } });
const box = useTemplateRef("box"), line = useTemplateRef("line");
let width = 0;
const fit = () => {
  const room = box.value.clientWidth, { style } = line.value;
  const measure = (stretch) => {
    style.fontStretch = `${stretch}%`;
    return line.value.getBoundingClientRect().width;
  };
  width = room;
  style.whiteSpace = "nowrap";
  let size = Math.min(props.tall, innerHeight * 0.27);
  style.fontSize = `${size}px`;
  const narrow = measure(50);
  if (narrow > room) {
    size = Math.max(props.least, Math.floor((size * room) / narrow));
    style.fontSize = `${size}px`;
    if (size === props.least) style.whiteSpace = "";
    return;
  }
  let low = 50, high = 150;
  if (measure(high) > room) {
    // The width of a line grows evenly with the stretch, almost: a few steps do.
    for (let turn = 0; turn < 7; turn += 1) {
      const middle = (low + high) / 2;
      if (measure(middle) > room) high = middle;
      else low = middle;
    }
    measure(low);
  }
};
onMounted(() => {
  fit();
  document.fonts.ready.then(() => { if (box.value) fit(); });
});
useResizeObserver(box, () => { if (box.value.clientWidth !== width) fit(); });
watch(() => props.text, async () => { await nextTick(); fit(); });
</script>

<template>
  <span ref="box" class="block min-w-0"><span ref="line" class="inline-block font-wide leading-[0.95] font-extrabold wrap-anywhere">{{ text }}</span></span>
</template>
