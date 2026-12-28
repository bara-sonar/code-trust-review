import { general } from "../../compat/python.ts";
import type { Row } from "./score.ts";

/** A leading quote stops a spreadsheet from running a note as a formula. */
const cell = (value: string) => (/^[=+\-@]/.test(value) ? "'" + value : value);
const quoted = (value: string) => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** The columns of the team sheet's Review tab, one row per question in sheet order. Blank answer = still to answer.
 *  Priority is left for the team. */
export function answersCsv(rows: Row[]): string {
  const header = ["Ref", "Domain", "Sub-area", "Capability question", 'What a "Yes" looks like', "Answer", "Score", "Evidence / Notes", "Priority"];
  const body = rows.map((r) => [r.ref, r.domain, r.sub, r.question, r.looks, r.answer ?? "", r.score === null ? "" : general(r.score),
    cell([r.evidence, r.notes].filter(Boolean).join(" ")), ""]);
  return [header, ...body].map((line) => line.map(quoted).join(",") + "\r\n").join("");
}
