import test from "node:test";
import assert from "node:assert/strict";
import { directoryRows } from "../src/lib/directory.js";

test("the public index URL never includes browser credentials, search or fragment", async () => {
  globalThis.location = new URL("https://user:pass@repo.test:8080/my%20repo/?q=demo#x");
  const { simple, home } = await import("../src/lib/site.js");
  assert.equal(simple, "https://repo.test:8080/my%20repo/simple/");
  assert.equal(home, "https://repo.test:8080/my%20repo/");
});

test("recently updated keeps unavailable file times last", () => {
  const entries = ["missing", "old", "new"].map(name => ({ name }));
  const projects = new Map([["old", { time: "2025-01-01T00:00:00Z" }], ["new", { time: "2025-02-01T00:00:00Z" }]]);
  const row = directoryRows(entries, projects, { key: "time", way: -1 });
  assert.deepEqual(entries.map((_, i) => row(i).name), ["new", "old", "missing"]);
});
