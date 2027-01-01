import test from "node:test";
import assert from "node:assert/strict";
import { createYard } from "../src/lib/yard.js";

test("settled wheels rest against the search field and floor and wake when moved", () => {
  const yard = createYard();
  yard.resize({ width: 400, floor: 320, bar: { left: 20, right: 180, top: 150, height: 44 } });
  const wheel = (id, x) => ({ id, x, y: 20, r: 20, turn: 0, spin: 0, vx: 0, vy: 0 });
  const one = wheel(1, 80), two = wheel(2, 260);
  yard.wheels.push(one, two);
  const settle = () => {
    for (let i = 0; !yard.asleep && i < 1500; i++) yard.tick();
    assert.ok(yard.asleep);
  };
  settle();
  assert.equal(yard.at(80, 130), one);
  assert.equal(yard.at(260, 300), two);
  yard.grab(one, 80, 130);
  yard.drag(260, 120);
  for (let i = 0; i < 120; i++) yard.tick();
  yard.drop();
  settle();
  assert.equal(yard.at(80, 130), undefined);
  assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 38);
  assert.ok(one.y <= 301 && two.y <= 301);
});
