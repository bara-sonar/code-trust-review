// Collect, score and write the output files. Shared by the command line and the browser UI.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { basics, buildTables, facts, platformNotes } from "../../checks/facts.ts";
import { Review } from "../../checks/review.ts";
import type { Client } from "../../client/client.ts";
import { collect, type Hooks } from "../../collect/collect.ts";
import { truthy } from "../../compat/python.ts";
import { collectionTime } from "../../compat/time.ts";
import { PROMPTS, QUESTIONS } from "../../content/sheet.ts";
import { reviewData, type ReviewData } from "../../model/data.ts";
import type { Overrides } from "../../model/review.ts";
import { ADVICE_TEXT, editScript, pageScript } from "../../content/texts.ts";
import { render } from "../../render/render.ts";
import { parseAdvice } from "../../scoring/advice.ts";
import { answersCsv } from "../../scoring/csv.ts";
import { buildRows, summarise } from "../../scoring/score.ts";
import { answersToml, EXAMPLE, parseToml } from "../../toml/toml.ts";

/** A safe folder name for a customer name: never "..", "." or a path. */
export function folderName(customer: string): string {
  return customer.replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^[ .]+|[ .]+$/g, "") || "customer";
}

/** Write through a temporary file, so an interrupted save cannot leave half a file. */
function replaceFile(path: string, text: string) {
  writeFileSync(path + ".tmp", text, "utf8");
  renameSync(path + ".tmp", path);
}

/** As Python writes it: indented by one, non-ASCII escaped. */
export function saveData(data: unknown, out: string) {
  const json = JSON.stringify(data, null, 1).replace(/[\u007f-\uffff]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
  replaceFile(join(out, "data.json"), json);
}

export function loadData(out: string): ReviewData {
  return reviewData(JSON.parse(readFileSync(join(out, "data.json"), "utf8")));
}

export type Collection = Hooks & { provided?: { developers?: number | null; repos?: number | null }; customer?: string | null };

/** Read the instance and keep the raw data in out/data.json, with what a later re-score needs.
 *  Answers to questions live in answers.toml. */
export async function saveCollection(client: Client, out: string, sample: number, { provided = {}, customer = null, ...hooks }: Collection = {}) {
  const data = await collect(client, sample, hooks);
  data.provided = Object.fromEntries(Object.entries(provided).filter(([, v]) => truthy(v)));
  data.customer = customer;
  saveData(data, out);
  return data;
}

/** answers.toml as {ref: entry}. Throws a RangeError when it cannot be parsed. */
export function loadOverrides(out: string): Overrides {
  const path = join(out, "answers.toml");
  if (!existsSync(path)) return {};
  try {
    return parseToml(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path))) as Overrides; // the decoder drops a byte order mark
  } catch (e) {
    throw new RangeError(`${path}: ${(e as Error).message}`);
  }
}

/** Rewrite answers.toml. Comments added by hand are not kept. */
export function saveOverrides(out: string, overrides: Overrides) {
  replaceFile(join(out, "answers.toml"), answersToml(overrides));
}

/** Add what was typed under Additional details. A new answer replaces the earlier one; a note alone only sets the note. */
export function mergeAnswers(out: string, given: Overrides) {
  if (!truthy(given)) return;
  const overrides = loadOverrides(out);
  for (const [ref, entry] of Object.entries(given)) {
    const answered = "answer" in entry || "text" in entry;
    const earlier = overrides[ref];
    overrides[ref] = answered || !earlier || typeof earlier !== "object" ? entry : { ...earlier, ...entry };
  }
  saveOverrides(out, overrides);
}

export type ReportOptions = { advice?: string; developers?: number | null; repos?: number | null; editable?: boolean };

/** {page, rows, summary, view} from the saved data and answers.toml; nothing is read from SonarQube.
 *  editable makes the copy the app serves, which saves to answers.toml; otherwise the page rescores itself in the
 *  browser. Throws a RangeError for a bad answers.toml. */
export function buildReport(data: ReviewData, out: string, customer: string, options: ReportOptions = {}) {
  const provided = data.provided || {};
  const developers = options.developers || provided.developers || null;
  const repos = options.repos || provided.repos || null;
  const auto = new Review(QUESTIONS, data, developers, repos).run();
  const { advice, why, titles } = parseAdvice(options.advice ?? ADVICE_TEXT);
  const manual = loadOverrides(out);
  let rows;
  try {
    rows = buildRows(QUESTIONS, auto, manual, advice, why, titles);
  } catch (e) {
    throw new RangeError(`${join(out, "answers.toml")}: ${(e as Error).message}`);
  }
  const about = facts(data);
  const summary = summarise(rows, about.analysed);
  const collected = collectionTime(data.collectedAt);
  const view = { rows, summary, basics: basics(data), customer, facts: about, generated: collected.date, notes: platformNotes(data), prompts: PROMPTS };
  const editable = Boolean(options.editable);
  const model = { customer, collectedAt: data.collectedAt ?? "", generated: view.generated, questions: QUESTIONS, auto, manual, advice, why,
    titles, analysed: about.analysed, basics: view.basics, facts: about, notes: view.notes, prompts: PROMPTS };
  const shown = { ...view, offline: !editable, edit: { overrides: manual, counts: editable, developers, repos } };
  const page = render({ ...shown, tables: buildTables(data, collected),
    served: editable ? { folder: basename(out), script: editScript() } : null,
    offlineScript: editable ? null : { script: pageScript(), model } });
  return { page, rows, summary, view: shown };
}

/** Score the data and write report.html and answers.csv. Throws a RangeError for a bad answers.toml. */
export function writeReport(data: ReviewData, out: string, customer: string, options: ReportOptions = {}) {
  const answers = join(out, "answers.toml");
  if (!existsSync(answers)) writeFileSync(answers, EXAMPLE, "utf8");
  const { page, rows, summary } = buildReport(data, out, customer, options);
  replaceFile(join(out, "report.html"), page);
  writeFileSync(join(out, "answers.csv"), answersCsv(rows), "utf8");
  return summary;
}
