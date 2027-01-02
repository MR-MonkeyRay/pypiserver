import test from "node:test";
import assert from "node:assert/strict";
import { directoryPage, directoryUrl } from "../src/lib/directory.js";

test("page requests clamp to the last page after filtering and reject fractional or invalid pages", () => {
  assert.equal(directoryPage("3", 201), 3);
  assert.equal(directoryPage("3", 200), 2);
  assert.equal(directoryPage("3", 0), 1);
  for (const page of ["", "2.5", "nan", "-1", "0", "Infinity"]) {
    assert.equal(directoryPage(page, 1000), 1);
  }
});

test("directory navigation round-trips version searches without dropping unrelated URL state", () => {
  const url = directoryUrl("https://example.org/path/?lang=en&page=5#main-content", " a==2+abc ", 2);
  assert.equal(url.searchParams.get("q"), "a==2+abc");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(directoryUrl(url, "", 1).href, "https://example.org/path/?lang=en#main-content");
});
