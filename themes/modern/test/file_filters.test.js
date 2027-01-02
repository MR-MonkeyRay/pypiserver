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
  assert.equal(fileTags(files[0]).platforms[0].architecture, "x86_64");
  assert.deepEqual(filterFiles(files, { name: "CP311", format: "wheel", os: "Linux", architecture: "x86_64", python: "cp311" }), [files[0]]);
  assert.deepEqual(filterFiles(files, { python: "py3" }), [files[1]]);
  assert.deepEqual(filterFiles(files, { os: "macOS", architecture: "arm64" }), [files[3]]);
  assert.deepEqual(filterFiles(files, { architecture: "x86" }), [files[4]]);
  assert.deepEqual(filterFiles(files, { format: "source" }), [files[2]]);
  assert.deepEqual(filterFiles(files, { format: "other" }), [files[5]]);
});

test("a platform tag must match both the selected OS and architecture", () => {
  const mixed = [{ name: "demo-1-cp313-cp313-win_amd64.macosx_11_0_arm64.whl" }];
  assert.deepEqual(filterFiles(mixed, { os: "Windows", architecture: "arm64" }), []);
  for (const tag of ["android_24_arm64_v8a", "ios_13_0_arm64_iphoneos"]) {
    const mobile = [{ name: `demo-1-cp313-cp313-${tag}.whl` }];
    assert.deepEqual(filterFiles(mobile, { architecture: "arm64" }), mobile);
  }
});

test("ABI and Linux variants match compressed tags, without mixing architectures", () => {
  const mixed = { name: "demo-1-cp313-abi3.cp313t-musllinux_1_2_aarch64.manylinux_2_17_x86_64.whl" };
  const list = [mixed, ...files];
  assert.deepEqual(filterFiles(list, { abi: "cp313t", platform: "musllinux_1_2" }), [mixed]);
  assert.deepEqual(filterFiles(list, { abi: "abi3", platform: "manylinux_2_17", architecture: "arm64" }), []);
  assert.deepEqual(filterFiles(list, { platform: "manylinux2014", universal: true }), [files[0], files[1]]);
  assert.deepEqual(filterFiles(list, { os: "Windows", universal: true, abi: "cp311" }), [files[4]]);
});
