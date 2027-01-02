import test from "node:test";
import assert from "node:assert/strict";

globalThis.location = new URL("https://repo.test/mount/simple/other/");
globalThis.document = { body: { dataset: { project: "other" } } };
const { buildSearchIndex, pageOf, parseSearch, searchIndexed } = await import("../src/lib/site.js");
const index = buildSearchIndex(["x-demo-lib", "demo-lib-extra", "demo-lib"]);
function links(text) {
  const { key, version } = parseSearch(text);
  return searchIndexed(index, key, version).map(entry => pageOf(entry.name, entry.version));
}
const path = "https://repo.test/mount/simple/";

test("pins and complete wheel names target the exact project and retain the release key", () => {
  assert.deepEqual(links(" Demo.Lib == 2!1.2+cpu "), [`${path}demo-lib/#%3D%3D2!1.2%2Bcpu`]);
  assert.notDeepEqual(links("demo-lib==1.0-3"), links("demo_lib-1.0-3-py3-none-any.whl"));
  assert.deepEqual(links("demo_lib-2.1rc1-3b-cp311-cp311-manylinux_2_28_x86_64.whl"), [`${path}demo-lib/#2.1rc1-3b`]);
  assert.deepEqual(links("demo-lib-1.0.0-py3-none-any.whl"), [`${path}demo-lib/#1.0.0`]);
  assert.deepEqual(links("Demo_Lib-1+abc-py2.py3-none-any.whl"), [`${path}demo-lib/#1%2Babc`]);
  assert.deepEqual(links("x-demo==1"), []);
  assert.deepEqual(links("demo_lib-1-py3-any.whl"), []);
  assert.deepEqual(links("demo_lib==1/other"), []);
});

test("ordinary names retain exact, prefix and substring ranking without a stale version", () => {
  assert.deepEqual(links("demo_lib"), ["demo-lib", "demo-lib-extra", "x-demo-lib"].map(name => `${path}${name}/`));
});
