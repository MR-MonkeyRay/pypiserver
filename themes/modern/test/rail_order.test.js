import test from "node:test";
import assert from "node:assert/strict";

globalThis.location = new URL("https://repo.test/");
const { buildSearchIndex, groupByInitial, searchIndexed } = await import("../src/lib/site.js");

test("ranked filtering and direction changes leave the shared alphabetical groups intact", () => {
  const index = buildSearchIndex(["App", "9App", "abc", "Zapp", "app_one", "api", "2app"]);
  const names = groups => groups.flatMap(([, items]) => items.map(item => item.name));
  const all = groupByInitial(index);
  const hits = searchIndexed(index, "app");
  const filtered = groupByInitial(hits, false);
  assert.deepEqual(names(filtered), ["2app", "9App", "App", "app_one", "Zapp"]);
  assert.deepEqual(names(groupByInitial(hits, true)), names(filtered).reverse());
  assert.deepEqual(hits.map(item => item.name), ["App", "app_one", "9App", "Zapp", "2app"]);
  assert.deepEqual(names(all), ["2app", "9App", "abc", "api", "App", "app_one", "Zapp"]);
  const pin = searchIndexed(index, "app", "1.0");
  assert.deepEqual(names(groupByInitial(pin, false)), ["App"]);
});
