import test from "node:test";
import assert from "node:assert/strict";

globalThis.document = { body: { dataset: { project: "" } }, documentElement: {}, createElement: () => ({}) };
globalThis.location = new URL("https://repo.test/prefix/simple/");
const { loadIndex, projects, loadWeights, weigh, projectNames } = await import("../src/lib/api.js");
const { normal, search } = await import("../src/lib/site.js");
const { default: MarkedName } = await import("../src/components/MarkedName.js");
const { speak, t } = await import("../src/lib/i18n.js");

test("a shared index request preserves numeric project names and zero-byte files under a URL prefix", async (ctx) => {
  const fetch = ctx.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://repo.test/prefix/projects.json");
    return Response.json({ projects: { 10: { version: "2", size: 0, versions: 2 }, 2: { version: "1", versions: 1 } } });
  });
  const [first, second] = await Promise.all([loadIndex(), loadIndex()]);
  assert.ok((await projectNames()).has("10"));
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(first.names, ["10", "2"]);
  assert.deepEqual(second.names, first.names);
  assert.equal(projects.value.get("10").size, 0);
  assert.equal(projects.value.get("2").size, undefined);
});

test("file weights follow the first downloadable path when repository roots overlap", async (ctx) => {
  const url = "https://repo.test/prefix/packages/demo-1.zip";
  const releases = { 1: [{ url, size: 1 }, { url, size: 1000 }] };
  ctx.mock.method(globalThis, "fetch", async () => Response.json({ releases }));
  await loadWeights();
  assert.equal(weigh({ url }).size, 1);
});

test("search ranks exact and prefix matches and highlights the original separators", () => {
  const words = normal("A.B");
  assert.deepEqual(search(["my-a.b", "a_b_new", "A--B", "other"], words), ["A--B", "a_b_new", "my-a.b"]);
  const [before, mark, after] = MarkedName({ name: "my..A__B-c", words });
  assert.deepEqual([before, mark.children, after], ["my..", "A__B", "-c"]);
});

test("changing language updates counts and command feedback even without local storage", () => {
  speak("zh-CN");
  assert.equal(t("files", 1), "1 个文件");
  speak("zh-TW");
  assert.equal(t("files", 1), "1 個檔案");
  speak("en");
  assert.equal(t("files", 1), "1 file");
  assert.equal(t("files", 0), "0 files");
  assert.equal(t("copiedWhat", t("copyCommand")), "Copy command: copied");
});
