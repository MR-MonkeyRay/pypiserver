import test from "node:test";
import assert from "node:assert/strict";

globalThis.document = { cookie: "", documentElement: {}, createElement: () => ({}) };
const { fromRst } = await import("../src/lib/readme.js");
const { language } = await import("../src/lib/i18n.js");

test("fromRst converts normal roles and links", () => {
  assert.equal(fromRst("See `site <https://example.test>`_. :py:class:`Thing`"), "See [site](https://example.test). `Thing`");
});

test("headings, literal blocks, substitutions and localized admonitions", () => {
  assert.equal(fromRst("=====\nTitle\n=====\n|badge|"), "## Title\n");
  assert.equal(fromRst("Example::\n\n    func()\n"), "Example:\n\n```\nfunc()\n```\n");
  assert.equal(fromRst(".. code-block:: python\n   :linenos:\n\n    func()\n"), "\n\n```\nfunc()\n```\n");
  for (const [code, warning, hint] of [["zh-CN", "警告", "提示"], ["zh-TW", "警告", "提示"], ["en", "Warning", "Tip"]]) {
    language.value = code;
    assert.equal(fromRst(".. Warning::\n\n    Text"), `> **${warning}** Text\n`);
    assert.equal(fromRst(".. hint:: Hello"), `> **${hint}** Hello\n`);
  }
});

test("fromRst hostile inputs stay bounded", () => {
  const spaces = " ".repeat(40_000);
  for (const input of [
    ":a".repeat(20_000), ":".repeat(40_000), "`".repeat(40_000), "`x" + spaces + "<",
    "::\n".repeat(13_334), "::\n\n" + spaces, "|\n".repeat(20_000), "|" + spaces,
    "=\n".repeat(20_000), "=".repeat(40_000) + "\nTitle\n==", spaces, "\n".repeat(40_000),
    ".. note::\n" + spaces, ".. code:: python\n" + spaces, ".. image:: x\n" + spaces,
  ]) {
    const start = performance.now();
    fromRst(input);
    assert.ok(performance.now() - start < 50, `slow input: ${input.slice(0, 8)}`);
  }
});
