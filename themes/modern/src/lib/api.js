import { shallowRef } from "./state.js";
import { day } from "./format.js";
import { home, project } from "./site.js";

export const ask = (url, options = {}) => fetch(url, {
  ...options,
  headers: { ...options.headers, "X-Requested-With": "XMLHttpRequest" },
  credentials: "same-origin",
  mode: "same-origin",
});

export const errorKey = (error, fallback = "filesFailed") => ({
  401: "signInToSee", 403: "forbidden", 404: "missingRelease", 503: "refreshing",
})[error?.status] || fallback;

async function list(url, signal) {
  const get = () => project === undefined ? ask(url, { signal }) : fetch(url, { mode: "same-origin", signal });
  let reply = await get();
  if (reply.status === 503 && reply.headers.get("Retry-After") === "1") {
    await new Promise(resolve => setTimeout(resolve, 1000));
    signal?.throwIfAborted();
    reply = await get();
  }
  if (!reply.ok) throw reply;
  return reply;
}
const weight = ({ size, upload_time_iso_8601: time }) => ({ size, date: time ? new Date(time) : null });

/** Name -> { version, size, day, time, versions } */
export const projects = shallowRef(new Map());
let index;

export const loadIndex = (again) => {
  if (again) index = null;
  const namesOnly = Boolean(project);
  return index ||= list(`${home}projects.json${namesOnly ? "?names=1" : ""}`).then(async (reply) => {
    const data = await reply.json();
    if (namesOnly) return { names: data.names };
    const all = data.projects;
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
  }).catch(error => error.status === 401 || error.status === 403
    ? { locked: true } : { failed: true, message: errorKey(error, "indexFailed") });
};

const priority = (file) => /-any\.whl$/i.test(file.name) ? 0 : /\.whl$/i.test(file.name) ? 1 : /\.(zip|tgz|tar\.\w+)$/i.test(file.name) ? 2 : 3;

export const loadReleases = async (name) => {
  const url = `${home}projects/${encodeURIComponent(name)}/releases`;
  const reply = await list(url);
  const { latest, versions } = await reply.json();
  const recent = new Map();
  const loadFiles = async (version, signal) => {
    const cached = recent.get(version);
    if (cached) {
      recent.delete(version);
      recent.set(version, cached);
      return cached;
    }
    const path = version === "其他文件" ? "" : `/${encodeURIComponent(version)}`;
    const response = await list(`${url}${path}/files`, signal);
    const { files } = await response.json();
    signal.throwIfAborted();
    for (const file of files) {
      const [, algorithm, hash] = file.href.match(/#(\w+)=([0-9a-f]+)$/i) || [];
      file.algorithm = algorithm;
      file.hash = hash;
      file.date = file.upload_time_iso_8601 ? new Date(file.upload_time_iso_8601) : null;
    }
    files.sort((a, b) => priority(a) - priority(b));
    if (recent.size === 8) recent.delete(recent.keys().next().value);
    recent.set(version, files);
    return files;
  };
  for (const row of versions) {
    row.release = row.unavailable ? "" : row.release ?? row.version;
    row.version ||= "其他文件";
  }
  return { latest: latest === "" ? "其他文件" : latest, versions, loadFiles };
};
