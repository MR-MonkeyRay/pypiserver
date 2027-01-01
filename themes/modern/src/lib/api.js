import { shallowRef } from "./state.js";
import { day } from "./format.js";
import { home, project } from "./site.js";

export const ask = (url, options = {}) => fetch(url, {
  ...options,
  headers: { ...options.headers, "X-Requested-With": "XMLHttpRequest" },
  credentials: "same-origin",
  mode: "same-origin",
});

export const login = async (url, signal) => (await fetch(url, { method: "HEAD", mode: "same-origin", signal })).ok;

const list = (url) => project === undefined ? ask(url) : fetch(url, { mode: "same-origin" });
const weight = ({ size, upload_time_iso_8601: time }) => ({ size, date: time ? new Date(time) : null });

/** Name -> { version, size, day, time, versions } */
export const projects = shallowRef(new Map());
let index;

export const loadIndex = (again) => {
  if (again) index = null;
  return index ||= list(`${home}projects.json`).then(async (reply) => {
    if (reply.status === 401 || reply.status === 403) return { locked: true };
    if (!reply.ok) return { failed: true };
    const all = (await reply.json()).projects;
    const names = Object.keys(all).sort();
    const map = new Map();
    for (const name of names) {
      const facts = all[name];
      const { size, date } = weight(facts);
      map.set(name, {
        version: facts.version,
        versions: facts.versions,
        size,
        day: day(date),
        time: facts.upload_time_iso_8601 || "",
      });
    }
    projects.value = map;
    return { names };
  }).catch(() => ({ failed: true }));
};

let membership;
export const projectNames = () => {
  if (index) return index.then(({ names }) => names && projects.value);
  return membership ||= list(`${home}projects.json?names=1`)
    .then(async (reply) => reply.ok ? new Set((await reply.json()).names) : null)
    .catch(() => null);
};

const place = (url) => {
  const at = url.indexOf("/packages/");
  return at >= 0 ? url.slice(at) : url;
};

export const weights = shallowRef(new Map());

export const weigh = (file) => weights.value.get(place(file.url)) || {};

export const loadWeights = async () => {
  const path = project === "simple" || project === "packages" ? `projects/${project}` : project;
  const reply = await list(`${home}${path}/json`);
  if (!reply.ok) return;
  const { releases } = await reply.json();
  const files = new Map();
  for (const release of Object.values(releases)) {
    for (const file of release) {
      const key = place(new URL(file.url, home).href);
      if (!files.has(key)) files.set(key, weight(file));
    }
  }
  weights.value = files;
};
