import { nextTick, ref } from "vue";

/** What a screen reader should hear next. */
export const said = ref("");
export const say = async (text) => {
  // The same words twice in a row are only read out if the line was empty.
  said.value = "";
  await nextTick();
  said.value = text;
};
