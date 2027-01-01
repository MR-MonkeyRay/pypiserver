import test from "node:test";
import assert from "node:assert/strict";

globalThis.document = { cookie: "", documentElement: {}, body: { dataset: { project: "demo" } }, createElement: () => ({}) };
globalThis.location = new URL("http://localhost/simple/demo/");
Object.defineProperty(globalThis, "navigator", { value: { languages: ["en"], platform: "MacIntel" } });

const files = await import("../src/lib/files.js");
const { language } = await import("../src/lib/i18n.js");
const link = (textContent) => ({ textContent, href: `http://localhost/packages/${textContent}`, hash: "" });

test("stable recognizes PEP 440 pre-releases and local versions", () => {
  for (const version of ["1.0a1", "1.0-alpha.1", "1.0.0-alpha.1", "1.0-dev1", "1.0.dev1", "1.0c1", "1.0_rc1", "1.0preview1", "1.0rc1-2", "1.0a1.post1"]) {
    assert.equal(files.stable(version), false, version);
  }
  for (const version of ["1.0", "2026.1.0+2026a1", "1!2.0", "1.0.post1", "3.1.1-2"]) {
    assert.equal(files.stable(version), true, version);
  }
});

test("typical ignores signatures but keeps an all-signature version usable", () => {
  assert.equal(files.typical(["x-1.whl.asc", "x-1.tar.gz", "x-1.whl"]), "x-1.tar.gz");
  assert.equal(files.typical(["x-1.WHL.ASC"]), "x-1.WHL.ASC");
  assert.equal(files.typical(["x-1.WHL.ASC", "x-1.tar.gz", "x-1-py3-none-any.WHL"]), "x-1-py3-none-any.WHL");
});

test("signatures stay with their archives but never displace installable builds", () => {
  const wheel = "demo-3.1.1-2-py3-none-any.whl", source = "demo-3.1.1.tar.gz";
  const versions = files.readVersions([source + ".asc", source, wheel + ".ASC", wheel].map(link));
  assert.deepEqual([...versions.keys()], ["3.1.1-2", "3.1.1"]);
  assert.deepEqual(versions.get("3.1.1").map((file) => file.kind), ["source", "other"]);
  const [file, signature] = versions.get("3.1.1-2");
  assert.equal(file.name, wheel);
  assert.equal(file.release, "3.1.1");
  assert.equal(signature.kind, "other");
  assert.equal(signature.about, "Digital signature");
  assert.equal(signature.release, "3.1.1");
});

test("platform labels and recommendations follow language without changing release keys", () => {
  const builds = ["cp40-cp40", "py38.py39-none", "py39-none", "cp311.cp312-abi3", "cp313-cp313t", "py3-none", "cp313-cp313"]
    .map((tags) => link(`demo-1.0-${tags}-macosx_11_0_arm64.whl`));
  for (const [locale, label, other, universal] of [
    ["zh-CN", "Apple 芯片", "其他文件", "任意平台，Python 2 和 3"],
    ["zh-TW", "Apple 晶片", "其他檔案", "任意平台，Python 2 和 3"],
    ["en", "Apple silicon", "Other files", "Any platform, Python 2 and 3"],
  ]) {
    language.value = locale;
    const versions = files.readVersions([...builds, link("demo-2-py2.py3-none-any.whl"), link("demo.zip")]);
    assert.equal(files.versionLabel("其他文件"), other);
    assert.equal(versions.get("其他文件")[0].version, "其他文件");
    assert.equal(versions.get("2")[0].about, universal);
    const wheels = versions.get("1.0");
    const target = { platform: "macos", arch: "arm64", python: "3.13" };
    const { best, rows, columns } = files.arrange(wheels, files.recommend(wheels, target));
    assert.equal(rows[0].kind, `macOS ${label}`);
    assert.equal(best.abi, "cp313");
    assert.deepEqual(columns.map(({ name }) => name), ["3", "3.8 / 3.9", "3.9", "3.11 / 3.12+", "3.13", "3.13t", "4.0"]);
  }
});

const wheels = (...tags) => files.readVersions(tags.map((tag) => link(`demo-1-${tag}.whl`))).get("1");
const win = { platform: "windows", arch: "x86_64", python: "3.11" };

test("recommendations never infer a target from the browser or from a lone wheel", () => {
  const candidates = wheels("cp311-cp311-macosx_11_0_arm64");
  const mac = { platform: "macos", arch: "arm64", python: "3.11" };
  for (const target of [{}, win, { ...mac, python: "" }, { ...mac, arch: "" }, { ...mac, platform: "" }, { ...mac, python: "3.12" }]) {
    assert.equal(files.recommend(candidates, target), null);
  }
  assert.equal(files.recommend(candidates, mac), candidates[0]);
});

test("generic wheels outrank native builds only when their tags and Python requirement match", () => {
  const candidates = wheels("cp311-cp311-win_amd64", "py2-none-any", "py2.py3-none-any", "py312-none-any");
  assert.equal(files.recommend(candidates, {}).py, "py2.py3");
  assert.equal(files.recommend(candidates.slice().reverse(), win, ">=3.9, <4").py, "py2.py3");
  for (const range of [">=3.12", "<3.11", "!=3.11.*", "~=3.10.0", ">=3.11.4"]) {
    assert.equal(files.recommend(candidates, win, range), null, range);
  }
  const narrow = wheels("cp311-cp311-win_amd64", "py310.py311-none-any");
  assert.equal(files.recommend(narrow, {}), null);
  assert.equal(files.recommend(narrow.slice().reverse(), win).plat, "any");
  assert.equal(files.recommend(wheels("py312-none-any", "cp311-cp311-win_amd64"), win).plat, "win_amd64");
});

test("standard CPython ranks an exact ABI above abi3 and rejects other ABIs", () => {
  const choose = (...pairs) => files.recommend(wheels(...pairs.map((pair) => `${pair}-win_amd64`)), win);
  assert.equal(choose("cp39-abi3", "cp311-cp311").py, "cp311");
  assert.equal(choose("cp312-abi3", "cp38.cp39-abi3").py, "cp38.cp39");
  assert.equal(choose("cp312-abi3", "cp310-cp310", "cp311-cp312", "pp311-pypy311_pp73", "py311-abi3"), null);
  assert.equal(files.recommend(wheels("cp313-cp313t-win_amd64", "cp313t-cp313t-win_amd64"), { ...win, python: "3.13" }), null);
  assert.equal(files.recommend(wheels("cp311-none-any"), {}), null);
});

test("matching respects libc, CPU and compressed platform tags", () => {
  const match = (platform, arch, tag) => !!files.recommend(wheels(`cp311-cp311-${tag}`), { ...win, platform, arch });
  assert.ok(match("linux", "arm64", "manylinux2014_aarch64.manylinux_2_17_aarch64"));
  assert.ok(match("linux", "x86_64", "manylinux_2_28_x86_64"));
  assert.ok(match("musllinux", "x86_64", "musllinux_1_2_x86_64"));
  assert.ok(!match("musllinux", "x86_64", "manylinux2014_x86_64"));
  assert.ok(!match("linux", "x86_64", "musllinux_1_2_x86_64"));
  assert.ok(!match("linux", "x86_64", "manylinux_2_17_aarch64"));
  assert.ok(match("windows", "x86", "win32"));
  assert.ok(!match("windows", "x86_64", "win_arm64"));
  for (const arch of ["arm64", "x86_64"]) {
    assert.ok(match("macos", arch, "macosx_10_9_universal2"));
    assert.equal(match("macos", arch, "macosx_11_0_arm64"), arch === "arm64");
    assert.equal(match("macos", arch, "macosx_10_9_x86_64"), arch === "x86_64");
  }
});

test("the recommended row stays visible without dropping other builds", () => {
  const candidates = wheels(...["win_amd64", "win_arm64", "macosx_11_0_arm64", "musllinux_1_2_x86_64", "manylinux_2_17_x86_64", "win32", "android_24_x86", "macosx_10_9_x86_64", "manylinux_2_17_aarch64"].map((tag) => `cp311-cp311-${tag}`), "py2-none-any");
  const match = files.recommend(candidates, { ...win, platform: "musllinux" });
  const { rows, others } = files.arrange(candidates, match);
  assert.equal(rows[0].files[0], match);
  assert.equal(rows[0].rare, false);
  assert.deepEqual(new Set([...rows.flatMap((row) => row.files), ...others]), new Set(candidates));
});
