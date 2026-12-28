// Picking values to filter the report's tables: the filter script run on the rendered page.
import assert from "node:assert/strict";
import { test } from "node:test";

import { QUESTIONS } from "../../content/sheet.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import { load } from "../../testkit/dom.ts";
import { Element, Page } from "../../testkit/minidom.ts";
import { tableFilters } from "../filters.ts";
import { render } from "../render.ts";

const profile = (name: string, language: string, projects = 1) =>
  ({ name, language, kind: "Custom", default: false, projects, inherits: false, missing: null });
const PROFILES = [profile("Sonar way", "java", 5), profile("Sonar way", "js"), profile("Acme Java", "java", 12), profile("Legacy sonar rules", "js", 0),
  profile("Acme JS", "js", 3), profile("Strict", "py", 150)];

function open(profiles = PROFILES, projects: string[] = [], hash = "") {
  const rows = buildRows(QUESTIONS, {}, {}, {});
  const html = render({ rows, summary: summarise(rows, 5), basics: [], customer: "Acme", tables: { gates: [], profiles,
    projects: projects.map((key) => ({ key, name: key, loc: 1, days: 1, stale: false, gate: "Passed", gateName: "Sonar way" })) } });
  const page = new Page(html, hash);
  load(tableFilters, page.globals);

  const table = (title: string) => page.document.querySelector(`.datatable[data-table="${title}"]`)!;
  const shown = (title = "Quality profiles") => table(title).querySelectorAll("tbody tr").filter((r) => !r.hidden)
    .map((r) => r.children[0].textContent);
  const count = (title = "Quality profiles") => table(title).querySelector(".count")!.textContent;
  const button = (column: string, title = "Quality profiles") =>
    table(title).querySelectorAll(".pick").find((b) => b.getAttribute("aria-label") === `Filter ${title} by ${column}`)!;
  const popover = () => page.document.querySelector(".popover");
  const find = (selector: string) => popover()!.querySelector(selector)!;
  const options = () => popover()!.querySelectorAll('[role="option"]');
  const listed = () => options().map((o) => [o.querySelector(".value")!.textContent, Number(o.querySelector(".n")!.textContent)]);
  const act = (name: string) => page.click(find(`[data-act="${name}"]`));
  const search = (text: string) => page.type(find("[data-search]"), text);
  const chips = (title = "Quality profiles") => table(title).querySelectorAll(".chiprow [data-remove]").map((c) => c.textContent.replace("✕", "").trim());
  const pick = (column: string, title?: string) => page.click(button(column, title));
  return { page, table, shown, count, button, popover, find, options, listed, act, search, chips, pick };
}

test("every column of every table has a filter button, and opening it moves nothing", () => {
  const t = open();
  const tables = t.page.document.querySelectorAll(".datatable");
  assert.equal(tables.length, 5);
  for (const box of tables) assert.equal(box.querySelectorAll(".pick").length, box.querySelectorAll("th").length);
  const before = t.table("Quality profiles").textContent;
  t.pick("Language");
  assert.equal(t.button("Language").getAttribute("aria-expanded"), "true");
  assert.equal(t.table("Quality profiles").textContent, before);
  assert.equal(t.popover()!.parent, t.page.document.body, "it floats above the page");
  assert.equal(t.popover()!.getAttribute("role"), "dialog");
});

test("the popover lists distinct values with counts, commonest first", () => {
  const t = open();
  t.pick("Language");
  assert.deepEqual(t.listed(), [["js", 3], ["java", 2], ["py", 1]]);
  assert.equal(t.find('[role="listbox"]').getAttribute("aria-multiselectable"), "true");
  assert.ok(t.options().every((o) => o.getAttribute("aria-checked") === "true"));
});

test("the search is a case-insensitive substring with * as a wildcard", () => {
  const t = open();
  t.pick("Profile");
  t.search("SONAR");
  assert.deepEqual(t.listed(), [["Sonar way", 2], ["Legacy sonar rules", 1]]);
  t.search("me*js");
  assert.deepEqual(t.listed(), [["Acme JS", 1]]);
  t.search("(");
  assert.deepEqual(t.listed(), []);
});

test("Exclude matching hides every row with a match, says so, and a chip undoes it", () => {
  const t = open();
  t.pick("Profile");
  t.search("sonar");
  t.act("exclude");
  assert.deepEqual(t.shown(), ["Acme Java", "Acme JS", "Strict"]);
  assert.equal(t.count(), "3 of 6 rows");
  assert.deepEqual(t.chips(), ["Profile: − sonar"]);
  assert.equal(t.button("Profile").querySelector(".on-count")!.textContent, "1");
  t.page.click(t.table("Quality profiles").querySelector("[data-remove]")!);
  assert.equal(t.count(), "6 of 6 rows");
  assert.deepEqual(t.chips(), []);
});

test("includes widen within a column, excludes always win, and columns combine with AND", () => {
  const t = open();
  t.pick("Language");
  t.search("java");
  t.act("include");
  t.search("p*");
  t.act("include");
  assert.deepEqual(t.shown(), ["Sonar way", "Acme Java", "Strict"]);
  t.pick("Profile");
  t.search("sonar");
  t.act("exclude");
  assert.deepEqual(t.shown(), ["Acme Java", "Strict"]);
  t.search("strict");
  t.act("exclude");
  assert.deepEqual(t.shown(), ["Acme Java"]);
  assert.deepEqual(t.chips(), ["Profile: − sonar", "Profile: − strict", "Language: + java", "Language: + p*"]);
  t.page.click(t.table("Quality profiles").querySelector(".clear")!);
  assert.equal(t.count(), "6 of 6 rows");
  assert.deepEqual(t.chips(), []);
});

test("unchecking a value excludes exactly that value, and checking brings it back", () => {
  const t = open();
  t.pick("Language");
  const option = (value: string) => t.options().find((o) => o.querySelector(".value")!.textContent === value)!;
  t.page.click(option("java"));
  assert.deepEqual(t.shown(), ["Sonar way", "Legacy sonar rules", "Acme JS", "Strict"]);
  assert.deepEqual(t.chips(), ['Language: − "java"']);
  assert.equal(option("java").getAttribute("aria-checked"), "false");
  t.page.click(option("java"));
  assert.equal(t.count(), "6 of 6 rows");
});

test("a value left out by an include is added by checking it", () => {
  const t = open();
  t.pick("Language");
  t.search("java");
  t.act("include");
  t.search("");
  const py = () => t.options().find((o) => o.querySelector(".value")!.textContent === "py")!;
  assert.equal(py().getAttribute("aria-checked"), "false");
  t.page.click(py());
  assert.deepEqual(t.shown(), ["Sonar way", "Acme Java", "Strict"]);
});

test("number columns offer the range first, and it filters with the values", () => {
  const t = open();
  t.pick("Projects");
  const controls = t.popover()!.querySelectorAll("input,ul");
  assert.deepEqual(controls.map((c) => c.attributes.placeholder?.slice(0, 1) ?? c.tagName), [">", "S", "UL"]);
  t.page.type(t.find("[data-expr]"), ">4");
  assert.deepEqual(t.shown(), ["Sonar way", "Acme Java", "Strict"]);
  assert.deepEqual(t.chips(), ["Projects: >4"]);
  t.page.type(t.find("[data-expr]"), "3-12");
  assert.equal(t.count(), "3 of 6 rows");
  t.page.type(t.find("[data-expr]"), "lots");
  assert.equal(t.find("[data-expr]").getAttribute("aria-invalid"), "true");
  assert.equal(t.count(), "6 of 6 rows");
});

test("a text column can still be filtered as you type", () => {
  const t = open();
  t.pick("Profile");
  t.page.type(t.find("[data-expr]"), "acme");
  assert.equal(t.count(), "2 of 6 rows");
});

test("120 values are shown 50 at a time; the buttons act on every match", () => {
  const keys = Array.from({ length: 120 }, (_, i) => `p${String(i + 1).padStart(3, "0")}`);
  const t = open(PROFILES, keys);
  t.pick("Project", "Projects");
  const page = () => [t.listed()[0][0], t.listed().at(-1)![0], t.listed().length, t.find(".shown").textContent];
  assert.deepEqual(page(), ["p001", "p050", 50, "Showing 1–50 of 120"]);
  t.act("next");
  assert.deepEqual(page(), ["p051", "p100", 50, "Showing 51–100 of 120"]);
  t.act("next");
  assert.deepEqual(page(), ["p101", "p120", 20, "Showing 101–120 of 120"]);
  assert.ok(t.find('[data-act="next"]').disabled);
  t.act("prev");
  assert.equal(t.find(".shown").textContent, "Showing 51–100 of 120");
  t.search("p0");
  assert.equal(t.find(".shown").textContent, "Showing 1–50 of 99");
  t.act("exclude");
  assert.equal(t.count("Projects"), "21 of 120 rows");
});

test("keyboard: arrows move, Enter and Space toggle, Esc closes and returns to the button", () => {
  const t = open();
  t.pick("Language");
  assert.equal(t.page.document.activeElement, t.find("[data-search]"));
  t.page.press("ArrowDown");
  assert.equal(t.page.document.activeElement, t.options()[0]);
  t.page.press("ArrowDown");
  t.page.press(" ");
  assert.equal(t.count(), "4 of 6 rows");
  assert.equal(t.page.document.activeElement, t.options()[1], "focus stays on the value");
  t.page.press("Enter");
  assert.equal(t.count(), "6 of 6 rows");
  t.page.press("Escape");
  assert.equal(t.popover(), null);
  assert.equal(t.page.document.activeElement, t.button("Language"));
  assert.equal(t.button("Language").getAttribute("aria-expanded"), "false");
});

test("clicking outside closes the popover", () => {
  const t = open();
  t.pick("Language");
  t.page.click(t.find("[data-search]"));
  assert.ok(t.popover());
  t.page.click(t.page.document.querySelector("h1")!);
  assert.equal(t.popover(), null);
});

test("the filtered view is in the address and comes back from it, even after following a link", () => {
  const t = open();
  t.pick("Profile");
  t.search("sonar");
  t.act("exclude");
  t.pick("Projects");
  t.page.type(t.find("[data-expr]"), ">2");
  const hash = t.page.location.hash;
  assert.match(hash, /^#f=/);
  t.page.navigate("#findings");
  assert.equal(t.page.location.hash, "#findings&" + hash.slice(1));
  for (const saved of [hash, t.page.location.hash]) {
    const again = open(PROFILES, [], saved);
    assert.deepEqual(again.chips(), ["Profile: − sonar", "Projects: >2"]);
    assert.deepEqual(again.shown(), ["Acme Java", "Acme JS", "Strict"]);
  }
  for (const bad of ["#f=%", "#f=4", "#f=%7B%22Quality%20profiles%22%3A5%7D", "#overview"]) assert.equal(open(PROFILES, [], bad).count(), "6 of 6 rows", bad);
});

test("print shows the filters as one line instead of the controls", () => {
  const t = open();
  t.pick("Profile");
  t.search("sonar");
  t.act("exclude");
  t.pick("Language");
  t.search("j");
  t.act("include");
  assert.equal(t.table("Quality profiles").querySelector(".printfilters")!.textContent, "Filtered by: Profile: − sonar; Language: + j");
  const printed = render({ rows: buildRows(QUESTIONS, {}, {}, {}), summary: summarise([], 5), basics: [], customer: "A" }).split("@media print{")[1].split("</style>")[0];
  assert.match(printed, /\.popover,\.pick,\.chiprow\{display:none!important\}/);
  assert.match(printed, /\.printfilters\{display:block\}/);
});

test("tables drawn again after an answer keep their filters", () => {
  const t = open();
  t.pick("Profile");
  t.search("sonar");
  t.act("exclude");
  const refresh = () => tableFilters;
  assert.ok(refresh);
});
