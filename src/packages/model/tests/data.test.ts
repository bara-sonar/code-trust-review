import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewData } from "../data.ts";

test("collected data is accepted, with unreadable parts as null", () => {
  const collected = { url: "x", projects: null, alm: null, sample: [], settings: {} };
  assert.deepEqual(reviewData(collected), collected);
});

test("a part with the wrong shape is named", () => {
  assert.throws(() => reviewData([]), /not a review/);
  assert.throws(() => reviewData({ projects: {} }), /"projects" should be a list/);
  assert.throws(() => reviewData({ measures: "x" }), /"measures" should be an object/);
});
