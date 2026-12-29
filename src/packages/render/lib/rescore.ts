// What the saved report does with edits made in the browser: the same scoring and drawing as the app. Pure.
import type { Facts, Note } from "../../checks/facts.ts";
import type { Findings, Override, Overrides } from "../../model/review.ts";
import { truthy } from "../../compat/python.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import type { Prompts, Question } from "../../scoring/sheet.ts";
import { parseToml } from "../../toml/toml.ts";
import { sections } from "./page.ts";

export type Model = { customer: string; collectedAt: string; generated: string; questions: Question[]; auto: Findings;
  manual: Overrides; advice: Record<string, string>; why: Record<string, string>; titles: Record<string, string>;
  analysed: number | null; basics: [string, string][]; facts: Facts; notes: Note[]; prompts?: Prompts };

/** One edit per question: the new block (null = back to automatic) and the block it replaced. */
export type Edits = Record<string, { entry: Override | null; base: string }>;

export const storageKey = (m: Model) => `code-trust-review:${m.customer}:${m.collectedAt}`;
const baseOf = (m: Model, ref: string) => JSON.stringify(m.manual[ref] ?? null);

export function edit(m: Model, edits: Edits, ref: string, answer: string, notes: string): Edits {
  const entry: Override = {};
  if (answer.trim()) entry.answer = answer.trim();
  if (notes.trim()) entry.notes = notes.trim();
  return { ...edits, [ref]: { entry: truthy(entry) ? { ...entry, source: "provided" } : null, base: baseOf(m, ref) } };
}

/** answers.toml as it would be after the edits. An edit made against an answer the report no longer has is dropped. */
export function overridesAfter(m: Model, edits: Edits): Overrides {
  const out: Record<string, Override> = { ...m.manual };
  for (const [ref, { entry, base }] of Object.entries(edits)) {
    if (base !== baseOf(m, ref)) continue;
    if (entry) out[ref] = entry;
    else delete out[ref];
  }
  return out;
}

/** The edits after loading a downloaded answers.toml or answers.json: what the file answers replaces what is here. */
export function loadedAnswers(m: Model, edits: Edits, text: string): Edits {
  const unusable = "That file is not a downloaded answers.toml or answers.json.";
  let loaded: unknown;
  try {
    loaded = text.trimStart().startsWith("{") ? JSON.parse(text) : parseToml(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new RangeError(unusable);
  }
  const refs = new Set<string>(m.questions.map((q) => q[0]));
  const found = Object.entries(loaded as Record<string, unknown>)
    .filter(([ref, entry]) => refs.has(ref) && entry !== null && typeof entry === "object" && !Array.isArray(entry));
  if (!found.length) throw new RangeError(unusable);
  const next = { ...edits };
  for (const [ref, entry] of found) next[ref] = { entry: entry as Override, base: baseOf(m, ref) };
  rescore(m, next); // an unusable answer fails here, before anything is kept
  return next;
}

export function rescore(m: Model, edits: Edits) {
  const overrides = overridesAfter(m, edits);
  const rows = buildRows(m.questions, m.auto, overrides, m.advice, m.why, m.titles);
  const summary = summarise(rows, m.analysed);
  const view = { rows, summary, basics: m.basics, customer: m.customer, facts: m.facts, generated: m.generated,
    notes: m.notes, prompts: m.prompts, edit: { overrides, counts: false }, offline: true };
  return { rows, summary, overrides, view, parts: sections(view) };
}
