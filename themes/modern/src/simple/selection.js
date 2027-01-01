/* Selection outlives a version or language change: the file URL stays put. */
import { reactive, shallowReactive } from "vue";
import { downloadZip } from "client-zip";
import { ask, login, weigh } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { project } from "../lib/site.js";

export const chosen = shallowReactive(new Map());
export const choose = (files, on) => {
  for (const file of files) {
    if (on) chosen.set(file.url, file);
    else chosen.delete(file.url);
  }
};
export const count = (files) => files.reduce((sum, file) => sum + chosen.has(file.url), 0);

/** The sum of the sizes, or null while one of them is unknown. */
export const total = (files) => {
  let sum = 0;
  for (const file of files) {
    const { size } = weigh(file);
    if (!Number.isSafeInteger(size) || size < 0) return null;
    sum += size;
  }
  return sum;
};
// The browser holds the entire ZIP until it is saved.
const limit = 1.5e9;
export const heavy = (files, sum = total(files)) => files.length > 200 || sum === null || sum > limit;

const fetchFile = (href, name) => {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
};

/** Keep the message key, not a translation from when the job finished. */
export const task = reactive({
  running: false, share: 0, label: "", note: "", values: [], failed: new Set(),
  get message() { return this.note && t(this.note, ...this.values); },
});
let stop;
export const cancel = () => stop?.abort();
export const forget = () => {
  task.note = "";
  task.failed.clear();
};

const tooBig = new Error("too big");
const run = async (files, job) => {
  if (task.running || !files.length) return;
  forget();
  stop = new AbortController();
  const { signal } = stop;
  Object.assign(task, { running: true, share: 0, label: "" });
  try {
    if (job === bundle && heavy(files)) throw tooBig;
    // The browser asks for an account once, not once for every file.
    const url = files[0].url;
    const { status } = await ask(url, { method: "HEAD", signal });
    signal.throwIfAborted();
    const allowed = (status !== 401 && status !== 403) || await login(url, signal);
    signal.throwIfAborted();
    if (allowed) [task.note, ...task.values] = await job(files, signal);
    else task.note = "signInToGet";
  } catch (error) {
    task.note = signal.aborted ? "stopped" : error === tooBig ? "tooBig" : "broken";
  }
  stop = null;
  task.running = false;
  if (signal.aborted && !chosen.size) forget();
  else say(task.message);
};

/** One archive with all files. It is saved only once every byte is here. */
const bundle = async (files, signal) => {
  const whole = total(files);
  const names = new Map();
  let arrived = 0, done = 0;
  async function* contents() {
    for (const file of files) {
      signal.throwIfAborted();
      task.label = `${done} / ${files.length}`;
      const reply = await ask(file.url, { signal });
      if (reply.ok) {
        const lastModified = new Date(reply.headers.get("Last-Modified") || Date.now());
        const meter = new TransformStream({
          transform(chunk, control) {
            // A file may have grown since the index was loaded.
            arrived += chunk.byteLength;
            if (arrived > limit) throw tooBig;
            if (whole) task.share = Math.min(1, arrived / whole);
            control.enqueue(chunk);
          },
        });
        // Keep duplicate wheel basenames installable without trusting URL paths.
        const name = file.name.replace(/[/\\]/g, "_");
        const key = name.toLowerCase(), index = (names.get(key) || 0) + 1;
        names.set(key, index);
        yield { name: index > 1 ? `${index}/${name}` : name, lastModified, input: reply.body.pipeThrough(meter, { signal }) };
      } else {
        reply.body?.cancel();
        task.failed.add(file.url);
      }
      done += 1;
      if (!whole) task.share = done / files.length;
    }
  }
  const archive = await downloadZip(contents()).blob();
  signal.throwIfAborted();
  const missing = task.failed.size;
  if (missing === files.length) return ["noneSaved"];
  const version = files[0].version;
  const name = files.every((file) => file.version === version) ? version : `${files.length}-files`;
  const url = URL.createObjectURL(archive);
  fetchFile(url, `${project}-${name}.zip`);
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
  return missing ? ["someSaved", files.length - missing, missing] : ["saved", files.length];
};

/** Every file by itself. The browser does not tell what became of them. */
const each = async (files, signal) => {
  for (const [at, file] of files.entries()) {
    // Browsers drop downloads that start all at once.
    if (at) await new Promise((done) => setTimeout(done, 400));
    signal.throwIfAborted();
    fetchFile(file.href, file.name);
    task.label = `${at + 1} / ${files.length}`;
    task.share = (at + 1) / files.length;
  }
  return ["started", files.length];
};

export const saveArchive = (files) => run(files, bundle);
export const saveEach = (files) => run(files, each);
