import { shallowRef } from "./state.js";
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

/** Reuse the JSON rows; dates are formatted only on the visible page. */
export const projects = shallowRef(new Map());
let index;

export const loadIndex = (again, full = false) => {
  if (again) index = null;
  const suffix = project ? "?names=1" : full ? "" : "?view=directory";
  return index ||= list(`${home}projects.json${suffix}`).then(async (reply) => {
    const data = await reply.json();
    if (data.names) return { names: data.names, paged: !project };
    const all = data.projects;
    const names = Object.keys(all);
    // The server sorts the keys, but JS enumerates integer names first.
    if (/^\d+$/.test(names[0])) names.sort();
    const map = new Map();
    for (const name of names) {
      const facts = all[name];
      facts.time = facts.upload_time_iso_8601 || "";
      map.set(name, facts);
    }
    projects.value = map;
    return { names };
  }).catch(error => error.status === 401 || error.status === 403
    ? { locked: true } : { failed: true, message: errorKey(error, "indexFailed") });
};

export async function loadPage(q, offset, limit, way, signal) {
  const sort = way > 0 ? "name" : "-name";
  const params = new URLSearchParams({ q, offset, limit, sort });
  const response = await list(`${home}projects.json?${params}`, signal);
  return (await response.json()).projects;
}

const priority = (file) => /-any\.whl$/i.test(file.name) ? 0 : /\.whl$/i.test(file.name) ? 1 : /\.(zip|tgz|tar\.\w+)$/i.test(file.name) ? 2 : 3;

export const loadReleases = async (name) => {
  const url = `${home}projects/${encodeURIComponent(name)}/releases`;
  const reply = await list(url);
  const { latest, versions } = await reply.json();
  const recent = new Map();
  const loadFiles = async (version, signal) => {
    const cached = recent.get(version);
    if (cached && performance.now() - cached.at < 30000) {
      recent.delete(version);
      recent.set(version, cached);
      return cached.files;
    }
    recent.delete(version);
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
    recent.set(version, { files, at: performance.now() });
    return files;
  };
  for (const row of versions) {
    row.release = row.unavailable ? "" : row.release ?? row.version;
    row.version ||= "其他文件";
  }
  return { latest: latest === "" ? "其他文件" : latest, versions, loadFiles };
};
