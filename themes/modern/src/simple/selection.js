/* The files that are ticked, and getting them. */
import { reactive, shallowReactive } from "vue";
import { downloadZip } from "client-zip";
import { ask, login, weights } from "../lib/api.js";
import { say } from "../lib/say.js";
import { project } from "../lib/site.js";

export const chosen = shallowReactive(new Set());
export const choose = (files, on) => {
  for (const file of files) {
    if (on) chosen.add(file);
    else chosen.delete(file);
  }
};
export const count = (files) => files.filter((file) => chosen.has(file)).length;

/** The sum of the sizes, or 0 while one of them is unknown. */
export const total = (files) => {
  let sum = 0;
  for (const file of files) {
    const size = weights.get(file.url)?.size;
    if (!size) return 0;
    sum += size;
  }
  return sum;
};
// The browser holds the whole archive until it is saved: stay well below what
// a tab can take.
export const heavy = (files) => total(files) > 1.5e9;

const fetchFile = (href, name) => {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.click();
};
const pause = (time) => new Promise((done) => setTimeout(done, time));

/** What the tray shows: how far a download is and how the last one ended. */
export const task = reactive({ running: false, share: 0, label: "", note: "", failed: [] });
let stop;
export const cancel = () => stop?.abort();
export const forget = () => {
  if (!task.running) Object.assign(task, { note: "", failed: [] });
};

const run = async (files, job) => {
  if (task.running) return;
  stop = new AbortController();
  Object.assign(task, { running: true, share: 0, label: "", note: "", failed: [] });
  try {
    // The browser asks for an account once, not once for every file.
    const { status } = await ask(files[0].url, { method: "HEAD", signal: stop.signal });
    if ((status === 401 || status === 403) && !(await login(files[0].url))) task.note = "需要登录才能下载";
    else await job(files, stop.signal);
  } catch {
    task.note = stop.signal.aborted ? "已停止" : "下载中断，请重试";
  }
  task.running = false;
  say(task.note);
};

/** One archive with all files. It is saved only once every byte is here. */
const bundle = async (files, signal) => {
  const whole = total(files);
  let arrived = 0, done = 0;
  const show = () => {
    task.share = whole ? arrived / whole : done / files.length;
    task.label = `${done} / ${files.length}`;
  };
  async function* contents() {
    for (const file of files) {
      show();
      const reply = await ask(file.url, { signal });
      if (reply.ok) {
        const lastModified = new Date(reply.headers.get("Last-Modified") || Date.now());
        const meter = new TransformStream({
          transform(chunk, control) {
            arrived += chunk.length;
            show();
            control.enqueue(chunk);
          },
        });
        yield { name: file.name, lastModified, input: reply.body.pipeThrough(meter) };
      } else {
        reply.body?.cancel();
        task.failed.push(file.name);
      }
      done += 1;
    }
  }
  const archive = await downloadZip(contents()).blob();
  signal.throwIfAborted();
  const missing = task.failed.length;
  if (missing === files.length) {
    task.note = "这些文件都无法下载";
    return;
  }
  const versions = new Set(files.map((file) => file.version));
  const url = URL.createObjectURL(archive);
  fetchFile(url, `${project}-${versions.size === 1 ? [...versions][0] : `${files.length}-files`}.zip`);
  setTimeout(() => URL.revokeObjectURL(url), 6e4);
  task.note = missing ? `已保存 ${files.length - missing} 个，${missing} 个失败` : `已保存 ${files.length} 个文件`;
};

/** Every file by itself. The browser does not tell what became of them. */
const each = async (files, signal) => {
  for (const [at, file] of files.entries()) {
    fetchFile(file.href, file.name);
    task.label = `已发起 ${at + 1} / ${files.length}`;
    task.share = (at + 1) / files.length;
    // Browsers drop downloads that start all at once.
    if (at + 1 < files.length) await pause(400);
    signal.throwIfAborted();
  }
  task.note = `已发起 ${files.length} 个下载`;
};

export const saveArchive = (files) => run(files, bundle);
export const saveEach = (files) => run(files, each);
