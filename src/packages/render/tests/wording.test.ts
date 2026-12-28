// The customer fills the review in, so what they are asked speaks to them as "you".
import assert from "node:assert/strict";
import { test } from "node:test";

import { cliBundle } from "../../bundler/bundle.ts";
import { PROMPTS, QUESTIONS } from "../../content/sheet.ts";
import { markup } from "../../testkit/html.ts";
import { render } from "../render.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import { SETUP_PAGE } from "../../ui/server.ts";

const THIRD_PERSON = /\b(they|their|theirs|them|customer|customers)\b/i;
// "their" meaning projects or gates, never the reader.
const ALLOWED = ["only because of their conditions", "with their own"];

const offending = (text: string) => ALLOWED.reduce((t, phrase) => t.replaceAll(phrase, ""), text).split(/[.?!]\s|\n|<[^>]*>/)
  .filter((sentence) => THIRD_PERSON.test(sentence));

test("every question has a phrasing for the reader", () => {
  assert.deepEqual(Object.keys(PROMPTS), QUESTIONS.map((q) => q[0]));
  for (const [ref, , , , flags] of QUESTIONS) {
    const { question, looks } = PROMPTS[ref]!;
    assert.ok(question && looks, ref);
    if (flags.split(" ").includes("R")) assert.match(`${question} ${looks}`, /No is the good answer/, ref);
  }
});

test("no prompt speaks about the reader in the third person", () => {
  assert.deepEqual(Object.values(PROMPTS).flatMap((p) => offending(`${p!.question}\n${p!.looks}`)), []);
});

test("nor does the setup page or the report around the prompts", () => {
  const rows = buildRows(QUESTIONS, { "1.4": ["No", ""] }, {}, {});
  const page = (offline: boolean) => markup(render({ rows, summary: summarise(rows, 5), basics: [], customer: "Acme", prompts: PROMPTS,
    offline, edit: { overrides: {}, counts: true } })).replace(/<style>.*?<\/style>|<script[^>]*>.*?<\/script>/gs, "");
  for (const html of [SETUP_PAGE, page(true), page(false)]) assert.deepEqual(offending(html), []);
});

test("the report asks in the second person and exports the sheet's words", () => {
  const rows = buildRows(QUESTIONS, { "7.1": ["Yes", ""] }, {}, {});
  const html = render({ rows, summary: summarise(rows, 5), basics: [], customer: "Acme", prompts: PROMPTS });
  const shown = markup(html).replace(/<script[^>]*>.*?<\/script>/gs, "");
  assert.ok(shown.includes("Do you use AI in your development process?"));
  assert.ok(!shown.includes("Do they use AI"));
  const exported = JSON.parse(/id='results'>(.*?)<\/script>/s.exec(html)![1]);
  assert.equal(exported.findings.find((f: { ref: string }) => f.ref === "7.1").question, "Do they use AI in their process?");
});
