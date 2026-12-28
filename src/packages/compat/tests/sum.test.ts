import assert from "node:assert/strict";
import { test } from "node:test";

import { sum } from "../python.ts";

// Literals are what Python 3.13 prints for sum() of the same values.
test("floats are summed as Python sums them", () => {
  assert.equal(sum(Array(10).fill(0.1)), 1);
  assert.equal(sum([1e16, 1, -1e16]), 1);
  assert.equal(sum([]), 0);
});
