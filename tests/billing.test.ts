import { test } from "node:test";
import assert from "node:assert/strict";
import {
  timeTotal,
  splitTotal,
  validatePaid,
  monthBounds,
} from "../lib/billing";
test("time charges rounded-up per-minute blocks", () => {
  assert.equal(timeTotal(1, 300), 5);
  assert.equal(timeTotal(60, 300), 5);
  assert.equal(timeTotal(61, 300), 10);
  assert.equal(timeTotal(3600, 300), 300);
  assert.equal(timeTotal(0, 300), 0);
});
test("split assigns remainder and conserves every rupee", () => {
  assert.deepEqual(splitTotal(101, 3), [34, 34, 33]);
  assert.deepEqual(splitTotal(1, 4), [1, 0, 0, 0]);
});
test("guest credit, overpayment and negative payment are rejected", () => {
  assert.throws(() => validatePaid(100, 0, false));
  assert.throws(() => validatePaid(100, 101, true));
  assert.throws(() => validatePaid(100, -1, true));
  assert.doesNotThrow(() => validatePaid(100, 20, true));
  assert.doesNotThrow(() => validatePaid(100, 100, false));
});
test("month range uses India midnight including year and leap rollover", () => {
  assert.deepEqual(monthBounds("2026-12"), [
    "2026-11-30T18:30:00.000Z",
    "2026-12-31T18:30:00.000Z",
  ]);
  assert.deepEqual(monthBounds("2024-02"), [
    "2024-01-31T18:30:00.000Z",
    "2024-02-29T18:30:00.000Z",
  ]);
  assert.throws(() => monthBounds("2026-13"));
});

test("fractional seconds do not get rounded twice", () => {
  assert.equal(timeTotal(14.1, 300), 5);
});

test("club tariffs continue in per-minute steps", () => {
  for (const [seconds, total] of [
    [0, 0],
    [1, 5],
    [60, 5],
    [61, 10],
    [3600, 300],
  ])
    assert.equal(timeTotal(seconds, 300), total);
});
