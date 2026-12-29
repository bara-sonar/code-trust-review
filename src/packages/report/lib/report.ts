// From collected data and answers to the scored dashboard page. Pure: the app, the command line and the viewer share it.
import { basics, buildTables, facts, platformNotes } from "../../checks/facts.ts";
import { Review } from "../../checks/review.ts";
import { collectionTime } from "../../compat/time.ts";
import { PROMPTS, QUESTIONS } from "../../content/sheet.ts";
import { ADVICE_TEXT, editScript, pageScript } from "../../content/texts.ts";
import type { ReviewData } from "../../model/data.ts";
import type { Overrides } from "../../model/review.ts";
import { render } from "../../render/render.ts";
import { parseAdvice } from "../../scoring/advice.ts";
import { buildRows, summarise } from "../../scoring/score.ts";

export type DashboardOptions = { customer: string; manual?: Overrides; advice?: string; developers?: number | null; repos?: number | null;
  /** The app's copy, which saves to the answers file in this folder; otherwise the page rescores itself in the browser. */
  served?: string | null;
  /** Named in the message about an unusable answer. */
  answersFile?: string };

/** {page, rows, summary, view, model}; nothing is read from SonarQube. Throws a RangeError for an unusable answer. */
export function dashboard(data: ReviewData, { customer, manual = {}, advice: text, served = null, answersFile = "answers.toml", ...given }: DashboardOptions) {
  const provided = data.provided || {};
  const developers = given.developers || provided.developers || null;
  const repos = given.repos || provided.repos || null;
  const auto = new Review(QUESTIONS, data, developers, repos).run();
  const { advice, why, titles } = parseAdvice(text ?? ADVICE_TEXT);
  let rows;
  try {
    rows = buildRows(QUESTIONS, auto, manual, advice, why, titles);
  } catch (e) {
    throw new RangeError(`${answersFile}: ${(e as Error).message}`);
  }
  const about = facts(data);
  const summary = summarise(rows, about.analysed);
  const collected = collectionTime(data.collectedAt);
  const view = { rows, summary, basics: basics(data), customer, facts: about, generated: collected.date, notes: platformNotes(data), prompts: PROMPTS };
  const editable = served !== null;
  const model = { customer, collectedAt: data.collectedAt ?? "", generated: view.generated, questions: QUESTIONS, auto, manual, advice, why,
    titles, analysed: about.analysed, basics: view.basics, facts: about, notes: view.notes, prompts: PROMPTS };
  const shown = { ...view, offline: !editable, edit: { overrides: manual, counts: editable, developers, repos } };
  const page = render({ ...shown, tables: buildTables(data, collected),
    served: editable ? { folder: served, script: editScript() } : null,
    offlineScript: editable ? null : { script: pageScript(), model } });
  return { page, rows, summary, view: shown, model };
}
