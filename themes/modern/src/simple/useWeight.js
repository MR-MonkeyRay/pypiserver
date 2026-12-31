import { computed, watchEffect } from "vue";
import { weigh, weights } from "../lib/api.js";

/** Size and date of a file, as soon as the server has told. */
export const useWeight = (file) => {
  watchEffect(() => file() && weigh(file().url));
  return computed(() => weights.get(file()?.url) || {});
};
