import assert from "node:assert/strict";
import { test } from "node:test";

import { QUESTIONS } from "../../content/sheet.ts";
import { answersCsv } from "../csv.ts";
import { parseAdvice } from "../advice.ts";
import { actionPlan, band, buildRows, focus, headline, meaning, rating, summarise } from "../score.ts";

const rowsOf = (auto: any = {}, manual: any = {}, advice: any = {}, why?: any, titles?: any) =>
  buildRows(QUESTIONS, auto, manual, advice, why, titles);
const byRef = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.ref, r]));
const yes = (answers: Record<string, string>) => Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, [a, ""]]));

test("accepted spellings of a manual answer", () => {
  const manual = { "1.1": { answer: "YES" }, "1.2": { answer: " partial " }, "1.3": { answer: "na" }, "1.4": { answer: true },
    "1.5": { answer: false }, "1.6": { answer: "n/A" } };
  const rows = byRef(rowsOf({}, manual));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => rows[`1.${i}`].answer), ["Yes", "Partial", "N/A", "Yes", "No", "N/A"]);
});

test("any other manual answer is rejected by name", () => {
  assert.throws(() => rowsOf({}, { "2.6": { answer: "Maybe" } }), /\[2\.6\].*'Maybe'/);
});

test("answers score one, half, zero or not at all", () => {
  const rows = byRef(rowsOf({ "1.1": ["Yes", ""], "1.2": ["Partial", ""], "1.3": ["No", ""], "1.4": ["N/A", ""], "1.5": [null, ""] }));
  assert.deepEqual([1, 2, 3, 4, 5].map((i) => rows[`1.${i}`].score), [1, 0.5, 0, null, null]);
});

test("reverse-scored questions are inverted", () => {
  const rows = byRef(rowsOf(yes({ "3.5": "Yes", "3.6": "Partial", "3.7": "No" })));
  assert.deepEqual([rows["3.5"].score, rows["3.6"].score, rows["3.7"].score], [0, 0.5, 1]);
});

test("the summary excludes N/A and unanswered", () => {
  const s = summarise(rowsOf(yes({ "1.1": "Yes", "1.2": "No", "1.3": "N/A" })));
  assert.deepEqual([s.score, s.applicable, s.na, s.unanswered, s.answered], [0.5, 2, 1, 53, 3]);
});

test("maturity gates must be passed in order", () => {
  const level = (answers: Record<string, string>) => summarise(rowsOf(yes(answers))).level;
  assert.equal(level({}), 2);
  assert.equal(level({ "1.4": "Yes" }), 3);
  assert.equal(level({ "1.4": "Yes", "1.7": "Yes", "1.9": "Yes" }), 5);
  assert.equal(level({ "1.4": "Yes", "1.7": "Partial", "1.9": "Yes" }), 3);
  assert.equal(level({ "1.7": "Yes", "1.9": "Yes" }), 2);
});

test("56 questions in sheet order with the sheet's sub-areas", () => {
  const sizes = [13, 9, 9, 3, 8, 4, 6, 4];
  assert.deepEqual(QUESTIONS.map((q) => q[0]), sizes.flatMap((n, d) => Array.from({ length: n }, (_, i) => `${d + 1}.${i + 1}`)));
  const areas = new Map<string, string[]>();
  for (const [ref, , sub] of QUESTIONS) areas.set(sub, [...(areas.get(sub) ?? []), ref]);
  assert.deepEqual([...areas].map(([name, refs]) => [name, refs[0], refs.at(-1)]), [
    ["Platform & adoption", "1.1", "1.3"], ["CI & DevOps integration", "1.4", "1.6"], ["Gate enforcement & ownership", "1.7", "1.9"],
    ["Tooling & reach", "1.10", "1.13"], ["Authentication & permissions", "2.1", "2.3"], ["Templates & conventions", "2.4", "2.6"],
    ["Marketplace", "2.7", "2.9"], ["Gate foundations", "3.1", "3.3"], ["Condition quality", "3.4", "3.9"],
    ["Profile governance", "4.1", "4.3"], ["Activity & freshness", "5.1", "5.3"], ["Analysis setup", "5.4", "5.6"],
    ["Permissions & overrides", "5.7", "5.8"], ["Portfolios & Applications", "6.1", "6.2"], ["Reporting use", "6.3", "6.4"],
    ["Current AI usage", "7.1", "7.3"], ["AI roadmap & Sonar fit", "7.4", "7.6"], ["SCA awareness & plans", "8.1", "8.2"],
    ["Security ownership & interest", "8.3", "8.4"]]);
  assert.deepEqual(QUESTIONS.filter((q) => q[4].split(" ").includes("R")).map((q) => q[0]), ["3.5", "3.6", "3.7", "5.1", "5.8"]);
  assert.deepEqual([...new Set(QUESTIONS.map((q) => q[1]))], ["1. Preliminary Questions", "2. Administration", "3. Quality Gates",
    "4. Quality Profiles", "5. Projects", "6. Reporting (Leaders)", "7. AI Usage", "8. Advanced Security"]);
});

test("the headline is the sum of the domain scores", () => {
  const s = summarise(rowsOf(yes({ "1.1": "Yes", "1.2": "No", "2.1": "Yes", "3.5": "No", "4.1": "N/A" })));
  assert.deepEqual([s.total_score, s.out_of, s.points, s.applicable, s.unanswered], [2.5, 3, 3, 4, 51]);
  assert.equal(headline(s), "2.50 / 3");
  assert.equal(s.score, 2.5 / 3);
  assert.equal(s.domains.get("4. Quality Profiles")!.score, null);
  assert.equal(s.domains.get("1. Preliminary Questions")!.subs.get("Platform & adoption")!.score, 0.5);
  assert.match(meaning(s)[0], /5 of 56 questions answered; the score is final when all are answered\./);
});

test("band, rating and focus thresholds", () => {
  assert.deepEqual([0, 0.19, 0.2, 0.4, 0.6, 0.8, 1, null].map(band), [1, 1, 2, 3, 4, 5, 5, null]);
  assert.deepEqual([0.8, 0.79, 0.5, 0.49, null].map(rating), ["Strong", "Developing", "Developing", "Weak", null]);
  assert.deepEqual([0.59, 0.6, null].map(focus), ["Yes – prioritise", "No", null]);
});

test("the CSV has the Review tab columns", () => {
  const rows = rowsOf({ "3.5": ["No", "=1+1"] }, { "2.8": { answer: "partial", notes: "ops" }, "8.3": { text: "AppSec" } });
  const csv = answersCsv(rows).split("\r\n");
  assert.equal(csv[0], 'Ref,Domain,Sub-area,Capability question,"What a ""Yes"" looks like",Answer,Score,Evidence / Notes,Priority');
  assert.equal(csv.length, 58); // header, 56 rows, trailing newline
  const line = (ref: string) => csv.find((l) => l.startsWith(`${ref},`))!;
  assert.ok(line("3.5").endsWith(",No,1,'=1+1,"), line("3.5"));
  assert.ok(line("2.8").endsWith(",Partial,0.5,ops,"), line("2.8"));
  assert.ok(line("8.3").endsWith(",,,AppSec,"), line("8.3")); // an older free-text answer is kept as a note
  assert.match(line("1.4"), /\[GATE → Level 3\]/);
});

test("advice: one section per question ending at a top heading", () => {
  const parsed = parseAdvice("# Intro\nignored\n## 1.1 Version\nUpgrade.\n\n## 1.2\n- Grow\n# Next part\nignored\n");
  assert.deepEqual(parsed.advice, { "1.1": "Upgrade.", "1.2": "- Grow" });
});

test("advice: the why line and title are kept out of the advice", () => {
  const parsed = parseAdvice("## 1.1 Version\nwhy: Because.\nUpgrade.\n");
  assert.deepEqual([parsed.advice, parsed.why, parsed.titles], [{ "1.1": "Upgrade." }, { "1.1": "Because." }, { "1.1": "Version" }]);
});

test("advice is shown only below full marks", () => {
  const rows = byRef(rowsOf(yes({ "1.1": "Yes", "1.2": "Partial" }), {}, { "1.1": "A", "1.2": "B", "1.3": "C" }));
  assert.deepEqual([rows["1.1"].advice, rows["1.2"].advice, rows["1.3"].advice], ["", "B", ""]);
});

test("questions the API cannot answer are not scored until overridden", () => {
  const rows = byRef(rowsOf({ "1.1": ["Yes", ""] }, {}, {}, { "7.2": "Why it matters." }));
  assert.deepEqual([rows["7.2"].status, rows["7.2"].score, rows["7.2"].source, rows["7.2"].why], ["unanswered", null, "not visible", "Why it matters."]);
  const over = byRef(rowsOf({}, { "7.2": { answer: "Yes", notes: "Copilot" } }));
  assert.deepEqual([over["7.2"].status, over["7.2"].source, over["7.2"].score], ["scored", "override", 1]);
});

test("a domain with nothing scorable is not assessed rather than zero", () => {
  const ai = summarise(rowsOf({ "1.1": ["Yes", ""] })).domains.get("7. AI Usage")!;
  assert.deepEqual([ai.score, ai.rating, ai.n, ai.total], [null, null, 0, 6]);
});

test("level, next level and blocker", () => {
  const s = summarise(rowsOf(yes({ "1.4": "Yes", "1.7": "No" })));
  assert.deepEqual([s.level, s.level_name, s.next_level, s.blocked!.ref], [3, "Automated", 4, "1.7"]);
  const unassessed = summarise(rowsOf(yes({ "1.4": "Yes" })));
  assert.deepEqual([unassessed.blocked!.ref, unassessed.blocked!.status], ["1.7", "unanswered"]);
  const all = summarise(rowsOf(yes({ "1.4": "Yes", "1.7": "Yes", "1.9": "Yes" })));
  assert.deepEqual([all.level, all.next_level, all.blocked], [5, null, null]);
});

test("action plan: gate blockers first, then weak domains, then the gap", () => {
  const rows = rowsOf(yes({ "1.4": "Partial", "1.7": "No", "3.1": "Partial", "5.2": "No", "5.4": "No", "2.1": "Partial" }));
  const plan = actionPlan(rows, summarise(rows));
  const refs = plan.map((a) => a.ref);
  assert.deepEqual(refs.slice(0, 2), ["1.4", "1.7"]);
  assert.ok(refs.indexOf("5.2") < refs.indexOf("2.1"));
  assert.equal(plan[0].reason, "Needed for level 3 (Automated)");
});

test("action plan is limited and carries evidence and the docs link", () => {
  const auto: any = {};
  for (let i = 1; i < 5; i++) auto[`3.${i}`] = ["No", `ev${i}`];
  for (let i = 1; i < 8; i++) auto[`5.${i}`] = ["No", ""];
  const rows = rowsOf(auto, {}, { "3.1": "Do it.\n\nSee: [Gates](https://docs.sonarsource.com/x)" });
  const plan = actionPlan(rows, summarise(rows));
  assert.equal(plan.length, 8);
  const first = plan.find((a) => a.ref === "3.1")!;
  assert.deepEqual([first.evidence, first.link], ["ev1", "https://docs.sonarsource.com/x"]);
});

test("the overview has three lines", () => {
  const lines = meaning(summarise(rowsOf(yes({ "1.1": "Yes", "2.1": "No", "1.4": "Yes" }))));
  assert.equal(lines.length, 3);
  assert.match(lines[2], /level 3/);
});

test("thin analysis is provisional and says so", () => {
  const rows = rowsOf(yes({ "1.1": "Yes", "2.1": "No" }));
  assert.match(meaning(summarise(rows, 0))[0], /Analysis has not started/);
  assert.match(meaning(summarise(rows, 2))[0], /too thin/);
  assert.equal(summarise(rows, 3).provisional, false);
  assert.equal(summarise(rows, null).provisional, false);
  assert.equal(summarise(rows, 0).level, summarise(rows).level);
});
