// The single review run of this server, the saved reviews, and edits to them.
import { mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { Cancelled, type Client, type connect } from "../../client/client.ts";
import type { Transport } from "../../client/transport.ts";
import { NO_SIGNAL, QUESTIONS } from "../../content/sheet.ts";
import { buildReport, folderName, loadData, loadOverrides, mergeAnswers, saveCollection, saveData, saveOverrides, writeReport } from "../../pipeline/pipeline.ts";
import type { ReviewData } from "../../model/data.ts";
import { pageUpdate, type PageUpdate } from "../../render/render.ts";
import { changeText } from "../../scoring/score.ts";
import { answerEntry, checkConnection, numberField, Problem, readForm, type Fields, type Form } from "./form.ts";

const COUNTS: Record<string, [string, string]> = { "1.2": ["developers", "Number of developers"], "1.3": ["repos", "Number of repositories"] };
// [start of the collect() log message, label shown on the progress screen]
export const STAGES = [["instance", "Instance"], ["permissions", "Permissions"], ["projects", "Projects"],
  ["quality gates", "Quality gates"], ["quality profiles", "Quality profiles"],
  ["portfolios", "Portfolios and applications"], ["deep-dive", "Per-project deep dive"], ["report", "Writing the report"]];

export type RunOptions = { root: string; advice?: string; regions?: Record<string, string>; transport?: Transport; connect?: typeof connect; saveCollection?: typeof saveCollection };

export type RunStatus = { state: "idle" | "running" | "done" | "error"; stage?: number; done?: number; total?: number; folder?: string;
  warning?: string | null; message?: string };

const stat = (path: string) => statSync(path, { throwIfNoEntry: false });

export class Run {
  private options: RunOptions;
  client: Client | null = null;
  /** What has been typed under Additional details, until a review takes it in. Never written to disk. */
  drafts: Record<string, { answer: string; notes: string }> = {};
  out: string | null = null;
  /** The collection in the background. */
  work: Promise<void> | null = null;
  status: RunStatus = { state: "idle" };
  private previous: RunStatus = { state: "idle" };

  constructor(options: RunOptions) {
    this.options = options;
  }

  private update(fields: Partial<RunStatus>) {
    this.status = { ...this.status, ...fields };
  }

  snapshot() {
    return { ...this.status, stages: STAGES.map(([, label]) => label) };
  }

  reserve(): boolean {
    if (this.status.state === "running") return false;
    this.previous = this.status;
    this.status = { state: "running", stage: 0 };
    return true;
  }

  /** Check the connection, then collect in the background. Returns the warning, if any. */
  async start(raw: unknown): Promise<string | null> {
    let form: Form, client: Client, warning: string | null, out: string;
    try {
      form = readForm(raw, this.options.regions);
      [client, warning] = await checkConnection(form, this.options.transport, this.options.connect);
      out = join(this.options.root, folderName(form.company));
      try {
        mkdirSync(out, { recursive: true });
      } catch {
        throw new Problem("The output folder could not be created. Try a shorter company name.");
      }
    } catch (e) {
      this.status = this.previous;
      throw e;
    }
    client.timeout = 60;
    this.client = client;
    this.out = out;
    this.update({ folder: out, warning });
    this.work = this.collect(client, out, form);
    return warning;
  }

  private async collect(client: Client, out: string, form: Form) {
    const log = (message: string) => {
      const stage = STAGES.findIndex(([prefix]) => message.startsWith(prefix));
      if (stage >= 0) this.update({ stage });
    };
    try {
      const data = await (this.options.saveCollection ?? saveCollection)(client, out, form.sample, { log,
        progress: (done, total) => this.update({ done, total }),
        provided: { developers: form.developers, repos: form.repos }, customer: form.company });
      log("report");
      mergeAnswers(out, form.answers);
      writeReport(data, out, form.company, { advice: this.options.advice });
      this.drafts = {};
      this.update({ state: "done" });
    } catch (e) {
      if (e instanceof Cancelled) return;
      // a bad answers.toml in the output folder; anything else: the type alone cannot contain the token
      this.update({ state: "error", message: e instanceof RangeError ? e.message.replaceAll(client.token!, "***")
        : `The review stopped unexpectedly (${(e as Error | undefined)?.name ?? "Error"}). Check the connection and run it again.` });
    } finally {
      client.token = null;
    }
  }

  /** One answer under Additional details, kept so that loading the page again does not lose it. */
  draft(form: Record<string, unknown>) {
    const ref = form.ref;
    if (typeof ref !== "string" || !NO_SIGNAL.some((q) => q[0] === ref)) throw new Problem("Unknown question.");
    const entry = answerEntry(ref, { answer: form.answer ?? "", notes: form.notes ?? "" });
    if (Object.keys(entry).length) this.drafts[ref] = { answer: entry.answer ?? "", notes: entry.notes ?? "" };
    else delete this.drafts[ref];
  }

  stop() {
    if (this.client) this.client.cancelled = true;
  }

  /** Folders of earlier runs under the output folder, newest first: the only ones that can be opened. */
  savedReviews(): string[] {
    const { root } = this.options;
    if (!stat(root)?.isDirectory()) return [];
    const real = realpathSync(root);
    const found: [number, string][] = [];
    for (const name of readdirSync(root)) {
      const data = join(root, name, "data.json");
      const info = stat(data);
      if (!info?.isFile()) continue;
      const folder = realpathSync(join(root, name));
      if (dirname(folder) === real && dirname(realpathSync(data)) === folder) found.push([info.mtimeMs, name]);
    }
    return found.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? 1 : -1)).map(([, name]) => name);
  }

  /** [data, customer] of a saved run. */
  private load(out: string): [ReviewData, string] {
    try {
      const data = loadData(out);
      return [data, data.customer || basename(out)];
    } catch {
      throw new Problem("The saved data of this review could not be read.");
    }
  }

  /** The report of the open review, with the answer controls. */
  page(): string {
    const [data, customer] = this.load(this.out!);
    return buildReport(data, this.out!, customer, { advice: this.options.advice, editable: true }).page;
  }

  /** Show a saved run: no token and no call to SonarQube. */
  open(name: unknown) {
    if (typeof name !== "string" || !this.savedReviews().includes(name)) throw new Problem("That review was not found.");
    if (!this.reserve()) throw new Problem("A review is running. Wait for it to finish.");
    const previous = this.out;
    try {
      this.out = join(this.options.root, name);
      this.page(); // fail here, with a message, rather than on the report page
    } catch (e) {
      this.out = previous;
      this.status = this.previous;
      throw new Problem(e instanceof Problem || e instanceof RangeError ? e.message : "That review could not be opened.");
    }
    this.status = { state: "done", folder: this.out };
  }

  /** Save one answer from the report and score the saved data again. Returns what changed, and how to show it on the open page. */
  edit(form: Fields): { message: string; update: PageUpdate } {
    if (this.status.state !== "done" || form.folder !== basename(this.out!)) throw new Problem("This page is out of date. Open the review again.");
    const ref = form.ref;
    if (typeof ref !== "string" || !QUESTIONS.some((q) => q[0] === ref)) throw new Problem("Unknown question.");
    const reset = form.reset === true;
    const entry = reset ? {} : answerEntry(ref, Object.fromEntries(["answer", "notes"].filter((k) => k in form).map((k) => [k, form[k]])));
    const out = this.out!;
    const [data, customer] = this.load(out);
    let counted: [string, number | null] | null = null;
    if (ref in COUNTS && (reset || "count" in form)) {
      const [key, label] = COUNTS[ref];
      counted = [key, reset ? null : numberField(form, "count", label)];
    }
    const { advice } = this.options;
    try {
      const before = buildReport(data, out, customer, { advice }).summary;
      const overrides = loadOverrides(out);
      delete overrides[ref];
      if (Object.keys(entry).length) overrides[ref] = entry;
      if (counted) {
        data.provided = { ...(data.provided || {}), [counted[0]]: counted[1] };
        saveData(data, out);
      }
      saveOverrides(out, overrides);
      const message = changeText(before, writeReport(data, out, customer, { advice }));
      return { message, update: pageUpdate(buildReport(data, out, customer, { advice, editable: true }).view) };
    } catch (e) {
      if (e instanceof RangeError) throw new Problem(e.message);
      throw e;
    }
  }
}
