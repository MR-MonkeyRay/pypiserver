import test from "node:test";
import assert from "node:assert/strict";
import { installProblem } from "../src/lib/install.js";

test("never offer an unpinned command for an unavailable release", () => {
  assert.equal(installProblem({ status: "yanked", unavailable: true }), "releaseYanked");
  assert.equal(installProblem({ unavailable: true }), "signatureOnly");
  for (const release of ["", "1 && echo", null]) assert.equal(installProblem({ release }), "noInstall");
  assert.equal(installProblem(), "noInstall");
  assert.equal(installProblem({ release: "1!2.0rc1+local", status: "prerelease" }), "");
});
