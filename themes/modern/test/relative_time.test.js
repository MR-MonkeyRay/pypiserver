import test from "node:test";
import assert from "node:assert/strict";
import { relativeTime } from "../src/lib/relative_time.js";

test("relative timestamps respect locale, elapsed units and clock skew", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const format = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" });
    assert.equal(relativeTime(format, -59), format.format(-59, "second"));
    assert.equal(relativeTime(format, -30 * 86400), format.format(-1, "month"));
    assert.equal(relativeTime(format, -7199), format.format(-1, "hour"));
    assert.equal(relativeTime(format, -172800), format.format(-2, "day"));
    assert.equal(relativeTime(format, 90), format.format(1, "minute"));
  }
});
