import test from "node:test";
import assert from "node:assert/strict";
import { directoryRows } from "../src/lib/directory.js";

test("name order indexes the entire ranked search without reversing shared results", () => {
  const entries = Object.freeze([{ name: "app" }, { name: "apple" }, { name: "an-app" }]);
  const asc = directoryRows(entries, new Map(), { key: "name", way: 1 });
  const desc = directoryRows(entries, new Map(), { key: "name", way: -1 });
  assert.equal(asc(0).name, "app");
  assert.equal(desc(0).name, "an-app");
  assert.equal(desc(2).name, "app");
});

test("metadata order includes zero, breaks ties by package name and keeps missing values last", () => {
  const entries = Object.freeze(["empty", "z", "a", "zero"].map((name) => ({ name })));
  const projects = new Map([["z", { size: 4 }], ["a", { size: 4 }], ["zero", { size: 0 }]]);
  const names = (way) => {
    const row = directoryRows(entries, projects, { key: "size", way });
    return entries.map((_, i) => row(i).name);
  };
  assert.deepEqual(names(1), ["zero", "a", "z", "empty"]);
  assert.deepEqual(names(-1), ["a", "z", "zero", "empty"]);
});
