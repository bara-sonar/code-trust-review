import type { Ref } from "../model/review.ts";
import { parsePrompts, parseSheet, type Prompts } from "../scoring/sheet.ts";
import { SHEET_TEXT, SHEET_YOU_TEXT } from "./lib/embedded.ts";

/** [ref, domain, sub-area, question, flags, what a "Yes" looks like], in sheet order */
export const QUESTIONS = parseSheet(SHEET_TEXT);

/** The same questions put to the person filling in the review. Exports keep the sheet's own words. */
export const PROMPTS: Prompts = parsePrompts(SHEET_YOU_TEXT, QUESTIONS.map((q): Ref => q[0]));

/** Offered under "Additional details" on the setup screen: what the API can never answer. */
export const NO_SIGNAL = QUESTIONS.filter((q) => q[4].split(" ").includes("D"));
