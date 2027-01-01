import test from "node:test";
import assert from "node:assert/strict";
import { resolveObjectURL } from "node:buffer";

globalThis.document = { body: { dataset: { project: "demo" } }, documentElement: {}, cookie: "", createElement: () => ({}) };
globalThis.location = new URL("http://localhost/simple/demo/");
const { loadWeights } = await import("../src/lib/api.js");
const { language } = await import("../src/lib/i18n.js");
const { cancel, choose, chosen, count, heavy, saveArchive, saveEach, task, total } = await import("../src/simple/selection.js");

const file = (dir, size) => {
  const name = "demo-1.whl", url = `http://localhost/packages/${dir}/${name}`;
  return { name, url, href: url, version: "1", size };
};
const empty = file("empty", 0), one = file("one", 1), full = file("full", 1.5e9), unknown = file("unknown");
const many = Array.from({ length: 201 }, (_, i) => file(i, 0));
test.before(async () => {
  const releases = { 1: [empty, one, full, ...many] };
  const fetch = test.mock.method(globalThis, "fetch", async () => Response.json({ releases }));
  await loadWeights();
  fetch.mock.restore();
});

test("zero bytes count as known, but an unknown size or either exceeded ZIP limit blocks packing", async (ctx) => {
  assert.equal(total([empty, full]), 1.5e9);
  assert.equal(heavy([empty, full]), false);
  assert.equal(total([unknown, one]), null);
  assert.equal(heavy(many.slice(1)), false);
  const fetch = ctx.mock.method(globalThis, "fetch", async () => new Response());
  for (const files of [[unknown, one], [empty, full, one], many]) {
    assert.equal(heavy(files), true);
    await saveArchive(files);
    assert.equal(task.note, "tooBig");
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("selection survives reparsing and separates matching basenames by URL", () => {
  choose([empty, one], true);
  const translated = { ...empty, about: "Any platform" };
  choose([translated], true);
  assert.equal(chosen.size, 2);
  assert.equal(count([{ ...empty }, { ...one }]), 2);
  choose([{ ...empty }], false);
  assert.deepEqual([...chosen.keys()], [one.url]);
  chosen.clear();
});

test("ZIP entries preserve duplicate basenames and the tray message follows the language", async (ctx) => {
  let archive;
  try { ctx.mock.timers.enable({ apis: ["setTimeout"] }); } catch { ctx.mock.timers.enable(["setTimeout"]); }
  ctx.mock.method(document, "createElement", () => ({ click() { archive = resolveObjectURL(this.href); } }));
  ctx.mock.method(globalThis, "fetch", async (url) => new Response(url === empty.url ? "" : "a"));
  await saveArchive([empty, one]);
  ctx.mock.timers.runAll();
  assert.equal(task.note, "saved");
  const zip = Buffer.from(await archive.arrayBuffer()).toString("latin1");
  const entries = [...zip.matchAll(/PK\x03\x04.{26}([^\0]*?demo-1\.whl)/gs)].map((match) => match[1]);
  assert.equal(new Set(entries).size, 2);
  language.value = "en";
  assert.equal(task.message, "2 files saved");
  language.value = "zh-CN";
  assert.equal(task.message, "已保存 2 个文件");
});

test("stopping during preflight prevents even the first individual download", async (ctx) => {
  const click = ctx.mock.fn();
  ctx.mock.method(document, "createElement", () => ({ click }));
  ctx.mock.method(globalThis, "fetch", async () => new Response());
  choose([one], true);
  const job = saveEach([one]);
  cancel();
  await job;
  assert.equal(click.mock.callCount(), 0);
  assert.equal(task.note, "stopped");
  chosen.clear();
});

test("stopping a ZIP cancels its stream and never saves a partial file", async (ctx) => {
  const click = ctx.mock.fn();
  ctx.mock.method(document, "createElement", () => ({ click }));
  const body = new ReadableStream({ pull() { cancel(); } }, { highWaterMark: 0 });
  ctx.mock.method(globalThis, "fetch", async (_, options) => new Response(options.method === "HEAD" ? null : body));
  choose([one, empty], true);
  await saveArchive([one, empty]);
  assert.equal(click.mock.callCount(), 0);
  assert.equal(task.note, "stopped");
  chosen.clear();
});
