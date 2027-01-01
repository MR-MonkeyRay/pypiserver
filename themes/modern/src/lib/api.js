import { shallowRef } from "vue";
import { day } from "./format.js";
import { home, project } from "./site.js";

/* Background reads reuse the browser's Basic credentials without opening a
   password dialog. Only an explicit sign-in asks for a challenge. */
export const ask = (url, options = {}) => fetch(url, {
  ...options,
  headers: { ...options.headers, "X-Requested-With": "XMLHttpRequest" },
  credentials: "same-origin",
  mode: "same-origin",
});
export const login = async (url, signal) => (await fetch(url, { method: "HEAD", mode: "same-origin", signal })).ok;

// A visitor already passed the list challenge to reach /simple/. Let the
// browser reuse that realm for JSON paths outside /simple/ as well.
const list = (url) => project === undefined ? ask(url) : fetch(url, { mode: "same-origin" });
const weight = ({ size, upload_time_iso_8601: time }) => ({ size, date: time ? new Date(time) : null });

/* ---------- All projects ---------- */
/** Name -> { version, size, day, time, versions }, once loadIndex() has answered. */
export const projects = shallowRef(new Map());
let index;
/** { names }, { locked } when it needs a login, or { failed }. */
export const loadIndex = (again) => {
  if (again) index = null;
  return index ||= list(`${home}projects.json`).then(async (reply) => {
    if (reply.status === 401 || reply.status === 403) return { locked: true };
    if (!reply.ok) return { failed: true };
    const all = (await reply.json()).projects, names = Object.keys(all).sort();
    const index = new Map();
    for (const name of names) {
      const facts = all[name], { size, date } = weight(facts);
      index.set(name, { version: facts.version, versions: facts.versions, size, day: day(date), time: facts.upload_time_iso_8601 || "" });
    }
    projects.value = index;
    return { names };
  }).catch(() => ({ failed: true }));
};

// A dependency link needs only membership, not file stats for the whole index.
let membership;
export const projectNames = () => {
  if (index) return index.then(({ names }) => names && projects.value);
  return membership ||= list(`${home}projects.json?names=1`)
    .then(async (reply) => reply.ok ? new Set((await reply.json()).names) : null)
    .catch(() => null);
};

/* ---------- The files of this project ---------- */
// The server may write the start of a URL differently behind a proxy.
const place = (url) => url.slice(url.indexOf("/packages/"));
const weights = shallowRef(new Map());
/** { size, date } of a file. Both are missing until loadWeights() has answered,
    and for a file that the server cannot read. */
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
      // With multiple roots, downloads resolve to the first matching path.
      if (!files.has(key)) files.set(key, weight(file));
    }
  }
  weights.value = files;
};
