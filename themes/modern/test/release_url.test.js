import test from "node:test";
import assert from "node:assert/strict";
import { parseHash, publicUrl, releaseHash } from "../src/lib/release_url.js";

const base = "https://user:secret@repo.test/p/simple/demo/?auth=key#2";

test("share the exact subdirectory and digest but never credentials or query strings", () => {
  assert.equal(publicUrl("../../packages/sub/demo%2B2.whl?token=x#sha256=abcd", base).href,
    "https://repo.test/p/packages/sub/demo%2B2.whl#sha256=abcd");
  assert.equal(publicUrl("/file#token=private", base).href, "https://repo.test/file");
});

test("history preserves local version suffixes and filters without forwarding unrelated keys", () => {
  const filters = { name: "A + # & ?", abi: "cp313t", universal: true, platform: "manylinux2014" };
  const version = "2.0+local";
  const hash = "#" + releaseHash(version, { ...filters, token: "private" });
  assert.ok(!hash.includes("private"));
  assert.deepEqual(parseHash(hash), { version, filters });
  assert.deepEqual(parseHash("#" + releaseHash("", filters)), { version: "", filters });
  assert.deepEqual(parseHash("#3.2"), { version: "3.2", filters: {} });
  assert.equal(parseHash("#%zz").version, null);
});
