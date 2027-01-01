import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const welcome = readFileSync(join(root, "welcome.html"), "utf8");
const simple = readFileSync(join(root, "simple.html"), "utf8");

test("compiled templates use --extra-index-url, WCAG AA tokens, selectable language popover, and forbid banned wording", () => {
  for (const [name, html] of [["welcome.html", welcome], ["simple.html", simple]]) {
    assert.ok(html.includes("#1E5AA8") || html.includes("#1e5aa8"), `${name} missing Palette 08 steel-blue accent`);
    assert.ok(html.includes("#FCD34D") || html.includes("#fcd34d"), `${name} missing Palette 08 warm amber-gold`);
    assert.ok(html.includes("#5E6E84") || html.includes("#5e6e84"), `${name} missing WCAG AA light --code-muted`);
    assert.ok(html.includes("#7C8CA3") || html.includes("#7c8ca3"), `${name} missing WCAG AA dark --code-muted`);
    assert.equal(html.includes("--extra-index-url"), name === "simple.html");
    assert.ok(html.includes("site-footer"), `${name} missing bottom site-footer`);
    assert.ok(html.includes("lang-menu"), `${name} missing selectable language menu`);
    assert.ok(html.includes("util-icon-btn"), `${name} missing morphing adaptive theme button`);
    assert.equal(html.includes("global.index-url"), false, `${name} must not guide setting global.index-url`);
    assert.equal(html.includes("--default-index"), false, `${name} must not guide setting --default-index`);
    assert.equal(html.includes('type="search"'), false, `${name} must not use type="search"`);
    assert.equal(html.includes("rail-all-link"), false, `${name} must not render redundant All Packages nav row`);
    for (const banned of ["只读", "Read-only", "read-only", "仅查询", "twine", "源码仓库", "项目主页", "架构文档"]) {
      assert.equal(html.includes(banned), false, `${name} must not contain "${banned}"`);
    }
  }
  assert.equal(simple.match(/\{\{LINKS\}\}/g)?.length, 1);
  assert.ok(welcome.includes('data-copyright="{{COPYRIGHT}}"'));
  assert.ok(simple.includes('data-copyright=""'));
});

test("pre-indexed searchIndexed and linear-scan MarkedName match canonical search semantics", async () => {
  globalThis.document = { body: { dataset: { project: "" } }, documentElement: {}, createElement: () => ({}) };
  globalThis.location = new URL("https://repo.test/simple/");
  const { buildSearchIndex, normal, search, searchIndexed } = await import("../src/lib/site.js");
  const { default: MarkedName } = await import("../src/components/MarkedName.js");

  const sample = ["my-a.b", "a_b_new", "A--B", "other", "z_a.b.c"];
  const idx = buildSearchIndex(sample);
  const w = normal("A.B");
  assert.deepEqual(searchIndexed(idx, w).map((e) => e.name), search(sample, w));

  const [before, mark, after] = MarkedName({ name: "my..A__B-c", key: normal("my..A__B-c"), words: w });
  assert.deepEqual([before, mark.children, after], ["my..", "A__B", "-c"]);
});

test("rail sorts initials and package names without reordering ranked search results", async () => {
  const { buildSearchIndex, groupByInitial, searchIndexed } = await import("../src/lib/site.js");
  const entries = searchIndexed(buildSearchIndex(["alpine", "App", "api", "beta", "3alpha", "2alpha"]), "a");
  const names = entries.map(e => e.name);
  const grouped = (desc) => groupByInitial(entries, desc).map(([letter, group]) => [letter, group.map(e => e.name)]);
  assert.deepEqual(grouped(false), [["0–9", ["2alpha", "3alpha"]], ["A", ["alpine", "api", "App"]], ["B", ["beta"]]]);
  assert.deepEqual(grouped(true), [["B", ["beta"]], ["A", ["App", "api", "alpine"]], ["0–9", ["3alpha", "2alpha"]]]);
  assert.deepEqual(entries.map(e => e.name), names);
});

test("dynamic copyright formatting supports neutral default, custom owner names, and pre-formatted strings", async () => {
  globalThis.document = { body: { dataset: { project: "" } }, documentElement: {}, createElement: () => ({}) };
  globalThis.location = new URL("https://repo.test/simple/");
  const { formatCopyright, resolveFooterConfig } = await import("../src/lib/site.js");
  assert.equal(formatCopyright("", 2027), "© 2027 pypiserver");
  assert.equal(formatCopyright("Custom Studio", 2027), "© 2027 Custom Studio");
  assert.equal(formatCopyright("© 2026-2027 Custom Corp. All rights reserved.", 2027), "© 2026-2027 Custom Corp. All rights reserved.");

  globalThis.PYPISERVER_CONFIG = { copyright: "Internal Infra Team", version: "2.6.0" };
  const resolved = resolveFooterConfig();
  assert.match(resolved.copyrightText, /© \d{4} Internal Infra Team/);
  assert.equal(resolved.versionText, "pypiserver v2.6.0");
  assert.equal(resolved.githubUrl, "https://github.com/pypiserver/pypiserver");
  delete globalThis.PYPISERVER_CONFIG;
});
