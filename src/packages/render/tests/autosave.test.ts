// Answering in the report saves on its own and updates the page in place: the served script, run against a fake page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { editBundle } from "../../bundler/bundle.ts";
import { PROMPTS, QUESTIONS } from "../../content/sheet.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import { fakePage, load, settle } from "../../testkit/dom.ts";
import { pageUpdate, render, type View } from "../render.ts";
import { start as startServed } from "../served.ts";

const view = (auto: Record<string, [string | null, string]>, overrides = {}): View => {
  const rows = buildRows(QUESTIONS, auto as never, overrides, {});
  return { rows, summary: summarise(rows, 5), basics: [], customer: "Acme", prompts: PROMPTS, edit: { overrides, counts: true } };
};

async function served(replies: (() => unknown)[] = []) {
  const posted: Record<string, unknown>[] = [];
  const update = pageUpdate(view({ "1.7": ["Yes", ""] }, { "1.7": { answer: "Yes", source: "provided" } }));
  const page = fakePage({ fetch: async (_url: string, sent: { body: string }) => {
    posted.push(JSON.parse(sent.body));
    const reply = replies.shift() ?? (() => ({ ok: true, message: "Saved.", update }));
    return { json: async () => reply() };
  } });
  page.byId("served").dataset.folder = "Acme";
  load(startServed, page.globals);
  return { ...page, posted };
}

test("the report has no Save button; reset is hidden until there is something to reset", () => {
  const html = render({ ...view({ "1.7": ["No", ""] }), served: { folder: "Acme", script: "" } });
  assert.ok(!html.includes("type='submit'"));
  assert.match(html, /<button type='button' data-reset hidden>Reset to automatic<\/button>/);
  assert.ok(html.includes("data-answered hidden"));
  assert.ok(html.includes("[hidden]{display:none!important}"), "a chip styles its own display, so hidden has to win");
});

test("an update carries the new numbers and each question's state, never the forms", () => {
  const update = pageUpdate(view({ "1.7": ["Yes", ""] }));
  assert.ok(update.sections.overview.includes("Code Trust Score"));
  assert.match(update.items["1.7"].chip, />Yes</);
  assert.equal(update.items["1.7"].answered, true);
  assert.equal(update.items["2.8"].answered, false);
  assert.ok(!JSON.stringify([update.sections, update.heads, update.items]).includes("<form"));
});

test("a choice saves at once and the page is updated in place", async () => {
  const page = await served();
  const q = page.form("1.7");
  q.control("answer").value = "Yes";
  page.fire("change", q.control("answer"));
  assert.equal(q.status(), "Saving…");
  await settle();
  assert.deepEqual(page.posted, [{ folder: "Acme", ref: "1.7", reset: false, answer: "Yes", notes: "" }]);
  assert.equal(q.status(), "Saved");
  assert.match(page.byId("overview").outerHTML, /Code Trust Score/);
  assert.match(page.byId("q-1.7").querySelector("[data-chip]").innerHTML, />Yes</);
  assert.equal(page.byId("q-1.7").querySelector("[data-answered]").hidden, false);
  assert.equal(q.reset.hidden, true, "the reset button belongs to the item on the page");
  assert.equal(page.byId("q-1.7").querySelector("[data-reset]").hidden, false);
  for (const id of ["findings", "discuss"]) assert.equal(page.byId(id).outerHTML, "", `${id} is never redrawn`);
  assert.deepEqual(page.reloads, []);
});

test("a note saves after a pause in typing, and leaving the field does not save it again", async () => {
  const page = await served();
  const q = page.form("1.7");
  for (const typed of ["by", "by a bot"]) {
    q.control("notes").value = typed;
    page.fire("input", q.control("notes"));
  }
  await settle(100);
  assert.equal(page.posted.length, 0);
  await settle(700);
  page.fire("change", q.control("notes"));
  await settle();
  assert.deepEqual(page.posted.map((p) => p.notes), ["by a bot"]);
});

test("a failed save says so and can be retried", async () => {
  const page = await served([() => ({ error: "The tool is no longer running." })]);
  const q = page.form("1.7");
  q.control("answer").value = "No";
  page.fire("change", q.control("answer"));
  await settle();
  assert.deepEqual([q.status(), q.retry.hidden], ["Not saved,", false]);
  assert.equal(q.element.querySelector(".err").textContent, "The tool is no longer running.");
  page.fire("click", q.retry);
  await settle();
  assert.deepEqual([page.posted.length, q.status(), q.retry.hidden], [2, "Saved", true]);
});

test("reset clears the controls and asks for the automatic answer", async () => {
  const page = await served();
  const q = page.form("1.2", ["count", "answer", "notes"]);
  q.control("count").value = "40";
  page.fire("click", q.reset);
  await settle();
  assert.deepEqual(page.posted, [{ folder: "Acme", ref: "1.2", reset: true }]);
  assert.equal(q.control("count").value, "");
});

test("the bundled script does the same", async () => {
  const posted: unknown[] = [];
  const page = fakePage({ fetch: async (_url: string, sent: { body: string }) => (posted.push(JSON.parse(sent.body)), { json: async () => ({}) }) });
  page.byId("served").dataset.folder = "Acme";
  runInNewContext(editBundle(), page.globals);
  const q = page.form("1.7");
  page.fire("change", q.control("answer"));
  await settle();
  assert.equal(posted.length, 1);
});
