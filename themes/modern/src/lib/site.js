export const loc = () => globalThis.__vloc || globalThis.location;
export const hist = () => globalThis.__vhist || globalThis.history;

const dataset = globalThis.document?.body?.dataset || {};
const name = dataset.project;
const index = dataset.simple;

/** The project of this page, "" on /simple/, undefined on /. */
export const project = name;

const currentLoc = loc();
const place = name === undefined
  ? (currentLoc.pathname.endsWith("/") ? "simple/" : index)
  : name
    ? "../"
    : "./";

const indexUrl = new URL(place, currentLoc.href || String(currentLoc));
indexUrl.username = indexUrl.password = "";
export const simple = indexUrl.href;
export const home = new URL("../", simple).href;
export const pageOf = (proj, version) => `${simple}${proj}/${version ? `#${encodeURIComponent(version)}` : ""}`;

const parsedHome = new URL(home);
export const host = parsedHome.host;
export const untrusted = parsedHome.protocol === "http:" && !/^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(parsedHome.hostname);

export const normal = (value) => value.trim().toLowerCase().replace(/[-_.]+/g, "-");

export function parseSearch(value) {
  const text = value.trim();
  const spec = text.match(/^([\w.-]+)\s*==\s*(v?\d[\w.!+-]*)$/i);
  // The release API includes a wheel's optional build tag in the version key.
  const wheel = !spec && text.match(/^([\w.]+)-(v?\d[\w.!+]*(?:-\d\w*)?)-[\w.]+-[\w.]+-[\w.]+\.whl$/i);
  const match = spec || wheel;
  return { key: normal(match ? match[1] : text), version: match?.[2] };
}

export const buildSearchIndex = (names) => names.map((name) => ({ name, key: normal(name) }));

export function groupByInitial(entries, descending) {
  const groups = new Map();
  for (const entry of entries) {
    const first = entry.key[0];
    const initial = /[0-9]/.test(first) ? "0–9" : first.toUpperCase();
    if (!groups.has(initial)) groups.set(initial, []);
    groups.get(initial).push(entry);
  }
  const direction = descending ? -1 : 1;
  for (const members of groups.values()) {
    members.sort((a, b) => a.key < b.key ? -direction : a.key > b.key ? direction : 0);
  }
  return [...groups].sort(([a], [b]) => a < b ? -direction : direction);
}

export const searchIndexed = (indexed, words, version) => {
  if (!words) return indexed;
  if (version) {
    const entry = indexed.find(item => item.key === words);
    return entry ? [{ ...entry, version }] : [];
  }
  const exact = [], prefix = [], sub = [];
  for (let i = 0; i < indexed.length; i += 1) {
    const entry = indexed[i];
    const k = entry.key;
    if (k === words) exact.unshift(entry);
    else if (k.startsWith(words)) prefix.push(entry);
    else if (k.includes(words)) sub.push(entry);
  }
  return exact.concat(prefix, sub);
};

export const search = (names, words) => {
  if (!words) return [...names];
  const exact = [], prefix = [], rest = [];
  for (const item of names) {
    const key = normal(item);
    if (key === words) exact.unshift(item);
    else if (key.startsWith(words)) prefix.push(item);
    else if (key.includes(words)) rest.push(item);
  }
  return exact.concat(prefix, rest);
};

export function formatCopyright(raw, year = new Date().getFullYear()) {
  const text = String(raw || "").trim();
  if (!text) return `© ${year} pypiserver`;
  if (text.includes("©") || /^copyright\b/i.test(text)) return text;
  return `© ${year} ${text}`;
}

export function resolveFooterConfig() {
  const runtimeCfg = globalThis.PYPISERVER_CONFIG || {};
  const ds = globalThis.document?.body?.dataset || {};
  let urlCopy = "";
  try {
    urlCopy = new URLSearchParams(loc().search || "").get("copyright") || "";
  } catch {}

  let bodyCopy = (ds.copyright || "").trim();
  if (bodyCopy.startsWith("{{") && bodyCopy.endsWith("}}")) bodyCopy = "";

  let bodyVer = (ds.version || "").trim();
  if (bodyVer.startsWith("{{") && bodyVer.endsWith("}}")) bodyVer = "";

  try {
    if (bodyCopy) sessionStorage.setItem("pypi_copyright", bodyCopy);
    if (bodyVer) sessionStorage.setItem("pypi_version", bodyVer);
  } catch {}

  let cachedCopy = "", cachedVer = "";
  try {
    cachedCopy = sessionStorage.getItem("pypi_copyright") || "";
    cachedVer = sessionStorage.getItem("pypi_version") || "";
  } catch {}

  const rawCopyright = urlCopy || runtimeCfg.copyright || bodyCopy || cachedCopy || "";
  const rawVersion = runtimeCfg.version || bodyVer || cachedVer || "";
  const githubUrl = runtimeCfg.githubUrl !== undefined
    ? runtimeCfg.githubUrl
    : (ds.github || "https://github.com/pypiserver/pypiserver");

  return {
    copyrightText: formatCopyright(rawCopyright),
    versionText: rawVersion ? `pypiserver v${rawVersion.replace(/^v/i, "")}` : "pypiserver",
    githubUrl: String(githubUrl || "").trim(),
  };
}
