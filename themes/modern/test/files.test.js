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
    const { best, rows, columns } = files.arrange(versions.get("1.0"));
    assert.equal(rows[0].kind, `macOS ${label}`);
    assert.equal(best.abi, "cp313");
    assert.deepEqual(columns.map(({ name }) => name), ["3", "3.8 / 3.9", "3.9", "3.11 / 3.12+", "3.13", "3.13t", "4.0"]);
  }
});
