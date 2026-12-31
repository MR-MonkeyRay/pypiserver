import { shallowReactive } from "vue";
import { day } from "./format.js";
import { home, simple } from "./site.js";

const keep = (box) => ({
  get(key) {
    try { return JSON.parse(box().getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try { box().setItem(key, JSON.stringify(value)); } catch {}
  },
});
const session = keep(() => sessionStorage);

/* ---------- Accounts ---------- */
// Ask without credentials first, so that opening a page never pops up a login
// box. Once the visitor has logged in, send them along.
const signed = `signed in ${home}`;
let credentials = session.get(signed) ? "same-origin" : "omit";
const signIn = () => {
  credentials = "same-origin";
  session.set(signed, true);
};
export const ask = async (url, options = {}) => {
  const reply = await fetch(url, { ...options, credentials });
  if (reply.status !== 401 || credentials !== "omit") return reply;
  // If this page itself needed a login, the visitor has one.
  const here = await fetch(location.pathname, { method: "HEAD", credentials: "omit" });
  if (here.status !== 401) return reply;
  signIn();
  return fetch(url, { ...options, credentials });
};
/** Let the browser ask for an account, once. */
export const login = async (url) => {
  const { status } = await fetch(url, { method: "HEAD", credentials: "same-origin" });
  if (status === 401 || status === 403) return false;
  signIn();
  return true;
};

/* ---------- A few requests at a time ---------- */
let busy = 0;
const waiting = [];
const next = () => {
  while (busy < 6 && waiting.length) {
    const { job, signal, done, fail } = waiting.shift();
    if (signal?.aborted) {
      fail(signal.reason);
      continue;
    }
    busy += 1;
    job().then(done, fail).finally(() => {
      busy -= 1;
      next();
    });
  }
};
/** Run a job when its turn comes. What is on screen is urgent and goes first. */
export const queue = (job, { signal, urgent } = {}) => new Promise((done, fail) => {
  waiting[urgent ? "unshift" : "push"]({ job, signal, done, fail });
  next();
});

/* ---------- Sizes and dates of files ---------- */
/** URL -> { size, date }. Both are missing when the file cannot be read. */
export const weights = shallowReactive(new Map());
const weighing = new Map();
const measure = async (url, signal) => {
  const reply = await ask(url, { method: "HEAD", signal });
  const date = new Date(reply.headers.get("Last-Modified"));
  return reply.ok ? { size: Number(reply.headers.get("Content-Length")), date: isNaN(date) ? null : date } : {};
};
export const weigh = (url) => {
  if (weights.has(url)) return Promise.resolve(weights.get(url));
  if (!weighing.has(url)) {
    const job = queue(() => measure(url)).catch(() => ({})).then((weight) => {
      weights.set(url, weight);
      weighing.delete(url);
      return weight;
    });
    weighing.set(url, job);
  }
  return weighing.get(url);
};

/* ---------- The index ---------- */
let index;
/** { names }, { locked } when it needs a login, or { failed }. */
export const loadIndex = (again) => {
  if (again) index = null;
  // The plain page for installers is smaller than the page for browsers.
  return index ||= ask(simple, { headers: { Accept: "application/vnd.pypi.simple.v1+html, text/html;q=0.1" } }).then(async (reply) => {
    if (reply.status === 401 || reply.status === 403) return { locked: true };
    if (!reply.ok) return { failed: true };
    const page = new DOMParser().parseFromString(await reply.text(), "text/html");
    const links = (page.querySelector("#links") || page).querySelectorAll("a");
    return { names: [...links].map((link) => link.textContent.trim()) };
  }).catch(() => ({ failed: true }));
};
export const exists = (url) => queue(() => ask(url, { method: "HEAD", redirect: "manual" })).then((reply) => reply.ok, () => false);

/* ---------- The latest version of each project ---------- */
export const stable = (version) => !/\d(a|b|c|rc|alpha|beta|pre|\.?dev)\.?\d*/i.test(version);
/** Of the files of one version, compare like with like: the wheel for any
    platform if there is one, else the source archive. */
export const typical = (names) =>
  names.find((name) => /-any\.whl$/.test(name)) || names.find((name) => !/\.(whl|egg|exe|msi)$/.test(name)) || names[0];

const stored = `projects ${home}`;
const old = session.get(stored);
const since = old && Date.now() - old.at < 3e5 ? old : { at: Date.now(), of: [] };
/** Name -> { version, size, day, versions }. Kept for a few minutes. */
export const projects = shallowReactive(new Map(since.of));
addEventListener("pagehide", () => session.set(stored, { at: since.at, of: [...projects] }));

const read = async (name, options) => {
  const { signal } = options;
  const { info, releases } = await queue(async () => {
    const reply = await ask(`${home}${name}/json`, { signal });
    if (!reply.ok) throw new Error(String(reply.status));
    return reply.json();
  }, options);
  // Objects reorder whole-number keys, so trust their order only without those.
  const order = Object.keys(releases).filter((version) => !/^\d+$/.test(version));
  const version = stable(info.version) ? info.version : order.find(stable) || info.version;
  const files = releases[version].map((file) => file.url.split("/packages/").pop());
  // Finish one project before starting the next, so that progress shows.
  const { size, date } = await queue(() => measure(`${home}packages/${typical(files)}`, signal), { signal, urgent: true });
  const facts = { version, size, day: day(date), versions: Object.keys(releases).length };
  projects.set(name, facts);
  return facts;
};
const learning = new Map();
export const learn = async (name, options = {}) => {
  for (;;) {
    if (projects.has(name)) return projects.get(name);
    if (!learning.has(name)) learning.set(name, read(name, options).finally(() => learning.delete(name)));
    try {
      return await learning.get(name);
    } catch (error) {
      // Someone else gave up on this project, but this caller did not.
      if (error.name !== "AbortError" || options.signal?.aborted) throw error;
    }
  }
};
