import { lines } from "../../compat/python.ts";
import { DOMAIN_NAMES, isRef, type Domain, type Ref } from "../../model/review.ts";

export const DOMAINS: Record<string, Domain> = Object.fromEntries(DOMAIN_NAMES.map((name) => [name.split(".")[0], name]));

// R = reverse-scored, G3/G4/G5 = maturity gate, H = heuristic, D = no API signal exists (offered under Additional details)
const FLAGS: Record<string, string> = { "1.2": "H", "1.3": "H", "1.4": "G3 H", "1.6": "H", "1.7": "G4 H", "1.8": "H", "1.9": "G5 H",
  "1.10": "H", "1.11": "H", "1.12": "H", "2.2": "H", "2.3": "H", "2.4": "H", "2.6": "H", "2.8": "D", "2.9": "H", "3.4": "H",
  "3.5": "R H", "3.6": "R", "3.7": "R", "3.8": "H", "3.9": "H", "4.1": "H", "5.1": "R", "5.3": "H", "5.4": "H", "5.6": "H", "5.7": "H",
  "5.8": "R", "6.1": "H", "6.3": "H", "6.4": "H", "7.1": "H", "7.2": "D", "7.3": "D", "7.4": "D", "7.5": "H", "7.6": "D", "8.1": "H",
  "8.2": "D", "8.3": "D", "8.4": "D" };

// Extra hint in the note box.
export const NOTE_HINTS: Record<string, string> = { "8.1": "Note: SCA tools used today (optional)",
  "8.2": "Note: how current SCA findings are used (optional)" };

/** [ref, domain, sub-area, question, flags, what a "Yes" looks like] */
export type Question = [Ref, Domain, string, string, string, string];

/** The questions from the sheet's Review tab (Ref | Sub-area | Question | What a "Yes" looks like), in sheet order. */
export function parseSheet(text: string): Question[] {
  return lines(text).map((line) => {
    const [ref, area, question, looks] = line.split(" | ");
    if (!isRef(ref) || !DOMAINS[ref.split(".")[0]]) throw new RangeError(`sheet.psv: "${line}" does not start with a question number`);
    return [ref, DOMAINS[ref.split(".")[0]], area, question, FLAGS[ref] ?? "", looks];
  });
}

/** What the person filling in the review is asked, per question. */
export type Prompts = Partial<Record<Ref, { question: string; looks: string }>>;

/** "ref | question | looks" lines, one for every ref, in any order. */
export function parsePrompts(text: string, refs: Ref[]): Prompts {
  const found = new Map(text.split("\n").filter(Boolean).map((line) => {
    const [ref, question, looks] = line.split("|").map((part) => part.trim());
    return [ref, { question, looks }];
  }));
  return Object.fromEntries(refs.map((ref) => {
    const prompt = found.get(ref);
    if (!prompt?.question || !prompt.looks) throw new Error(`sheet-you.psv: no phrasing for ${ref}`);
    return [ref, prompt];
  }));
}
