import test from "node:test";
import assert from "node:assert/strict";
import { performanceBps } from "../../src/engine/money.js";

test("performance is shown to the nearest hundredth of a percent", () => {
  assert.equal(performanceBps(8, 9, 9500), 8889);
  assert.equal(performanceBps(1, 3, 9500), 3333);
  assert.equal(performanceBps(9, 9, 9500), 10000);
});

test("rounding never hides a miss", () => {
  assert.equal(performanceBps(2, 3, 6667), 6666);
  assert.equal(performanceBps(99999, 100000, 9500), 9999);
  for (let total = 1; total <= 120; total++) {
    for (let good = 0; good <= total; good++) {
      for (const target of [5000, 6667, 8889, 9000, 9500, 9999, 10000]) {
        const shown = performanceBps(good, total, target);
        assert.equal(shown < target, good * 10000 < target * total, `${good} of ${total} against ${target}`);
        assert.ok(Number.isInteger(shown) && Math.abs(shown - (good * 10000) / total) <= 1);
      }
    }
  }
});
