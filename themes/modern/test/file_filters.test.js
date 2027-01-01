import test from "node:test";
import assert from "node:assert/strict";
import { filterFiles, fileTags } from "../src/lib/file_filters.js";

const files = [
  { name: "demo-1-2-cp311-cp311-manylinux_2_17_x86_64.manylinux2014_x86_64.whl" },
  { name: "demo-1-py2.py3-none-any.whl" },
  { name: "demo-1.tar.gz" },
  { name: "demo-1-cp311-cp311-macosx_11_0_universal2.whl" },
  { name: "demo-1-cp311-cp311-win32.whl" },
  { name: "demo-1.tar.gz.asc" },
];

test("match compressed platform and python tags on JSON filenames", () => {
  assert.deepEqual(fileTags(files[0]).architecture, ["x86_64"]);
  assert.deepEqual(filterFiles(files, { name: "CP311", format: "wheel", os: "Linux", architecture: "x86_64", python: "cp311" }), [files[0]]);
  assert.deepEqual(filterFiles(files, { python: "py3" }), [files[1]]);
  assert.deepEqual(filterFiles(files, { os: "macOS", architecture: "arm64" }), [files[3]]);
  assert.deepEqual(filterFiles(files, { architecture: "x86" }), [files[4]]);
  assert.deepEqual(filterFiles(files, { format: "source" }), [files[2]]);
  assert.deepEqual(filterFiles(files, { format: "other" }), [files[5]]);
});
