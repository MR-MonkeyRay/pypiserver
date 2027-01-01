import { ref, watchEffect } from "./state.js";
import words from "./words.js";

export const languages = [
  { code: "zh-CN", name: "简体中文", short: "简", badge: "ZH-CN" },
  { code: "zh-TW", name: "繁體中文", short: "繁", badge: "ZH-TW" },
  { code: "en", name: "English", short: "EN", badge: "EN" },
];

const closest = (wanted) => (
  /^zh\b.*(hant|tw|hk|mo)/i.test(wanted)
    ? "zh-TW"
    : /^zh\b/i.test(wanted)
      ? "zh-CN"
      : /^en\b/i.test(wanted)
        ? "en"
        : ""
);

const kept = () => {
  try {
    return languages.find(({ code }) => code === localStorage.getItem("language"))?.code;
  } catch {
    return undefined;
  }
};

const navLangs = () => {
  const list = globalThis.navigator?.languages;
  return Array.isArray(list) ? list : ["zh-CN"];
};

export const language = ref(kept() || navLangs().map(closest).find(Boolean) || "zh-CN");

const locale = () => {
  const idx = languages.findIndex(({ code }) => code === language.value);
  return idx >= 0 ? idx : 0;
};

export const speak = (code) => {
  language.value = code;
  try {
    localStorage.setItem("language", code);
  } catch {}
};

watchEffect(() => {
  if (globalThis.document?.documentElement) {
    document.documentElement.lang = language.value;
  }
});

export const t = (key, ...values) => {
  const entry = words[key];
  if (!entry) return key;
  const text = entry[locale()];
  if (!values.length) return text;
  const forms = text.split("|");
  return forms.at(values[0] === 1 ? 0 : -1).replace(/\{(\d)\}/g, (_, at) => values[at]);
};
