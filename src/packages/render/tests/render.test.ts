// Port of tests/test_dashboard.py and the page assertions of test_report.py and test_empty_org.py.
import assert from "node:assert/strict";
import { test } from "node:test";

import { basics, buildTables, facts } from "../../checks/facts.ts";
import { Review } from "../../checks/review.ts";
import { collectionTime } from "../../compat/time.ts";
import { ADVICE_TEXT } from "../../content/texts.ts";
import { QUESTIONS } from "../../content/sheet.ts";
import { parseAdvice } from "../../scoring/advice.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import { acme, data, emptyOrg, gate } from "../../testkit/fixtures.ts";
import { markup } from "../../testkit/html.ts";
import { md, render } from "../render.ts";

const rowsOf = (auto: any = {}, manual: any = {}, advice: any = {}, why?: any, titles?: any) =>
  buildRows(QUESTIONS, auto, manual, advice, why, titles);
const page = (rows: any, over: any = {}) => render({ rows, summary: summarise(rows), basics: [], customer: "Plain", ...over });
const rowsFor = (d: any, advice: any = {}) => rowsOf(new Review(QUESTIONS, d).run(), {}, advice);

function acmePage() {
  const d = acme();
  const rows = rowsFor(d, { "1.7": "Fail the build.\n\nSee: [Quality gates](https://docs.sonarsource.com/sonarqube-server/q)" });
  const summary = summarise(rows);
  const tables = buildTables(d, collectionTime(d.collectedAt));
  return { rows, summary, html: render({ rows, summary, basics: basics(d), customer: "Acme", tables, facts: facts(d), generated: "2025-06-30" }) };
}

test("key sections are present", () => {
  const html = markup(acmePage().html);
  for (const anchor of ["overview", "maturity", "domains", "plan", "findings", "discuss", "tables", "basics"]) assert.ok(html.includes(`id='${anchor}'`), anchor);
  for (const text of ["Still to answer", "Action plan", "Maturity level", "Needs attention", "Download findings (CSV)", "Download full results (JSON)",
    "@media print", "<title>Code Trust Review – Acme</title>", "<h1>Code Trust Review</h1>", "Code Trust Score", "Question to raise", "Why it matters"]) {
    assert.ok(html.includes(text), text);
  }
  for (const text of ["Worth discussing", "API usage", "id='api'", "Platform Assessment", "Platform notes"]) assert.ok(!html.includes(text), text);
});

test("results are embedded as JSON", () => {
  const { html, rows, summary } = acmePage();
  const embedded = JSON.parse(/<script type='application\/json' id='results'>(.*?)<\/script>/s.exec(html)![1]);
  assert.equal(embedded.customer, "Acme");
  assert.equal(embedded.findings.length, rows.length);
  assert.equal(embedded.summary.level, summary.level);
  assert.ok(embedded.actionPlan.length);
});

test("no external resources and only docs links", () => {
  const { html } = acmePage();
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=|<img|@import|url\(http/);
  for (const [, url] of markup(html).matchAll(/\s(?:href|src)=['"]([^'"]+)/g)) {
    assert.ok(url.startsWith("#") || url.startsWith("https://docs.sonarsource.com"), url);
  }
});

test("findings are grouped by domain and filterable; tables are sortable", () => {
  const html = markup(acmePage().html);
  assert.equal(html.split("<details class='dom'").length - 1, 8);
  for (const f of ["all", "attn", "pass"]) assert.ok(html.includes(`data-f='${f}'`));
  assert.match(html, /data-s='(attn|pass)'/);
  assert.equal(html.split("class='sortable'").length - 1, 5);
});

test("every table has one typed filter per column", () => {
  const html = markup(acmePage().html);
  const tables = html.match(/<table.*?<\/table>/gs)!;
  assert.equal(tables.length, 5);
  for (const t of tables) {
    const heads = [...t.matchAll(/<th\b([^>]*)>/g)].map((m) => m[1]);
    const row = /<tr class='colfilters'>(.*?)<\/tr>/s.exec(t)![1];
    const cells = [...row.matchAll(/<td>(.*?)<\/td>/gs)].map((m) => m[1]);
    assert.equal(cells.length, heads.length);
    heads.forEach((head, i) => {
      const kind = /data-type='(text|choice|num)'/.exec(head)![1];
      assert.equal(cells[i].match(/<(?:input|select)\b/g)!.length, 1);
      assert.equal(cells[i].startsWith("<select"), kind === "choice");
      assert.match(cells[i], /aria-label='Filter [^']+ by [^']+'/);
    });
  }
  assert.equal(html.split("Clear filters</button>").length - 1, 5);
  assert.ok(html.includes("24 of 24 rows"));
  const select = html.split("aria-label='Filter Projects by Gate result'")[1].split("</select>")[0];
  assert.deepEqual([...select.matchAll(/<option value='([^']*)'>/g)].map((m) => m[1]), ["", "Failed", "Passed"]);
  assert.match(html.split("@media print{")[1].split("</style>")[0], /\.colfilters\{display:none!important\}/);
});

test("tables: projects largest first, stale flagged, gates and profiles listed", () => {
  const d = acme();
  const t = buildTables(d, collectionTime(d.collectedAt));
  assert.equal(t.projects.length, 24);
  assert.ok(t.projects.some((p) => p.stale));
  assert.equal(t.projects[0].loc, Math.max(...t.projects.map((p) => p.loc)));
  assert.deepEqual(t.gates.map((g) => g.name).sort(), ["Sonar way", "Strict"]);
  assert.ok(t.projects.some((p) => p.gate === "Failed"));
  assert.equal(t.profiles[0].language, "java");
});

test("a built-in unused gate is neutral; used or custom ones keep their status", () => {
  const d = acme();
  d.gates = [gate("Sonar way", { isDefault: true, isBuiltIn: true, caycStatus: "compliant", projects: null }),
    gate("Sonar way for Agentic AI", { isBuiltIn: true, caycStatus: "non-compliant", projects: [] }),
    gate("Used built-in", { isBuiltIn: true, caycStatus: "non-compliant", projects: ["a"] }),
    gate("Mine", { caycStatus: "non-compliant", projects: [] })];
  const t = Object.fromEntries(buildTables(d, collectionTime(d.collectedAt)).gates.map((g) => [g.name, g.cayc]));
  assert.deepEqual(t, { "Sonar way": "compliant", "Sonar way for Agentic AI": "built-in, unused", "Used built-in": "non-compliant", Mine: "non-compliant" });
});

test("a domain with nothing scorable is shown as not scored", () => {
  const html = page(rowsOf({ "1.1": ["Yes", ""] }));
  assert.ok(html.includes("Not scored"));
  assert.ok(html.includes("0 of 6 questions scored"));
});

test("the dashboard names the blocker with evidence and the fix", () => {
  const html = page(rowsOf({ "1.4": ["Yes", ""], "1.7": ["No", "0/3 projects wait for the gate"] }, {}, { "1.7": "Fail the build." }));
  for (const text of ["Maturity level 3", "To reach level 4", "0/3 projects wait for the gate", "Fail the build."]) assert.ok(html.includes(text), text);
});

test("an answer cannot break out of the pill class", () => {
  const rows = rowsOf();
  rows[0].answer = '"><img src=x>' as "Yes"; // not an answer: a hand-made row
  assert.ok(!markup(page(rows)).includes("<img"));
});

test("findings carry evidence, notes and advice, escaped", () => {
  const rows = rowsOf({ "1.2": ["No", "3 users"] }, { "1.2": { notes: "<b>call</b>" } }, { "1.2": "Onboard teams." });
  const html = page(rows, { basics: [["Instance", "<here>"]], customer: "A&B" });
  for (const text of ["3 users", "&lt;b&gt;call&lt;/b&gt;", "<p>Onboard teams.</p>", "A&amp;B", "&lt;here&gt;"]) assert.ok(html.includes(text), text);
});

test("markdown: links, bullets, bold, code, and markup is escaped", () => {
  assert.equal(md("[note] see [docs](https://example.com/a)"), '<p>[note] see <a href="https://example.com/a" target="_blank" rel="noopener">docs</a></p>');
  assert.equal(md("Do **this**\nnow:\n- run `x`\n* stop"), "<p>Do <strong>this</strong> now:</p><ul><li>run <code>x</code></li><li>stop</li></ul>");
  assert.equal(md("<script>alert(1)</script>"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
});

test("no stray control characters in CSS content", () => {
  const html = page(rowsOf());
  assert.ok(html.includes('content:"\\25B8"'));
  assert.ok(html.includes('content:"\\25BE"'));
  assert.deepEqual([...html].filter((c) => c < " " && !"\n\r\t".includes(c)), []);
});

test("every question has a neutral why and a title, shown on the Still to answer card", () => {
  const { why, titles } = parseAdvice(ADVICE_TEXT);
  for (const [ref] of QUESTIONS) assert.ok(why[ref] && titles[ref], ref);
  assert.ok(!why["1.2"].includes("Many accounts have not signed in"));
  const rows = rowsOf({ "1.2": [null, "too few accounts to judge"] }, {}, { "1.2": "Many accounts have not signed in recently." }, why, titles);
  const r = rows.find((x) => x.ref === "1.2")!;
  assert.deepEqual([r.status, r.advice, r.title], ["unanswered", "", "Adoption by developers"]);
  const html = markup(page(rows));
  const card = html.slice(html.indexOf("id='discuss'"));
  assert.ok(card.includes("<span class='ref'>1.2</span> Adoption by developers <span class='src'>1. Preliminary Questions</span>"));
  assert.ok(!card.split("Adoption by developers")[1].split("</div>")[0].includes("have not signed in recently"));
});

test("an empty organisation reads as provisional before anything else", () => {
  const d = emptyOrg();
  const rows = buildRows(QUESTIONS, new Review(QUESTIONS, d).run(), {}, {});
  const s = summarise(rows, facts(d).analysed);
  assert.equal(s.rating, "Provisional");
  const html = markup(render({ rows, summary: s, basics: [], customer: "Empty", facts: facts(d) }));
  assert.ok(html.includes("provisional"));
  assert.ok(html.indexOf("Analysis has not started") < html.indexOf("Maturity level"));
});

test("old calls without extras still render", () => {
  assert.ok(page(rowsOf(), { basics: basics(data()) }).includes("Plain"));
});
