import { ref } from "vue";

/** What a screen reader should hear next. */
export const said = ref("");
export const say = (text) => {
  said.value = text;
};
