// Validation of what is typed into the setup screen and the report, and the connection check.
import { statSync } from "node:fs";
import { homedir } from "node:os";

import { strip } from "../../compat/python.ts";
import { connect, hostname, parseAddress, unreachable, type Client, type HttpError } from "../../client/client.ts";
import { CaFileError, TransportError, type Transport } from "../../client/transport.ts";
import { NO_SIGNAL } from "../../content/sheet.ts";

export const MAX_BODY = 64 * 1024; // ten optional answers with notes, at up to 4 bytes a character, plus the rest
export const REGIONS: Record<string, string> = { eu: "https://sonarcloud.io", us: "https://sonarqube.us" };
const ORG_KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/;
const TOKEN = /^[\x21-\x7e]{1,512}$/;
const CHECK_TIMEOUT = 15;
const CHOICES = ["Yes", "Partial", "No", "N/A"];

/** Something the person can fix; the message is shown on the page. */
export class Problem extends Error {}

/** The fields of a JSON object posted by a page. */
export type Fields = Record<string, unknown>;

const isObject = (v: unknown): v is Fields => v !== null && typeof v === "object" && !Array.isArray(v);
const length = (text: string) => [...text].length;

function textField(form: Fields, name: string, limit = 2000): string {
  const value = form[name] ?? null;
  if (value === null) return "";
  if (typeof value !== "string" || length(value) > limit) throw new Problem(`The value for ${name} is not valid.`);
  return value.trim();
}

export function numberField(form: Fields, name: string, label: string, fallback: number | null = null, lowest = 1, highest = 10_000_000): number | null {
  const value = String(form[name] ?? "").trim();
  if (!value) return fallback;
  if (!/^[0-9]{1,9}$/.test(value) || Number(value) < lowest || Number(value) > highest) {
    throw new Problem(`${label} must be a whole number from ${lowest} to ${highest}.`);
  }
  return Number(value);
}

/** One answers.toml block from {"answer": ..., "notes": ...} typed on a page; empty when both are blank. */
export function answerEntry(ref: string, entry: unknown): Record<string, string> {
  if (!isObject(entry) || !Object.keys(entry).every((k) => k === "answer" || k === "notes")) throw new Problem(`The answer to ${ref} is not valid.`);
  const clean: Record<string, string> = {};
  for (const [key, limit] of [["answer", 10], ["notes", 500]] as const) {
    const value = key in entry ? entry[key] : "";
    if (typeof value !== "string" || length(value) > limit || !value.isWellFormed()) {
      throw new Problem(`The ${key === "answer" ? "answer" : "note"} to ${ref} is not valid (at most ${limit} characters).`);
    }
    if (value.trim()) clean[key] = value.trim();
  }
  if ("answer" in clean && !CHOICES.includes(clean.answer)) throw new Problem(`The answer to ${ref} must be Yes, Partial, No, N/A or blank.`);
  return Object.keys(clean).length ? { ...clean, source: "provided" } : {};
}

/** The optional answers under Additional details: {ref: answers.toml block}. */
function extraAnswers(form: Fields): Record<string, Record<string, string>> {
  const given = form.answers || {};
  if (!isObject(given) || !Object.keys(given).every((ref) => NO_SIGNAL.some((q) => q[0] === ref))) {
    throw new Problem("The additional answers are not valid.");
  }
  return Object.fromEntries(Object.entries(given).map(([ref, entry]) => [ref, answerEntry(ref, entry)] as const)
    .filter(([, entry]) => Object.keys(entry).length));
}

function caPath(form: Fields): string | null {
  const typed = strip(textField(form, "ca_file"), `"'`);
  if (!typed) return null;
  const path = typed.replace(/^~(?=$|[/\\])/, homedir());
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Problem("The certificate file was not found. Enter the full path to a PEM file.");
  }
  return path;
}

/** Validate everything typed into the setup screen. */
export function readForm(raw: unknown, regions: Record<string, string> = REGIONS) {
  const form = (isObject(raw) ? raw : {}) as Fields;
  const token = textField(form, "token", 600);
  if (!TOKEN.test(token)) throw new Problem("Paste your token (letters, numbers and symbols, with no spaces).");
  let org: string | null = null;
  let url: string;
  if (form.product === "cloud") {
    const region = textField(form, "region");
    url = Object.hasOwn(regions, region) ? regions[region] : "";
    org = textField(form, "org");
    if (!url || !ORG_KEY.test(org)) throw new Problem("Choose a region and enter your organisation key (letters, numbers, '-', '_' or '.').");
  } else if (form.product === "server") {
    const typed = textField(form, "url"); // scheme optional, checked
    try {
      url = parseAddress(typed)[1];
    } catch (e) {
      throw new Problem((e as Error).message);
    }
  } else throw new Problem("Choose Server or Cloud.");
  const company = textField(form, "company", 100) || org || hostname(url)!;
  const answers = extraAnswers(form);
  const typed = [url, org ?? "", company, ...Object.values(answers).flatMap((entry) => Object.values(entry))];
  if (typed.some((value) => value.includes(token))) throw new Problem("The token is also in another field. Put it in the token field only.");
  return { token, url, org, company, caFile: caPath(form), answers,
    sample: numberField(form, "sample", "Projects to examine in depth", 30, 1, 1000)!,
    developers: numberField(form, "developers", "Number of developers"),
    repos: numberField(form, "repos", "Number of repositories") };
}

export type Form = ReturnType<typeof readForm>;

function explainTransport(error: TransportError, url: string): string | null {
  if (error.kind === "cert") {
    return "The server's certificate is not trusted by this computer. If it is self-signed or from a private CA, " +
      "add the certificate file under 'Self-signed certificate' below the server address.";
  }
  if (error.kind === "tls") return "A secure connection could not be set up. Check whether the address should start with http:// instead.";
  if (error.kind === "timeout") return `${url} did not answer within ${CHECK_TIMEOUT} seconds. Check that it is up, then try again.`;
  if (error.kind === "read") return `The connection to ${url} was dropped before an answer arrived (${error.message}).`;
  if (/proxy|tunnel/i.test(error.message)) return `Could not reach ${url} through the proxy: ${error.message}. Check HTTPS_PROXY and NO_PROXY.`;
  return null;
}

function explainStatus({ status, headers }: HttpError, url: string): string {
  if (status === 401 || status === 403) return "The token was not accepted. Create a new user token and paste it again.";
  if (status >= 300 && status < 400) {
    const target = /^(?:([a-z][a-z0-9+.-]*):)?(?:\/\/([^/?#]*))?/i.exec(headers.location ?? "")!;
    return `${url} redirects to ${(target[1] ?? "").toLowerCase()}://${target[2] ?? ""}. Enter that address instead. ` +
      "(The token is not sent on to another address.)";
  }
  return `${url} answered with HTTP ${status}. Check the URL: it is the address of the SonarQube home page, including any path.`;
}

/** Plain words for why the first request failed (url: the address that was actually used). */
export function explain(error: unknown, url: string): string {
  const unreachableText = `Could not reach ${url}. Check the address, and that this computer can open it (VPN, proxy).`;
  if (error instanceof TransportError) return explainTransport(error, url) ?? unreachableText;
  if (error && typeof (error as HttpError).status === "number") return explainStatus(error as HttpError, url);
  return error instanceof Error ? `The connection check failed: ${error.message}` : unreachableText;
}

/** The connection could not even be tried: say why, without the token. */
function connectProblem(e: unknown, form: Form): Problem {
  if (form.caFile && e instanceof CaFileError) return new Problem(`The certificate file ${form.caFile} could not be read as a PEM certificate.`);
  if (e instanceof RangeError) return new Problem("That URL is not valid.");
  const hide = (text: string) => text.replaceAll(form.token, "***");
  console.error(hide((e as Error).stack ?? String(e))); // so that the cause can be found
  return new Problem(`The connection check failed: ${hide((e as Error).message)}`);
}

/** Throws unless the answer to api/authentication/validate says the token is good. */
function checkToken(answer: unknown, client: Client, token: string) {
  if (answer === null && client.error) {
    throw new Problem((unreachable(client) ?? explain(client.error, client.url)).replaceAll(token, "***"));
  }
  if (!isObject(answer) || !("valid" in answer)) throw new Problem("That address answered, but not like SonarQube. Check the URL.");
  if (answer.valid !== true) throw new Problem("The token was not accepted. Create a new user token and paste it again.");
}

/** A warning when the token cannot read what only an administrator can. */
async function rightsWarning(client: Client, org: string | null): Promise<string | null> {
  let admin = "api/system/info";
  let right = "Administer System";
  if (org) {
    const found = await client.get<{ organizations?: unknown[] }>("api/organizations/search", "", { organizations: org });
    if (found !== null && !found.organizations?.length) {
      throw new Problem("No organisation with that key in this region. Check the key and the region.");
    }
    [admin, right] = ["api/permissions/search_templates", "organisation admin"];
  }
  if ((await client.get(admin)) !== null) return null;
  return `The token works but does not have ${right} rights, so some questions will be unanswered. You can still run the review.`;
}

/** [client ready to collect, warning or null]. Throws a Problem with a message for the page. */
export async function checkConnection(form: Form, transport?: Transport, open: typeof connect = connect) {
  let client, answer;
  try {
    [client, answer] = await open(form.url, form.token, { org: form.org, caFile: form.caFile, timeout: CHECK_TIMEOUT, transport });
  } catch (e) {
    throw connectProblem(e, form);
  }
  checkToken(answer, client, form.token);
  let warning = await rightsWarning(client, form.org);
  if (client.triedHttps) {
    const plain = "https did not answer, so plain http is used: the token travels unencrypted.";
    warning = warning ? `${plain} ${warning}` : plain;
  }
  client.calls.clear(); // the check is not part of the review's API usage
  return [client, warning] as const;
}
