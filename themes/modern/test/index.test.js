import test from "node:test";
import assert from "node:assert/strict";

globalThis.document = { body: { dataset: { project: "" } }, documentElement: {}, createElement: () => ({}) };
globalThis.location = new URL("https://repo.test/prefix/simple/");
const { loadIndex, projects, loadReleases } = await import("../src/lib/api.js");
const { normal, search } = await import("../src/lib/site.js");
const { default: MarkedName } = await import("../src/components/MarkedName.js");
const { speak, t } = await import("../src/lib/i18n.js");
const { versionLabel } = await import("../src/lib/release_files.js");

test("a shared index request preserves numeric project names and zero-byte files under a URL prefix", async (ctx) => {
  const fetch = ctx.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://repo.test/prefix/projects.json?view=directory");
    return Response.json({ projects: { 10: { version: "2", size: 0, versions: 2 }, 2: { version: "1", versions: 1 } } });
  });
  const [first, second] = await Promise.all([loadIndex(), loadIndex()]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(first.names, ["10", "2"]);
  assert.deepEqual(second.names, first.names);
  assert.equal(projects.value.get("10").size, 0);
  assert.equal(projects.value.get("2").size, undefined);
});

test("release files load on demand, preserve build tags and evict the least recently used list", async (ctx) => {
  const url = "https://repo.test/prefix/projects/demo/releases";
  const versions = [{ version: "2-3", release: "2", files: 1 }, { version: "", files: 1 }];
  const requests = [];
  ctx.mock.method(globalThis, "fetch", async (path) => {
    requests.push(path);
    if (path === url) return Response.json({ latest: "2-3", versions });
    return Response.json({ files: [{ name: "demo.whl", href: "/prefix/packages/demo.whl#sha256=abcd", size: 0 }] });
  });
  const data = await loadReleases("demo");
  assert.deepEqual(requests, [url]);
  assert.equal(data.versions[0].release, "2");
  const signal = new AbortController().signal;
  const load = (v) => data.loadFiles(v, signal);
  const [file] = await load(data.latest);
  assert.equal(requests.at(-1), `${url}/2-3/files`);
  assert.deepEqual([file.hash, file.algorithm, file.size], ["abcd", "sha256", 0]);
  await load(data.versions[1].version);
  assert.equal(requests.at(-1), `${url}/files`);
  for (let i = 0; i < 6; i++) await load(String(i));
  await load(data.latest);
  await load("2+linux");
  await load(data.latest);
  await load(data.versions[1].version);
  assert.deepEqual(requests.slice(9), [`${url}/2%2Blinux/files`, `${url}/files`]);
});

test("a reopened file list revalidates after its short reuse window", async (ctx) => {
  let now = 0, size = 2;
  ctx.mock.method(performance, "now", () => now);
  ctx.mock.method(globalThis, "fetch", async url => Response.json(url.endsWith("/releases")
    ? { latest: "1", versions: [{ version: "1" }] }
    : { files: [{ name: "demo-1.zip", href: "/packages/demo-1.zip", size }] }));
  const { loadFiles } = await loadReleases("demo");
  const { signal } = new AbortController();
  assert.equal((await loadFiles("1", signal))[0].size, 2);
  size = 3;
  now = 31000;
  assert.equal((await loadFiles("1", signal))[0].size, 3);
});

test("an aborted or failed file request can be retried", async (ctx) => {
  let tries = 0;
  ctx.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/releases")) return Response.json({ latest: "1", versions: [{ version: "1", files: 1 }] });
    if (++tries === 2) return new Response(null, { status: 503 });
    return Response.json({ files: [{ href: "/packages/demo.zip", name: "demo.zip", size: tries }] });
  });
  const data = await loadReleases("demo");
  const control = new AbortController();
  const loading = data.loadFiles("1", control.signal);
  control.abort();
  await assert.rejects(loading, { name: "AbortError" });
  const { signal } = new AbortController();
  await assert.rejects(data.loadFiles("1", signal));
  assert.equal((await data.loadFiles("1", signal))[0].size, 3);
});

test("retry a busy index once, without retrying missing or forbidden releases", async (ctx) => {
  const { errorKey } = await import("../src/lib/api.js");
  const statuses = [503, 503, 404, 403, 401];
  ctx.mock.method(globalThis, "fetch", async () => new Response(null, {
    status: statuses.shift(), headers: { "Retry-After": "1" },
  }));
  for (const key of ["refreshing", "missingRelease", "forbidden", "signInToSee"]) {
    await assert.rejects(loadReleases("demo"), error => errorKey(error) === key);
  }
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
  assert.equal(versionLabel("其他文件"), "其他檔案");
  speak("en");
  assert.equal(t("files", 1), "1 file");
  assert.equal(t("files", 0), "0 files");
  assert.equal(versionLabel("其他文件"), "Other files");
  assert.equal(t("copiedWhat", t("copyCommand")), "Copy command: copied");
});
