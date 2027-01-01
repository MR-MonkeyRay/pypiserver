import { ref, watchEffect } from "vue";
import words from "./words.js";

export const languages = [
  { code: "zh-CN", name: "简体中文", short: "简" },
  { code: "zh-TW", name: "繁體中文", short: "繁" },
  { code: "en", name: "English", short: "EN" },
];
const closest = (wanted) => (/^zh\b.*(hant|tw|hk|mo)/i.test(wanted) ? "zh-TW" : /^zh\b/i.test(wanted) ? "zh-CN" : /^en\b/i.test(wanted) ? "en" : "");
const kept = () => {
  try { return languages.find(({ code }) => code === localStorage.getItem("language"))?.code; } catch {}
};
// Speakers of other languages are more likely to read English than Chinese.
export const language = ref(kept() || navigator.languages.map(closest).find(Boolean) || "en");
const locale = () => languages.findIndex(({ code }) => code === language.value);
export const speak = (code) => {
  language.value = code;
  try { localStorage.setItem("language", code); } catch {}
};
watchEffect(() => { document.documentElement.lang = language.value; });

/** A text in the chosen language. Read it while rendering, so that it follows. */
export const t = (key, ...values) => {
  const text = words[key][locale()];
  if (!values.length) return text;
  const forms = text.split("|");
  return forms.at(values[0] === 1 ? 0 : -1).replace(/\{(\d)\}/g, (_, at) => values[at]);
};
