// The single-file HTML dashboard: no external scripts, fonts or images. Pure: the page bundles it to redraw after an edit.
import { commas, escapeHtml as esc, fixed, general, or, str, truthy } from "../../compat/python.ts";
import { actionPlan, headline, LEVELS, manualAnswer, meaning, noteOf, progress, results, type Row, type Summary, type Tally } from "../../scoring/score.ts";
import type { Facts, Note, Tables } from "../../checks/facts.ts";
import type { Override, Overrides, Ref } from "../../model/review.ts";
import { NOTE_HINTS, type Prompts } from "../../scoring/sheet.ts";
import { CSS } from "./css.ts";
import { md } from "./markdown.ts";
import { JS } from "./script.ts";
import { pct, table, type Column } from "./table.ts";

type ShownFacts = Omit<Facts, "analysed"> & Partial<Pick<Facts, "analysed">>;

/** The answer controls. counts: the developer and repository numbers can be changed too (only the app can re-read them). */
export type Editing = { overrides: Overrides; counts: boolean; developers?: number | null; repos?: number | null };

export type View = { rows: Row[]; summary: Summary; basics: [string, string][]; customer: string; facts?: ShownFacts; generated?: string;
  notes?: Note[]; edit?: Editing | null; offline?: boolean; prompts?: Prompts };

/** The question and "what a Yes looks like" as put to the reader; the sheet's words without a phrasing. */
const prompt = (v: View, r: Row) => v.prompts?.[r.ref] ?? r;

const NO_FACTS: ShownFacts = { product: "SonarQube", edition: "", version: "", loc: 0, projects: 0, users: null };
const json = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** Advice as HTML without the trailing 'See:' line (it is shown as a Documentation link). */
const adv = (text: string) => md(text.split("\n").filter((l) => !l.startsWith("See:")).join("\n"));

const docs = (link: string) => ` <a href='${esc(link)}' target='_blank' rel='noopener'>Documentation</a>`;

function chip(r: Row): string {
  const a = r.answer;
  let cls = a === "N/A" ? "NA" : a;
  if (r.reverse && (a === "Yes" || a === "No")) cls = a === "No" ? "good" : "bad";
  return `<span class="chip ${esc(cls ?? "")}">${esc(a ?? "")}</span>`;
}

/** The arc is the health score; the number is the sheet's Code Trust Score. */
const scoreLine = (s: Summary) => `${headline(s)} · level ${s.level}`;

function ring(s: Summary): string {
  const r = 52;
  const c = 2 * 3.14159 * 52;
  const on = (s.score || 0) * c;
  const colour = ({ Strong: "strong", Developing: "dev", Provisional: "na" } as Record<string, string>)[s.rating ?? ""] ?? "weak";
  const total = s.total_score === null ? "n/a" : fixed(s.total_score, 2);
  return `<svg class="ring" viewBox="0 0 132 132" role="img" aria-label="Code Trust Score ${headline(s)}"><circle cx="66" cy="66" r="${r}" fill="none" stroke="var(--line)" stroke-width="12"/>` +
    `<circle cx="66" cy="66" r="${r}" fill="none" stroke="var(--${colour})" stroke-width="12" stroke-dasharray="${fixed(on, 1)} ${fixed(c, 1)}" transform="rotate(-90 66 66)" stroke-linecap="round"/>` +
    `<text x="66" y="70" text-anchor="middle" font-size="26" font-weight="700">${total}</text>` +
    `<text class="m" x="66" y="90" text-anchor="middle" font-size="12">out of ${s.out_of}</text>` +
    (s.rating === "Provisional" ? '<text class="m" x="66" y="104" text-anchor="middle" font-size="11">provisional</text>' : "") + "</svg>";
}

function domainBars(summary: Summary): string {
  const out = [`<svg viewBox="0 0 640 ${40 * summary.domains.size + 8}" width="100%" role="img" aria-label="Score by domain">`];
  [...summary.domains].forEach(([name, dm], i) => {
    const y = 8 + i * 40;
    out.push(`<text x="0" y="${y + 15}">${esc(name)}</text><rect class="track" x="210" y="${y + 3}" width="300" height="16" rx="8"/>`);
    if (dm.score === null) out.push(`<text class="m" x="218" y="${y + 16}" font-size="12">Not scored</text>`);
    else {
      out.push(`<rect class="${dm.rating}" x="210" y="${y + 3}" width="${fixed(Math.max(dm.score * 300, 6), 0)}" height="16" rx="8"/>` +
        `<text x="552" y="${y + 16}" text-anchor="end" font-weight="600">${pct(dm.score)}</text><text class="m" x="560" y="${y + 16}" font-size="12">${dm.rating}</text>`);
    }
    out.push(`<text class="m" x="0" y="${y + 31}" font-size="12">${dm.n} of ${dm.total} questions scored</text>`);
  });
  return out.join("") + "</svg>";
}

/** The sheet's summary: every domain, then every sub-area. */
function scoreTables(summary: Summary): string {
  const cols: Column[] = [["Points earned", "sum", "num"], ["Applicable", "n", "num"], ["Unanswered", "unanswered", "num"], ["Score", "score", "pct"]];
  const tail: Column[] = [["Rating", "rating", "choice"], ["Focus area", "focus", "choice"]];
  const row = (x: Tally, names: Record<string, string>) => ({ ...x, rating: x.rating ?? "not scored", ...names });
  const domains = [...summary.domains].map(([n, dm]) => row(dm, { domain: n }));
  const subs = [...summary.domains].flatMap(([n, dm]) => [...dm.subs].map(([s, x]) => row(x, { domain: n, sub: s })));
  return table("Domain scores", [["Domain", "domain", "text"], ...cols, ["Band (1-5)", "band", "num"], ...tail], domains) +
    table("Sub-area scores", [["Domain", "domain", "choice"], ["Sub-area", "sub", "text"], ...cols, ...tail], subs);
}

const tiles = (items: [string, string][]) =>
  "<div class='facts'>" + items.map(([k, v]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("") + "</div>";

function platformNotes(notes: Note[]): string {
  if (!notes.length) return "";
  return "<div class='card platform'><h3>Platform notes</h3>" + notes.map((n) =>
    `<p><strong>${esc(n.title)}.</strong> ${esc(n.text)}${docs(n.link)}</p>`).join("") + "</div>";
}

function overview(v: View, facts: ShownFacts): string {
  const s = v.summary;
  const next = v.rows.find((r) => r.ref === s.blocked?.ref);
  const asked = next ? { ...s, blocked: { ...s.blocked!, question: prompt(v, next).question } } : s;
  const lines = meaning(asked).filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join("");
  const about: [string, string][] = [["Product", `${facts.product}` + (facts.edition ? ` ${facts.edition}` : "")],
    ["Version", str(or(facts.version, facts.product.endsWith("Cloud") ? "Always current" : "unknown"))],
    ["Lines of code", commas(facts.loc)], ["Projects", commas(facts.projects)],
    ["User accounts", facts.users === null ? "unknown" : commas(facts.users)]];
  const badge = `<span class='badge'>Maturity level ${s.level} · ${esc(s.level_name)}</span>`;
  const means = `<ul class='means'>${lines}</ul>`;
  return "<section id='overview'><div class='card hero'><div class='headline' data-score='" + esc(scoreLine(s)) + "'>" + ring(s) + "<b>Code Trust Score</b></div><div>" +
    (s.provisional ? means + badge : badge + means) + "</div></div>" +
    `<p class='progress'><strong>${esc(progress(s))}</strong></p>` +
    tiles([["Health score", pct(s.score)], ["Points earned", general(s.points)], ["Questions applicable", String(s.applicable)],
      [`Unanswered (out of ${s.total})`, String(s.unanswered)]]) +
    tiles(about) + platformNotes(v.notes ?? []) + "</section>";
}

function header(v: View): string {
  const collected = str(Object.fromEntries(v.basics).Collected ?? "");
  return `<header><h1>Code Trust Review</h1><p class='lead'>${esc(v.customer)}` +
    (collected ? ` · data collected ${esc(collected.slice(0, 10))}` : "") + "</p></header>";
}

function maturity(v: View): string {
  const s = v.summary;
  const steps = Object.entries(LEVELS).map(([key, name]) => {
    const lv = Number(key);
    return `<div class='step ${lv < s.level ? "done" : lv === s.level ? "now" : "todo"}'><b>Level ${lv}</b>${esc(name)}` +
      `${lv === s.level ? " (you are here)" : ""}</div>`;
  }).join("");
  const b = s.blocked;
  let box: string;
  if (!b) box = "<div class='card blocker'><b>All maturity checks passed.</b> Keep the evidence below healthy and review it each quarter.</div>";
  else {
    const ev = esc(b.evidence) || "This could not be assessed from the API.";
    const todo = b.advice ? adv(b.advice) : "<p class='note'>Confirm the current practice with your team, then close the gap.</p>";
    box = `<div class='card blocker'><div class='why'>To reach level ${b.gate} (${esc(LEVELS[b.gate!] ?? "")})</div>` +
      `<h3>${esc(b.ref)} ${esc(v.prompts?.[b.ref]?.question ?? b.question)}</h3><p class='ev'><strong>What we saw:</strong> ${ev}</p>` +
      `<div class='adv'><strong>What to do:</strong>${todo}</div></div>`;
  }
  return "<section id='maturity'><h2>Maturity</h2><p class='lead'>Level 2 is the starting point. Each next level needs one check to pass, in order: " +
    "automated analysis in CI (level 3), a gate that enforces it (level 4), and clear ownership of gates and profiles (level 5).</p>" +
    `<div class='ladder'>${steps}</div>${box}</section>`;
}

const domainsSection = (s: Summary) =>
  `<section id='domains'><h2>Score by domain</h2><p class='lead'>Domain score = points earned / questions applicable. Strong is 80% or more, Developing 50% or more, otherwise Weak; below 60% is a focus area. The Code Trust Score is the sum of the domain scores.</p><div class='card'>${domainBars(s)}</div>${scoreTables(s)}</section>`;

function planSection(v: View, plan: ReturnType<typeof actionPlan>): string {
  if (!plan.length) return "<section id='plan'><h2>Action plan</h2><p class='lead'>Nothing scored below full marks.</p></section>";
  const out = plan.map((a) => `<li><div class='card'><div class='why'>${esc(a.reason)}</div><h3>${esc(v.prompts?.[a.ref]?.question ?? a.title)}</h3>` +
    `<p class='ev'>${esc(a.evidence)}</p>` + (a.advice ? `<div class='adv'>${adv(a.advice)}</div>` : "") +
    `<div>${a.link ? docs(a.link) : ""}</div></div></li>`).join("");
  return "<section id='plan'><h2>Action plan</h2><p class='lead'>The most useful changes first: maturity blockers, then weak areas, then the biggest gaps.</p><ol class='plan'>" +
    out + "</ol></section>";
}

// The parts of one question that an answer can change. Shared by the page and by the update after an edit.
const answered = (r: Row) => r.status !== "unanswered";
const attention = (r: Row) => (r.status === "scored" && r.score! < 1 ? "attn" : "pass");
const shownChip = (r: Row) => (r.answer ? chip(r) : "<span class='chip NA'>Blank</span>");
const evidenceLine = (r: Row) => [r.evidence, r.notes].filter(Boolean).map((x) => esc(x)).join(" · ");
const seenLine = (r: Row) => (esc(r.evidence) || "Nothing in the configuration points either way.") + (r.notes ? " · " + esc(r.notes) : "");
const adviceBlock = (r: Row) =>
  r.advice ? `<details><summary>What to do</summary><div class='adv'>${adv(r.advice)}${r.link ? docs(r.link) : ""}</div></details>` : "";
const domainHead = (dm: Tally) =>
  (dm.score !== null ? `<span class='chip ${dm.rating}'>${dm.rating} ${pct(dm.score)}</span>` : "<span class='chip NA'>Not scored</span>") +
  `<span class='src'>${dm.n} of ${dm.total} scored</span>`;

/** The developer or repository number behind a question, when this report can change it. */
function countOf(ref: string, edit: Editing): number | null | undefined {
  if (!edit.counts || (ref !== "1.2" && ref !== "1.3")) return null;
  return ref === "1.2" ? edit.developers : edit.repos;
}

const resettable = (ref: Ref, edit: Editing) => truthy(or(edit.overrides[ref], {})) || truthy(countOf(ref, edit));

/** The answer controls of one question. There is no Save button: answering saves. */
function editor(r: Row, edit: Editing | null | undefined, discuss: boolean): string {
  if (!edit) return "";
  const ref = r.ref;
  const entry = (or(edit.overrides[ref], {}) ?? {}) as Override;
  const current = manualAnswer(ref, entry.answer);
  const options = ["Yes", "Partial", "No", "N/A"].map((o) => `<option${o === current ? " selected" : ""}>${o}</option>`).join("");
  const control = `<select name='answer' aria-label='Answer to ${ref}'><option value=''>${discuss ? "Blank" : "Automatic"}</option>${options}</select>`;
  let count = "";
  if (edit.counts && (ref === "1.2" || ref === "1.3")) {
    const label = ref === "1.2" ? "Number of developers" : "Number of repositories";
    count = `<label>${label} <input name='count' inputmode='numeric' value='${esc(String(countOf(ref, edit) || ""))}'></label>`;
  }
  const form = `<form class='edit' data-ref='${ref}'>${count}${control}` +
    `<input name='notes' maxlength='500' placeholder='${esc(NOTE_HINTS[ref] ?? "Note (optional)")}' value='${esc(noteOf(entry))}' aria-label='Note for ${ref}'>` +
    "<span class='save' role='status'><span data-save></span> <button type='button' data-retry hidden>retry</button></span>" +
    `<button type='button' data-reset${resettable(ref, edit) ? "" : " hidden"}>Reset to automatic</button><span class='err bad' role='alert'></span></form>`;
  if (discuss) return `<div class='noprint'>${form}</div>`;
  return `<details class='noprint'><summary class='correct'>Correct this answer</summary>${form}</details>`;
}

function findingsSection(v: View): string {
  const o = ["<section id='findings'><h2>Findings by domain</h2><p class='lead'>Every answered question. Source: <em>auto</em> is read directly, " +
    "<em>heuristic</em> is inferred, <em>provided</em> is what you told us, <em>override</em> was set by hand in answers.toml.</p>" +
    "<div class='toolbar filters noprint'><button class='on' data-f='all'>All</button><button data-f='attn'>Needs attention</button><button data-f='pass'>Passed</button></div>"];
  for (const [name, dm] of v.summary.domains) {
    const mine = v.rows.filter((r) => r.domain === name && answered(r));
    o.push(`<details class='dom' open><summary>${esc(name)} <span class='head' data-head='${esc(name)}'>${domainHead(dm)}</span></summary><div class='body'>`);
    if (!mine.length) o.push("<p class='note'>No question in this domain is answered yet. See Still to answer.</p>");
    for (const r of mine) {
      const gate = r.gate ? ` <span class='src'>maturity check for level ${r.gate}</span>` : "";
      const body = `<p class='looks'><strong>What a Yes looks like:</strong> ${esc(prompt(v, r).looks)}</p>` +
        `<p class='ev' data-evidence>${evidenceLine(r)}</p><div data-advice>${adviceBlock(r)}</div>` + editor(r, v.edit, false);
      o.push(`<article class='f' id='q-${r.ref}' data-s='${attention(r)}'><h3><span data-chip>${chip(r)}</span><span><span class='ref'>${esc(r.ref)}</span> ${esc(prompt(v, r).question)}</span>` +
        `<span class='src' data-source>${esc(r.source)}</span>${gate}</h3>${body}</article>`);
    }
    o.push("</div></details>");
  }
  return o.join("") + "</section>";
}

function discussSection(v: View): string {
  const items = v.rows.filter((r) => !answered(r));
  const o = ["<section id='discuss'><h2>Still to answer</h2><p class='lead'>Blank questions are not part of the score, and the score is final only when none are left. " +
    "The SonarQube API cannot answer these honestly: these are questions for your team and your Sonar advisor.</p>"];
  for (const r of items) {
    o.push(`<div class='card disc' id='q-${r.ref}'><h3><span class='ref'>${esc(r.ref)}</span> ${esc(r.title === r.question ? prompt(v, r).question : r.title)} <span class='src'>${esc(r.domain)}</span> ` +
      `<span class='chip good' data-answered hidden>Answered</span></h3><dl><dt>Question to raise</dt><dd>${esc(prompt(v, r).question)}</dd>` +
      `<dt>What a Yes looks like</dt><dd>${esc(prompt(v, r).looks)}</dd>` +
      `<dt>What we saw</dt><dd data-seen>${seenLine(r)}</dd>` +
      `<dt>Why it matters</dt><dd class='adv'>${r.why ? md(r.why) : "Worth a short conversation."}</dd></dl>` +
      `${editor(r, v.edit, true)}</div>`);
  }
  if (!items.length) o.push("<p class='note'>Every question is answered.</p>");
  return o.join("") + "</section>";
}

function tablesSection(t: Tables): string {
  const cap = 200;
  const pr = t.projects;
  return "<section id='tables'><h2>Data views</h2><p class='lead'>Click a column heading to sort, or its ▾ button to filter: " +
    "search the values, then include or exclude the matches. Filters on one table combine.</p>" +
    table("Projects", [["Project", "key", "text"], ["Name", "name", "text"], ["Lines of code", "loc", "num"], ["Days since analysis", "days", "num"],
      ["Stale (over 4 weeks)", "stale", "choice"], ["Gate result", "gate", "choice"], ["Quality gate", "gateName", "choice"]], pr.slice(0, cap),
    pr.length > cap ? `Largest ${cap} of ${pr.length} projects shown; filters search these ${cap} only.` : `${pr.length} projects.`) +
    table("Quality gates", [["Gate", "name", "text"], ["Type", "kind", "choice"], ["Default", "default", "choice"], ["Conditions", "conditions", "num"],
      ["Projects", "projects", "num"], ["Clean as You Code", "cayc", "choice"]], t.gates,
    "Clean as You Code is shown as 'built-in, unused' for built-in gates no project uses: that status says nothing about your setup.") +
    table("Quality profiles", [["Profile", "name", "text"], ["Language", "language", "choice"], ["Type", "kind", "choice"], ["Default", "default", "choice"],
      ["Projects", "projects", "num"], ["Inherits", "inherits", "choice"], ["Sonar way rules missing", "missing", "num"]], t.profiles) +
    "</section>";
}

const basicsSection = (basics: [string, string][]) =>
  "<section id='basics'><h2>Instance details</h2><div class='card disc'><dl>" +
  basics.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(str(v))}</dd>`).join("") + "</dl></div></section>";

function footer(v: View): string {
  const s = v.summary;
  const how = !v.offline ? "" : " Answers you change here are kept in this browser: download answers.toml to keep these answers with the review, " +
    "or start the tool again and choose Open a previous review.";
  return `<footer>Generated from the SonarQube Web API. Scores count only applicable answers (${s.applicable} of ${s.total}; ${s.unanswered} unanswered).${how}</footer>`;
}

/** The parts of the page that depend on the answers, as HTML, plus the exportable data behind them. */
export function sections(v: View) {
  const facts = v.facts ?? NO_FACTS;
  const plan = actionPlan(v.rows, v.summary);
  const data = json({ ...results(v.customer, v.rows, v.summary, facts, plan, v.generated ?? ""), platformNotes: v.notes ?? [] });
  return { overview: overview(v, facts), maturity: maturity(v), domains: domainsSection(v.summary), plan: planSection(v, plan),
    findings: findingsSection(v), discuss: discussSection(v), footer: footer(v), data };
}

/** What an edit changes on an open page: whole sections without controls, and the parts of each question. */
export function pageUpdate(v: View) {
  const { overview, maturity, domains, plan, footer, data } = sections(v);
  const items = Object.fromEntries(v.rows.map((r) => [r.ref, { status: attention(r), chip: shownChip(r), source: r.source,
    evidence: evidenceLine(r), advice: adviceBlock(r), seen: seenLine(r), answered: answered(r),
    reset: v.edit ? resettable(r.ref, v.edit) : false }]));
  const heads = Object.fromEntries([...v.summary.domains].map(([name, dm]) => [name, domainHead(dm)]));
  return { sections: { overview, maturity, domains, plan, footer }, data, heads, items, score: scoreLine(v.summary) };
}

export type PageUpdate = ReturnType<typeof pageUpdate>;

export type Page = View & {
  tables?: Tables;
  /** The app's copy: how edits are saved. */
  served?: { folder: string; script: string } | null;
  /** The saved file: the script and the data with which it rescores itself. */
  offlineScript?: { script: string; model: unknown } | null;
};

/** The one inline event handler of the dashboard: a policy that restricts scripts has to name it. */
export const PRINT = "window.print()";

const NAV = [["overview", "Overview"], ["maturity", "Maturity"], ["domains", "Domains"], ["plan", "Action plan"], ["findings", "Findings"],
  ["discuss", "Still to answer"], ["tables", "Data"]];

export function render(p: Page): string {
  const part = sections(p);
  const nav = NAV.map(([i, t]) => `<a href='#${i}'>${t}</a>`).join("") + "<span class='flash' role='status' data-flash hidden></span>";
  const exports = p.offline ? "<button id='dl-toml'>Download answers (answers.toml)</button><button id='dl-answers'>Download answers (JSON)</button>" +
    "<button id='ld-answers'>Load answers</button><input type='file' id='ld-file' accept='.toml,.json' hidden><span role='status' id='ld-status'></span>" : "";
  return "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
    `<title>Code Trust Review – ${esc(p.customer)}</title><style>${CSS}</style></head><body><main>` +
    header(p) + part.overview + `<nav class='noprint'>${nav}</nav>` + part.maturity + part.domains + part.plan + part.findings + part.discuss +
    tablesSection(p.tables ?? { projects: [], gates: [], profiles: [] }) + basicsSection(p.basics) +
    "<div class='toolbar noprint'><button id='dl-csv'>Download findings (CSV)</button><button id='dl-json'>Download full results (JSON)</button>" +
    exports + `<button onclick='${PRINT}'>Print or save as PDF</button></div>` + part.footer +
    `<script type='application/json' id='results'>${part.data}</script><script>${JS}</script>` +
    (p.served ? `<div id='served' data-folder='${esc(p.served.folder)}' hidden></div><script>${p.served.script}</script>` : "") +
    (p.offlineScript ? `<script type='application/json' id='model'>${json(p.offlineScript.model)}</script><script>${p.offlineScript.script}</script>` : "") +
    "</main></body></html>";
}
