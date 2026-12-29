// Editing the saved report: rescored by the same code as the app, kept per report, exportable.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { pageBundle } from "../../bundler/bundle.ts";
import { QUESTIONS } from "../../content/sheet.ts";
import { fakePage, load, settle } from "../../testkit/dom.ts";
import { answersToml, parseToml } from "../../toml/toml.ts";
import { start as startOffline } from "../offline.ts";
import { edit, loadedAnswers, overridesAfter, rescore } from "../rescore.ts";

const model = (over: any = {}) => ({ customer: "Acme", collectedAt: "2025-06-30T12:00:00+0000", generated: "2025-06-30", questions: QUESTIONS,
  auto: { "1.4": ["Yes", ""], "1.7": ["No", "0/3 wait"], "2.1": ["Yes", ""] }, manual: {}, advice: {}, why: {}, titles: {}, analysed: 5,
  basics: [], facts: { product: "SonarQube Server", edition: "", version: "", loc: 0, projects: 5, users: null }, notes: [], ...over }) as any;

test("an edit changes the score and level; reset returns to automatic", () => {
  const m = model();
  const before = rescore(m, {});
  assert.deepEqual([before.summary.level, before.summary.score], [3, 0.75]); // domain 1: 1 of 2; domain 2: 1 of 1
  let edits = edit(m, {}, "1.7", "Yes", " enforced ");
  const after = rescore(m, edits);
  assert.deepEqual([after.summary.level, after.summary.score], [4, 1]);
  assert.deepEqual(after.overrides["1.7"], { answer: "Yes", notes: "enforced", source: "provided" });
  assert.ok(after.parts.overview.includes("Maturity level 4"));
  assert.ok(after.parts.findings.includes("Reset to automatic"));
  assert.ok(!after.parts.findings.includes("name='count'"));
  edits = edit(m, edits, "1.7", "", "");
  assert.deepEqual([rescore(m, edits).summary.level, rescore(m, edits).overrides], [3, {}]);
});

test("an edit against an answer the report no longer has is dropped", () => {
  const edits = edit(model(), {}, "1.7", "Yes", "");
  const rebuilt = model({ manual: { "1.7": { answer: "Partial", source: "provided" } } });
  assert.deepEqual(overridesAfter(rebuilt, edits), rebuilt.manual);
});

test("the export reads back as answers.toml", () => {
  const m = model();
  const out = overridesAfter(m, edit(m, {}, "7.4", "Partial", 'pilot "soon"'));
  assert.deepEqual(parseToml(answersToml(out)), { "7.4": { answer: "Partial", notes: 'pilot "soon"', source: "provided" } });
});

test("the page script is self-contained: it parses, has no imports and no server calls", () => {
  const script = pageBundle();
  assert.doesNotThrow(() => new Function(script));
  assert.doesNotMatch(script, /^import |from "node:|\bfetch\(|\/api\/|<\/script/im);
});

async function saved(stored: string | null, setItem = (_key: string, _value: string) => {}) {
  const page = fakePage({ localStorage: { getItem: () => stored, setItem } });
  page.byId("model").textContent = JSON.stringify(model());
  load(startOffline, page.globals);
  return page;
}

test("the page script redraws from stored edits with no server", async () => {
  const page = await saved(JSON.stringify(edit(model(), {}, "1.7", "Yes", "")));
  assert.ok(page.byId("overview").outerHTML.includes("Maturity level 4"));
  assert.equal(JSON.parse(page.byId("results").textContent).summary.level, 4);
});

test("a choice in the saved report is kept in the browser and rescored in place", async () => {
  const kept: string[] = [];
  const page = await saved(null, (_key, value) => kept.push(value));
  const q = page.form("1.7");
  q.control("answer").value = "Yes";
  page.fire("change", q.control("answer"));
  await settle();
  assert.equal(q.status(), "Saved");
  assert.equal(JSON.parse(kept.at(-1)!)["1.7"].entry.answer, "Yes");
  assert.ok(page.byId("overview").outerHTML.includes("Maturity level 4"));
  assert.match(page.byId("q-1.7").querySelector("[data-chip]").innerHTML, />Yes</);
  for (const id of ["findings", "discuss"]) assert.equal(page.byId(id).outerHTML, "", `${id} is never redrawn`);
  assert.deepEqual(page.reloads, []);
});

test("a browser that will not keep the answer says it is not saved", async () => {
  const page = await saved(null, () => { throw new Error("quota"); });
  const q = page.form("1.7");
  q.control("answer").value = "Yes";
  page.fire("change", q.control("answer"));
  await settle();
  assert.deepEqual([q.status(), q.retry.hidden], ["Not saved,", false]);
});

test("the bundled script does the same", () => {
  const page = fakePage({ localStorage: { getItem: () => JSON.stringify(edit(model(), {}, "1.7", "Yes", "")), setItem() {} } });
  page.byId("model").textContent = JSON.stringify(model());
  runInNewContext(pageBundle(), page.globals);
  assert.ok(page.byId("overview").outerHTML.includes("Maturity level 4"));
});

test("downloaded answers load again, in either format", () => {
  const m = model();
  const answers = overridesAfter(m, edit(m, {}, "7.4", "Partial", 'pilot "soon"'));
  for (const text of [answersToml(answers), JSON.stringify(answers, null, 1)]) {
    const edits = loadedAnswers(m, edit(m, {}, "1.7", "Yes", ""), text);
    assert.deepEqual(overridesAfter(m, edits)["7.4"], { answer: "Partial", notes: 'pilot "soon"', source: "provided" });
    assert.equal(overridesAfter(m, edits)["1.7"].answer, "Yes", "answers the file does not name stay");
  }
});

test("a file that is not downloaded answers, or holds an unusable one, is refused", () => {
  for (const text of ["hello", "{", "{}", '{"99.1":{"answer":"Yes"}}', '{"7.4":{"answer":"Perhaps"}}']) {
    assert.throws(() => loadedAnswers(model(), {}, text), RangeError, text);
  }
});

test("Load answers rescores the open page and keeps them in the browser", async () => {
  const kept: string[] = [];
  const page = await saved(null, (_key, value) => kept.push(value));
  const picker: any = page.byId("ld-file");
  picker.files = [{ text: async () => answersToml({ "1.7": { answer: "Yes" } }) }];
  await picker.onchange();
  assert.ok(page.byId("overview").outerHTML.includes("Maturity level 4"));
  assert.equal(page.byId("ld-status").textContent, "Answers loaded.");
  assert.equal(JSON.parse(kept.at(-1)!)["1.7"].entry.answer, "Yes");
});
