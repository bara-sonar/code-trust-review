// No arguments: the browser UI. Any argument: the headless run.
import type { ReviewData } from "../../model/data.ts";
import { CaFileError } from "../../client/transport.ts";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { connect, unreachable } from "../../client/client.ts";
import { round } from "../../compat/python.ts";
import { folderName, loadData, saveCollection, saveData, writeReport } from "../../pipeline/pipeline.ts";
import { headline } from "../../scoring/score.ts";
import { makeServer, serve } from "../../ui/server.ts";

const COMMAND = "code-trust-review";

const USAGE = `usage: ${COMMAND} [--help] [--url URL] [--org ORG] [--token TOKEN] [--token-file FILE] --customer NAME
                         [--out DIR] [--sample N] [--developers N] [--repos N] [--advice FILE] [--offline] [--ca-file FILE]`;

const HELP = `${USAGE}

Code Trust Review: collect from the SonarQube API, score, and write a dashboard.

  ${COMMAND}                  opens a setup page in your browser; everything is entered there

Headless (CI, scripts):
  ${COMMAND} --url https://sonarqube.example.com --customer "Acme"       (token from SONAR_TOKEN)
  ${COMMAND} --url https://sonarcloud.io --org my-org --customer "Acme"
  ${COMMAND} --customer "Acme" --offline     (re-score from saved data after editing advice.md or the optional answers.toml)

options:
  --help              show this help message and exit
  --url URL           SonarQube address (Server; without http(s):// https is tried first) or sonarcloud.io / sonarqube.us (Cloud)
  --org ORG           SonarQube Cloud organisation key (makes this a Cloud review)
  --token TOKEN       user token; defaults to the SONAR_TOKEN environment variable
  --token-file FILE   read the token from this file instead (keeps it out of shell history)
  --customer NAME     your company name; also names the output folder
  --out DIR           output folder (default: out/<customer>)
  --sample N          how many recently analysed projects get the per-project deep dive (default 30)
  --developers N      number of your developers (scores 1.2)
  --repos N           number of repositories in your DevOps platform (scores 1.3)
  --advice FILE       advice text file (default: the advice.md built into the tool)
  --offline           skip collection and reuse data.json from the output folder
  --ca-file FILE      extra CA or self-signed server certificate to trust (PEM)`;

const OPTIONS = ["url", "org", "token", "token-file", "customer", "out", "sample", "developers", "repos", "advice", "offline", "ca-file", "help"];
const NUMBERS = ["sample", "developers", "repos"];
const FLAGS = ["offline", "help"];

/** Ends the run with a message on stderr, as sys.exit(message) does. */
class Exit extends Error {
  code: number;

  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

const usageError = (message: string) => new Exit(`${USAGE}\n${COMMAND}: error: ${message}`, 2);

type Args = { sample: number; offline: boolean; customer: string; url?: string; org?: string; token?: string; "token-file"?: string; out?: string;
  developers?: number; repos?: number; advice?: string; "ca-file"?: string };

/** The option an argument names (a unique prefix will do) and the value written after "=". */
function optionOf(arg: string): [string, string | undefined] {
  const [, typed, inline] = /^--([^=]+)(?:=(.*))?$/s.exec(arg) ?? [];
  const matches = typed ? (OPTIONS.includes(typed) ? [typed] : OPTIONS.filter((o) => o.startsWith(typed))) : [];
  if (arg === "-h") matches.push("help");
  if (matches.length > 1) throw usageError(`ambiguous option: --${typed} could match ${matches.map((m) => "--" + m).join(", ")}`);
  if (!matches.length) throw usageError(`unrecognized arguments: ${arg}`);
  return [matches[0], inline];
}

/** The value given as the next argument: anything but another option (a negative number is a value). */
function following(name: string, next: string | undefined): string {
  if (next === undefined || /^-(?!\d+$)./.test(next)) throw usageError(`argument --${name}: expected one argument`);
  return next;
}

function typedValue(name: string, value: string): string | number {
  if (!NUMBERS.includes(name)) return value;
  if (!/^\s*[+-]?\d+(_\d+)*\s*$/.test(value)) throw usageError(`argument --${name}: invalid int value: '${value}'`);
  return Number(value.replaceAll("_", ""));
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string | number | boolean> = { sample: 30, offline: false };
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = optionOf(argv[i]);
    if (name === "help") throw new Exit("", 0);
    if (FLAGS.includes(name)) args[name] = true;
    else args[name] = typedValue(name, inline ?? following(name, argv[++i]));
  }
  if (args.customer === undefined) throw usageError("the following arguments are required: --customer");
  return args as Args;
}

export type Io = { env: Record<string, string | undefined>; print: (line: string) => void; error: (line: string) => void; root: string };

/** An authenticated client from the command line, or exit with a message. */
async function connectFrom(a: Args, io: Io) {
  let token = a.token || io.env.SONAR_TOKEN;
  if (a["token-file"]) token = readFileSync(a["token-file"], "utf8").replace(/^\uFEFF/, "").trim();
  if (!a.url || !token) throw new Exit("Need --url and a token (--token or SONAR_TOKEN).");
  let client, answer;
  try {
    [client, answer] = await connect(a.url, token, { org: a.org, caFile: a["ca-file"] });
  } catch (e) {
    if (e instanceof RangeError) throw new Exit(e.message);
    if (e instanceof CaFileError) throw new Exit(`Could not load --ca-file ${a["ca-file"]}: ${e.message}`);
    throw new Exit(`The connection check failed: ${(e as Error).message.replaceAll(token, "***")}`);
  }
  if (!(answer?.valid === true && Object.keys(answer).length === 1)) {
    throw new Exit(unreachable(client) ?? `Could not authenticate against ${client.url}: check the URL and token.`);
  }
  if (client.triedHttps) io.print("Note: https did not answer, so plain http is used: the token travels unencrypted.");
  return client;
}

/** A RangeError carries a message meant for the person: exit with it. */
function explained<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RangeError) throw new Exit(e.message);
    throw e;
  }
}

/** The saved review that --offline scores again. */
function savedData(a: Args, out: string): ReviewData {
  const dataFile = join(out, "data.json");
  if (!existsSync(dataFile)) throw new Exit(`--offline needs ${dataFile}; run once without --offline first.`);
  const data = explained(() => loadData(out));
  if (a.developers || a.repos) { // kept, so editing the report later scores with them too
    const given = Object.fromEntries(["developers", "repos"].filter((k) => a[k as "developers" | "repos"]).map((k) => [k, a[k as "developers" | "repos"]]));
    data.provided = { ...(data.provided || {}), ...given };
    saveData(data, out);
  }
  return data;
}

async function headless(a: Args, io: Io) {
  const out: string = a.out || join(io.root, "out", folderName(a.customer));
  mkdirSync(out, { recursive: true });
  const data = a.offline ? savedData(a, out)
    : await saveCollection(await connectFrom(a, io), out, a.sample, { log: (m) => io.print("  " + m),
      provided: { developers: a.developers, repos: a.repos }, customer: a.customer });
  const summary = explained(() => {
    const advice = a.advice === undefined ? undefined : readFileSync(a.advice, "utf8").replaceAll("\r\n", "\n");
    return writeReport(data, out, a.customer, { advice, developers: a.developers, repos: a.repos });
  });
  const health = summary.score === null ? "" : ` (health score ${round(summary.score * 100)}%${summary.provisional ? ", provisional" : ""})`;
  io.print(`Code Trust Score ${headline(summary)}${health} · level ${summary.level} · ${summary.answered} of ${summary.total} answered, ${summary.unanswered} still to answer`);
  io.print(`Dashboard: ${join(out, "report.html")}`);
}

/** Returns the exit code. */
export async function main(argv: string[], io: Io): Promise<number> {
  try {
    if (argv.length) await headless(parseArgs(argv), io);
    else await serve(await makeServer({ root: join(io.root, "out") }), { print: io.print });
    return 0;
  } catch (e) {
    if (!(e instanceof Exit)) throw e;
    if (e.code === 0) io.print(HELP);
    else io.error(e.message);
    return e.code;
  }
}

/** Where out/ goes: the clone the tool runs from; the current folder when it was installed by npm or npx, or compiled
 *  to an executable (whose own files live in a temporary folder). */
function outputRoot(script: string): string {
  const compiled = (globalThis as { Deno?: { build: { standalone?: boolean } } }).Deno?.build.standalone;
  const path = fileURLToPath(script);
  return compiled || path.includes(`${sep}node_modules${sep}`) ? process.cwd() : dirname(dirname(path));
}

export async function run(script: string) {
  const code = await main(process.argv.slice(2), { env: process.env, print: (l) => console.log(l), error: (l) => console.error(l), root: outputRoot(script) });
  process.stdout.write("", () => process.exit(code)); // a run stopped half-way must not keep the process alive
}
