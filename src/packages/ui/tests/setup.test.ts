// The setup page's Additional details save on their own: the page's script, run against a fake page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { fakePage, FakeElement, settle } from "../../testkit/dom.ts";
import { SETUP_PAGE } from "../server.ts";

function setup(drafts: Record<string, unknown> = {}, reply: () => unknown = () => ({ ok: true })) {
  const posted: unknown[] = [];
  const page = fakePage({ history: { replaceState() {} }, fetch: async (url: string, sent?: { body: string }) => {
    if (sent) posted.push([url, JSON.parse(sent.body)]);
    const answer = url === "/api/draft" ? (sent ? reply() : { answers: drafts })
      : url === "/api/reviews" ? { reviews: [] } : { state: "idle", stages: [] };
    return { json: async () => answer };
  } });
  const control = (kind: "q" | "note", ref: string) => {
    const element = page.globals.document.querySelector(`[data-${kind}="${ref}"]`);
    element.dataset[kind] = ref;
    return element;
  };
  const state = (ref: string) => page.globals.document.querySelector(`[data-state="${ref}"]`).textContent;
  runInNewContext(/<script>(.*)<\/script>/s.exec(SETUP_PAGE)![1], page.globals);
  return { ...page, posted, control, state };
}

test("each question has a place for its status and no Save button", () => {
  assert.ok(SETUP_PAGE.includes('data-state="2.8"'));
  assert.ok(!/>Save</.test(SETUP_PAGE));
});

test("a choice saves at once, a note after a pause, and nothing reloads", async () => {
  const page = setup();
  page.control("q", "2.8").value = "Yes";
  page.fire("change", page.control("q", "2.8"));
  await settle();
  assert.deepEqual(page.posted, [["/api/draft", { ref: "2.8", answer: "Yes", notes: "" }]]);
  assert.equal(page.state("2.8"), "Saved");
  page.control("note", "2.8").value = "platform team";
  page.fire("input", page.control("note", "2.8"));
  await settle(100);
  assert.equal(page.posted.length, 1);
  await settle(700);
  page.fire("change", page.control("note", "2.8"));
  await settle();
  assert.equal(page.posted.length, 2);
  assert.deepEqual(page.reloads, []);
});

test("Enter in a note saves it and does not start the review", async () => {
  const page = setup();
  let stopped = false;
  page.control("note", "2.8").value = "x";
  page.fire("keydown", page.control("note", "2.8"), { key: "Enter", preventDefault: () => (stopped = true) });
  await settle();
  assert.deepEqual([stopped, page.posted.length], [true, 1]);
});

test("a failed save says so and can be retried", async () => {
  const replies = [{ error: "The tool is no longer running." }, { ok: true }];
  const page = setup({}, () => replies.shift());
  page.control("q", "2.8").value = "No";
  page.fire("change", page.control("q", "2.8"));
  await settle();
  assert.equal(page.state("2.8"), "Not saved,");
  const retry = Object.assign(new FakeElement(), { dataset: { retry: "2.8" } });
  page.fire("click", retry);
  await settle();
  assert.equal(page.state("2.8"), "Saved");
});

test("a note holding the token is never sent", async () => {
  const page = setup();
  page.byId("token").value = "squ_abc";
  page.control("note", "2.8").value = "token squ_abc";
  page.fire("change", page.control("note", "2.8"));
  await settle();
  assert.deepEqual([page.posted, page.state("2.8")], [[], "Not saved,"]);
});

test("answers kept from before the page was loaded again are filled in", async () => {
  const page = setup({ "2.8": { answer: "Partial", notes: "some" } });
  await settle();
  assert.deepEqual([page.control("q", "2.8").value, page.control("note", "2.8").value], ["Partial", "some"]);
});
