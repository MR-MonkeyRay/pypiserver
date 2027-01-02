import test from "node:test";
import assert from "node:assert/strict";
import { publicUrl } from "../src/lib/release_url.js";

const base = "https://user:secret@repo.test/p/simple/demo/?auth=key#2";

test("share the exact subdirectory and digest but never credentials or query strings", () => {
  assert.equal(publicUrl("../../packages/sub/demo%2B2.whl?token=x#sha256=abcd", base).href,
    "https://repo.test/p/packages/sub/demo%2B2.whl#sha256=abcd");
  assert.equal(publicUrl("/file#token=private", base).href, "https://repo.test/file");
});
