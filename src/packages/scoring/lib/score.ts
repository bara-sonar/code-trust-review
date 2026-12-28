// The sheet's scoring, level logic and action plan. Pure: the dashboard page bundles this same file.
import { compare, fixed, get, lines, or, repr, round, str, sum, truthy } from "../../compat/python.ts";
import type { Answer, Choice, Domain, Findings, Override, Overrides, Rating, Ref, Source, Status } from "../../model/review.ts";
import type { Question } from "./sheet.ts";

const VALUE: Partial<Record<Choice, number>> = { Yes: 1, Partial: 0.5, No: 0 };
const SPELLINGS: Record<string, Choice> = { yes: "Yes", no: "No", partial: "Partial", "n/a": "N/A", na: "N/A" };
export const LEVELS: Record<number, string> = { 2: "Foundation", 3: "Automated", 4: "Enforced", 5: "Governed" };
export const STALE_DAYS = 28;
const MIN_ANALYSED = 3; // fewer analysed projects than this and the score describes configuration, not practice

export type Row = {
  ref: Ref; domain: Domain; sub: string; question: string; answer: Answer; evidence: string; notes: string; source: Source;
  reverse: boolean; score: number | null; status: Status; looks: string; gate: number | null;
  link: string | null; advice: string; title: string; why: string;
};

/** Normalise an answers.toml value. null means the question was left blank. */
export function manualAnswer(ref: string, value: unknown): Answer {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") {
    if (!value.trim()) return null;
    const spelled = SPELLINGS[value.trim().toLowerCase()];
    if (spelled) return spelled;
  }
  throw new RangeError(`[${ref}]: answer ${repr(value)} is not one of "Yes", "Partial", "No" or "N/A"`);
}

/** The note of an answers.toml block. Older versions stored free-text answers as "text": keep them as notes. */
export function noteOf(entry: Override): string {
  return (["text", "notes"] as const).map((k) => str(or(get(entry, k), "")).trim()).filter(Boolean).join(" · ");
}

export function rating(score: number | null): Rating | null {
  return score === null ? null : score >= 0.8 ? "Strong" : score >= 0.5 ? "Developing" : "Weak";
}

/** The sheet's domain band, 1 to 5. */
export function band(score: number | null): number | null {
  return score === null ? null : score < 0.2 ? 1 : score < 0.4 ? 2 : score < 0.6 ? 3 : score < 0.8 ? 4 : 5;
}

export function focus(score: number | null): string | null {
  return score === null ? null : score < 0.6 ? "Yes – prioritise" : "No";
}

function firstLink(text: string): string | null {
  return /\]\((https:\/\/docs\.sonarsource\.com[^)\s]*)\)/.exec(text)?.[1] ?? null;
}

/** The answers.toml block of one question. */
function block(manual: Overrides, ref: Ref): Override {
  const man: Override = or(get(manual, ref), {});
  if (typeof man !== "object" || Array.isArray(man)) throw new RangeError(`[${ref}]: expected a block with answer = "...", got ${repr(man)}`);
  return man;
}

/** 0 to 1, reverse-scored questions inverted; null when the answer does not count. */
function points(answer: Answer | null, reverse: boolean): number | null {
  const value = answer === null ? undefined : VALUE[answer];
  if (value === undefined) return null;
  return reverse ? 1 - value : value;
}

function statusOf(score: number | null, answer: Answer | null): Status {
  if (score !== null) return "scored";
  return answer === "N/A" ? "na" : "unanswered";
}

/** One row per question. status: scored, na, or unanswered (blank, so not in the score).
 *  manual is answers.toml: entries the app wrote carry source = "provided", hand-written ones are shown as "override". */
export function buildRows(questions: Question[], auto: Partial<Findings>, manual: Overrides,
  advice: Record<string, string>, why: Record<string, string> = {}, titles: Record<string, string> = {}): Row[] {
  return questions.map(([ref, domain, sub, question, flags, looks]) => {
    const fl = flags.split(" ").filter(Boolean);
    let [answer, evidence] = auto[ref] ?? [null, ""];
    let source: Source = fl.includes("H") ? "heuristic" : "auto";
    const man = block(manual, ref);
    const notes = noteOf(man);
    const given = manualAnswer(ref, get(man, "answer"));
    if (given) [answer, source] = [given, man.source === "provided" ? "provided" : "override"];
    const reverse = fl.includes("R");
    const score = points(answer, reverse);
    const status = statusOf(score, answer);
    if (status === "unanswered") source = "not visible";
    const gate = fl.find((f) => f.startsWith("G"));
    const text = advice[ref] ?? "";
    return { ref, domain, sub, question, answer, evidence, notes, source, reverse, score, status, looks,
      gate: gate ? Number(gate.slice(1)) : null, link: firstLink(text), advice: score !== null && score < 1 ? text : "",
      title: titles[ref] || question, why: status === "unanswered" ? (why[ref] ?? "") : "" };
  });
}

export type Tally = { sum: number; n: number; total: number; unanswered: number; score: number | null; rating: Rating | null;
  band: number | null; focus: string | null };

/** One domain or sub-area, scored as the sheet does: earned / applicable. */
function tally(rows: Row[]): Tally {
  const scored = rows.filter((r) => r.status === "scored").map((r) => r.score!);
  const points = sum(scored);
  const score = scored.length ? points / scored.length : null;
  return { sum: points, n: scored.length, total: rows.length, unanswered: rows.filter((r) => r.status === "unanswered").length,
    score, rating: rating(score), band: band(score), focus: focus(score) };
}

function grouped<K extends "domain" | "sub">(rows: Row[], key: K): Map<Row[K], Row[]> {
  const out = new Map<Row[K], Row[]>();
  for (const r of rows) {
    if (!out.has(r[key])) out.set(r[key], []);
    out.get(r[key])!.push(r);
  }
  return out;
}

/** analysed = number of projects with at least one analysis (null when the project list is unknown).
 *  total_score is the sheet's Code Trust Score (sum of the domain scores, out of out_of); score is the health score. */
export function summarise(rows: Row[], analysed: number | null = null) {
  const domains = new Map<Domain, Tally & { subs: Map<string, Tally> }>();
  for (const [name, mine] of grouped(rows, "domain")) {
    domains.set(name, { ...tally(mine), subs: new Map([...grouped(mine, "sub")].map(([s, x]) => [s, tally(x)])) });
  }
  const inScope = [...domains.values()].filter((d) => d.score !== null).map((d) => d.score!);
  const totalScore = sum(inScope);
  const outOf = inScope.length;
  const score = outOf ? totalScore / outOf : null;
  let level = 2;
  let blocked: Row | null = null;
  for (const r of rows.filter((x) => x.gate).sort((a, b) => a.gate! - b.gate!)) {
    if (r.score === 1 && blocked === null) level = r.gate!;
    else if (blocked === null) blocked = r;
  }
  const scored = rows.filter((r) => r.status === "scored");
  const unanswered = rows.filter((r) => r.status === "unanswered").length;
  const provisional = score !== null && analysed !== null && analysed < MIN_ANALYSED;
  return { score, total_score: outOf ? totalScore : null, out_of: outOf, points: scored.reduce((a, r) => a + r.score!, 0),
    applicable: scored.length, answered: rows.length - unanswered, unanswered, na: rows.filter((r) => r.status === "na").length,
    total: rows.length, provided: scored.filter((r) => r.source === "provided").length,
    rating: (provisional ? "Provisional" : rating(score)) as Rating | "Provisional" | null, provisional, analysed, domains, level, level_name: LEVELS[level] ?? "",
    next_level: blocked ? blocked.gate : null, next_name: blocked ? (LEVELS[blocked.gate!] ?? "") : "", blocked: blocked as Row | null };
}

export type Summary = ReturnType<typeof summarise>;

/** What a change of answers did, for the person who made it. */
export function changeText(before: Summary, after: Summary): string {
  const [old, fresh] = [headline(before), headline(after)];
  let text = old !== fresh ? `Updated: score ${old} → ${fresh}` : `Updated: score unchanged at ${fresh}`;
  if (before.level !== after.level) text += `, maturity level ${before.level} → ${after.level}`;
  return text;
}

/** '5.42 / 8', the way the sheet states the Code Trust Score. */
export function headline(s: Summary): string {
  return s.total_score === null ? "n/a" : `${fixed(s.total_score, 2)} / ${s.out_of}`;
}

export function progress(s: Summary): string {
  const final = !s.unanswered ? "the score is final." : "the score is final when all are answered.";
  return `${s.answered} of ${s.total} questions answered; ${final}`;
}

/** Highest-impact actions: gate blockers first (in level order), then weak domains, then by score gap. */
export function actionPlan(rows: Row[], summary: Summary, limit = 8) {
  const items: { key: [number, number, number, number, string]; why: string; r: Row }[] = [];
  for (const r of rows) {
    if (r.status !== "scored" || r.score! >= 1) continue;
    const d = summary.domains.get(r.domain)!;
    let tier = 2;
    let why = "Closes the largest remaining gaps";
    if (r.gate) [tier, why] = [0, `Needed for level ${r.gate} (${LEVELS[r.gate] ?? ""})`];
    else if (d.rating === "Weak") [tier, why] = [1, `${r.domain} is a weak area`];
    items.push({ key: [tier, r.gate ?? 0, -(1 - r.score!), d.score ?? 1, r.ref], why, r });
  }
  items.sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return compare(a.key[i] as number, b.key[i] as number);
    return 0;
  });
  return items.slice(0, limit).map(({ why, r }) => ({ ref: r.ref, title: r.question, answer: r.answer, domain: r.domain, reason: why,
    evidence: r.evidence, advice: r.advice, link: r.link, gate: r.gate }));
}

/** Three plain-English lines for the overview. */
export function meaning(s: Summary): string[] {
  if (s.score === null) {
    return ["Nothing could be scored from the API with this token.", "Use an administrator token to read permissions, users and settings.", ""];
  }
  const first = `Code Trust Score ${headline(s)} (health score ${round(s.score * 100)}%, ${(s.rating ?? "").toLowerCase()}). ${progress(s)}`;
  let lead: string[] = [];
  if (s.provisional) {
    const n = s.analysed;
    lead = [n === 0 ? "Analysis has not started: no project has been analysed yet."
      : `Analysis is too thin to judge: only ${n} project(s) analysed (at least ${MIN_ANALYSED} are needed for a meaningful read).`,
    `Provisional Code Trust Score ${headline(s)}. ${progress(s)} It reflects configuration and defaults, not how the tool is used. Do not read it as maturity.`];
  }
  const scored = [...s.domains].filter(([, d]) => d.score !== null);
  const best = scored.reduce((a, b) => (b[1].score! > a[1].score! ? b : a), scored[0]);
  const worst = scored.reduce((a, b) => (b[1].score! < a[1].score! ? b : a), scored[0]);
  const second = best[0] !== worst[0]
    ? `Strongest area: ${best[0]} (${round(best[1].score! * 100)}%). Biggest opportunity: ${worst[0]} (${round(worst[1].score! * 100)}%).`
    : `Only ${best[0]} could be scored (${round(best[1].score! * 100)}%).`;
  const b = s.blocked;
  const third = b ? `You are at level ${s.level} (${s.level_name}). The next step is level ${b.gate}: ${b.question}`
    : `You have passed every maturity check (level ${s.level}, ${s.level_name}).`;
  return lead.length ? [...lead, second, third] : [first, second, third];
}

const FINDING = ["ref", "domain", "sub", "title", "question", "looks", "answer", "status", "score", "source", "evidence", "notes",
  "advice", "why", "link", "gate"] as const;

/** Everything the dashboard shows, as plain data (embedded in the page and exportable). */
export function results(customer: string, rows: Row[], s: Summary, facts: unknown, plan: ReturnType<typeof actionPlan>, generated: string) {
  const scores = (x: Tally) => ({ score: x.score, rating: x.rating ?? "not scored", band: x.band, focus: x.focus, points: x.sum,
    scored: x.n, total: x.total, unanswered: x.unanswered });
  return {
    customer, generated, facts,
    summary: { codeTrustScore: s.total_score, outOf: s.out_of, healthScore: s.score, score: s.score, rating: s.rating, level: s.level,
      levelName: s.level_name, nextLevel: s.next_level, points: s.points, scored: s.applicable, answered: s.answered,
      unanswered: s.unanswered, notApplicable: s.na, total: s.total, blocker: s.blocked ? s.blocked.ref : null,
      domains: [...s.domains].map(([name, d]) => ({ name, ...scores(d), subAreas: [...d.subs].map(([sub, x]) => ({ name: sub, ...scores(x) })) })) },
    actionPlan: plan,
    findings: rows.map((r) => Object.fromEntries(FINDING.map((k) => [k, r[k]]))),
  };
}
