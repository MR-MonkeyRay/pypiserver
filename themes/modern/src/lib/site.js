import { useStorage } from "@vueuse/core";

const { project: name, simple: index } = document.body.dataset;

/** The project of this page, "" on the index, undefined on the home page. */
export const project = name;
// The home page is told where the index is; the other pages are inside it.
const place = name === undefined ? (location.pathname.endsWith("/") ? "simple/" : index) : name ? "../" : "./";
export const simple = new URL(place, location).href;
export const home = new URL("../", simple).href;
export const pageOf = (project) => `${simple}${project}/`;

const { protocol, hostname } = new URL(home);
export const { host } = new URL(home);
/** pip refuses plain HTTP from other machines unless it is told to trust them. */
export const untrusted = protocol === "http:" && !/^(localhost|127\.|\[::1\])/.test(hostname);

export const recent = useStorage("recent", []);
export const visit = (project) => {
  recent.value = [project, ...recent.value.filter((name) => name !== project)].slice(0, 6);
};

export const normal = (name) => name.trim().toLowerCase().replace(/[-_.]+/g, "-");
/** Names that contain the words, the closest first. */
export const search = (names, words) => {
  const first = [], rest = [];
  for (const name of names) {
    const key = normal(name);
    if (key === words) first.unshift(name);
    else if (key.startsWith(words)) first.push(name);
    else if (key.includes(words)) rest.push(name);
  }
  return first.concat(rest);
};
