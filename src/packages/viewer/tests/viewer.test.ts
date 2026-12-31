// The offline viewer: a data file gives the same answers, scores and level as the app.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { runInNewContext } from "node:vm";

import { Client } from "../../client/client.ts";
import { nodeTransport, type Transport } from "../../client/transport.ts";
import { collect } from "../../collect/collect.ts";
import type { Recorded } from "../../collect/replay.ts";
import { saveData, writeReport } from "../../pipeline/pipeline.ts";
import { FakeSonar, type Route } from "../../testkit/fakeSonar.ts";
import { load, settle } from "../../testkit/dom.ts";
import { Page } from "../../testkit/minidom.ts";
import { richCloudRoutes, richServerRoutes } from "../../testkit/rich.ts";
import { ok } from "../../testkit/routes.ts";
import { viewerHtml } from "../html.ts";
import { start } from "../page.ts";
import { openReview } from "../viewer.ts";

let fake: FakeSonar;
let out: string;
beforeEach(async () => {
  fake = await FakeSonar.start();
  out = mkdtempSync(join(tmpdir(), "viewer-"));
});
afterEach(async () => {
  await fake.close();
  rmSync(out, { recursive: true, force: true });
});

/** The app's run against the fake, and the same requests recorded as a collector script records them. */
async function both(routes: Record<string, Route>, org: string | null = null) {
  fake.routes = { "api/authentication/validate": ok({ valid: true }), ...routes };
  const responses: Recorded[] = [];
  const recording: Transport = async (url, options) => {
    const answer = await nodeTransport(url, options);
    if (answer.status < 300 || answer.status >= 400) responses.push({ url, status: answer.status, body: answer.body });
    else responses.push({ url, status: 200, body: (await nodeTransport(new URL(answer.headers.location!, url).href, options)).body });
    return answer;
  };
  const client = new Client(fake.url, "squ_FAKE", { org, apiUrl: fake.url, transport: recording });
  await client.get("api/authentication/validate");
  const data = await collect(client, 8, { log: () => {} });
  const bundle = JSON.stringify({ format: "code-trust-review-responses", version: 1, url: fake.url, apiUrl: fake.url, org,
    triedHttps: false, collectedAt: data.collectedAt, sample: 8, responses });
  data.provided = { developers: 12 };
  data.customer = "Acme";
  saveData(data, out);
  writeReport(data, out, "Acme");
  const report = readFileSync(join(out, "report.html"), "utf8");
  const model = JSON.parse(/<script type='application\/json' id='model'>(.*?)<\/script>/s.exec(report)![1]);
  const results = JSON.parse(/id='results'>(.*?)<\/script>/s.exec(report)![1]);
  return { bundle, model, results, saved: readFileSync(join(out, "data.json"), "utf8") };
}

const shown = (page: string) => JSON.parse(/id='results'>(.*?)<\/script>/s.exec(page)![1]);

for (const [name, routes, org] of [["Server", richServerRoutes, null], ["Cloud", richCloudRoutes, "acme"]] as const) {
  test(`${name}: a collector file gives the app's answers, scores and level`, async () => {
    const app = await both(routes(), org);
    const opened = await openReview(app.bundle, { customer: "Acme", developers: 12 });
    assert.equal(opened.missed, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(opened.model)), app.model);
    assert.deepEqual(shown(opened.page), app.results);
    assert.equal(typeof opened.summary.level, "number");
  });
}

test("the app's data.json opens too, with the numbers saved in it", async () => {
  const app = await both(richServerRoutes());
  const opened = await openReview(app.saved);
  assert.deepEqual(JSON.parse(JSON.stringify(opened.model)), app.model);
});

test("the company name falls back to the organization, then the server's host", async () => {
  const app = await both(richServerRoutes());
  assert.equal((await openReview(app.bundle)).model.customer, "127.0.0.1");
});

test("answers the file does not hold are counted", async () => {
  const app = await both(richServerRoutes());
  const bundle = JSON.parse(app.bundle);
  bundle.responses = bundle.responses.filter((r: Recorded) => !r.url.includes("api/qualitygates/list"));
  assert.ok((await openReview(JSON.stringify(bundle))).missed > 0);
});

test("an unusable file is named in plain words", async () => {
  await assert.rejects(openReview("{"), /not complete JSON/);
  await assert.rejects(openReview("[1]"), RangeError);
  await assert.rejects(openReview("{}"), /no review data/);
});

/** The opening screen, running: the built page's markup in a parsed DOM, and the source of its script over it (so
 *  that coverage sees it). The built script itself is run further down. */
function running(userAgent = "Mozilla/5.0 (Macintosh)", writeText?: (text: string) => Promise<void>) {
  const page = new Page(viewerHtml());
  const copied: string[] = [];
  const selected: string[] = [];
  const dashboard = Promise.withResolvers<string>();
  let written = "";
  const document = Object.assign(page.document, { open: () => {}, write: (text: string) => (written = text), close: () => dashboard.resolve(written) });
  load(start, { ...page.globals, document, navigator: { userAgent, clipboard: { writeText: writeText ?? (async (text: string) => void copied.push(text)) } },
    getSelection: () => ({ selectAllChildren: (e: { textContent: string }) => selected.push(e.textContent) }) });

  const find = (selector: string) => {
    const found = document.querySelector(selector);
    assert.ok(found, `nothing matches ${selector}`);
    return found;
  };
  return { page, copied, selected, dashboard: dashboard.promise, find,
    click: (selector: string) => page.click(find(selector)),
    type: (selector: string, value: string) => page.type(find(selector), value),
    shown: () => document.querySelectorAll("#commands pre").map((e) => e.textContent),
    said: () => find("#commands").textContent };
}
const PIPE = "curl -fsSL https://github.com/bara-sonar/code-trust-review/releases/latest/download/collect.sh | bash -s --";

test("the opening screen shows no command until it knows where your SonarQube is", () => {
  const ui = running();
  assert.deepEqual(ui.shown(), []);
  assert.match(ui.said(), /Enter the address/);
  ui.type("#address", "sonarqube.example.com;id");
  assert.deepEqual(ui.shown(), []);
  assert.match(ui.said(), /only the address/);
  ui.type("#address", "sonarqube.example.com");
  assert.deepEqual(ui.shown(), [`${PIPE} sonarqube.example.com`]);
});

test("choosing Cloud and the region asks for the organization key and builds its command", () => {
  const ui = running();
  assert.equal(ui.find("#cloud-field").hidden, true);
  ui.click("[data-product=cloud]");
  assert.deepEqual([ui.find("#cloud-field").hidden, ui.find("#server-field").hidden, ui.find("#region").hidden], [false, true, false]);
  ui.type("#org", "my-org");
  assert.deepEqual(ui.shown(), [`${PIPE} --cloud my-org`]);
  ui.click("[data-region=us]");
  assert.deepEqual(ui.shown(), [`${PIPE} --cloud my-org --region us`]);
  assert.equal(ui.find("[data-region=us]").getAttribute("aria-pressed"), "true");
  assert.equal(ui.find("[data-region=eu]").getAttribute("aria-pressed"), "false");
});

test("the computer is preselected from the browser, and can be changed", () => {
  const ui = running("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
  assert.equal(ui.find("[data-os=windows]").getAttribute("aria-pressed"), "true");
  ui.type("#address", "sonarqube.example.com");
  assert.match(ui.shown()[0], /powershell -ExecutionPolicy Bypass -File \$f -Url 'sonarqube\.example\.com' \}$/);
  ui.click("[data-os=unix]");
  assert.deepEqual(ui.shown(), [`${PIPE} sonarqube.example.com`]);
});

test("each method shows its own commands, and the choice is kept while typing", () => {
  const ui = running();
  ui.type("#address", "sonarqube.example.com");
  ui.click("[data-method=verify]");
  assert.match(ui.shown().join("\n"), /shasum -a 256 -c/);
  ui.type("#address", "localhost:9000");
  assert.ok(ui.shown().includes("bash collect.sh localhost:9000"));
  ui.click("[data-method=unattended]");
  assert.match(ui.shown().join("\n"), /archiveArtifacts/);
});

test("Copy puts exactly the shown command on the clipboard", async () => {
  const ui = running();
  ui.type("#address", "sonarqube.example.com");
  ui.click("#commands [data-copy]");
  await settle();
  assert.deepEqual(ui.copied, [`${PIPE} sonarqube.example.com`]);
  assert.equal(ui.find("#commands [data-copy]").textContent, "Copied");
});

test("the page never asks for the token", () => {
  const fields = new Page(viewerHtml()).document.querySelectorAll("input").map((e) => e.id);
  assert.deepEqual(fields, ["address", "org", "customer", "developers", "repos", "file"]);
});

test("a refused clipboard leaves the command selected", async () => {
  const ui = running(undefined, () => Promise.reject(new Error("refused")));
  ui.type("#address", "sonarqube.example.com");
  ui.click("#commands [data-copy]");
  await settle();
  assert.deepEqual(ui.selected, [`${PIPE} sonarqube.example.com`]);
  assert.match(ui.find("#commands [data-copy]").textContent, /copy it with the keyboard/);
});

test("a dropped file replaces the opening screen with the dashboard", async () => {
  const app = await both(richServerRoutes());
  const ui = running();
  ui.page.drop({ text: async () => app.bundle });
  assert.equal(shown(await ui.dashboard).summary.level, app.results.summary.level);
});

test("an unusable file is said on the page, and one with gaps asks before it is shown", async () => {
  const app = await both(richServerRoutes());
  const ui = running();
  ui.page.drop({ text: async () => "{" });
  await settle();
  assert.match(ui.find("#status").textContent, /not complete JSON/);
  const bundle = JSON.parse(app.bundle);
  bundle.responses = bundle.responses.filter((r: Recorded) => !r.url.includes("api/qualitygates/list"));
  ui.page.drop({ text: async () => JSON.stringify(bundle) });
  await settle(200);
  assert.match(ui.find("#status").textContent, /not in this file/);
  assert.equal(ui.find("#continue").hidden, false);
});

test("the built script runs on its own: it reads a dropped file and writes the dashboard", async () => {
  const app = await both(richServerRoutes());
  const script = /<script>(.*)<\/script><\/body>/s.exec(viewerHtml())![1];
  const page = new Page(viewerHtml());
  const dashboard = Promise.withResolvers<string>();
  let written = "";
  const document = Object.assign(page.document, { open: () => {}, write: (text: string) => (written = text), close: () => dashboard.resolve(written) });
  runInNewContext(script, { ...page.globals, document, navigator: { userAgent: "" }, URL, URLSearchParams, console });
  page.drop({ text: async () => app.bundle });
  assert.match(await dashboard.promise, /id='ld-answers'/);
});

const sha = (code: string) => `'sha256-${createHash("sha256").update(code).digest("base64")}'`;
const policy = (html: string) => Object.fromEntries(/http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)![1]
  .split(";").map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));

test("the built page forbids the network: nothing is loaded or connected to", () => {
  const rules = policy(viewerHtml());
  assert.deepEqual(rules["default-src"], ["'none'"]);
  assert.deepEqual(rules["connect-src"], ["'none'"]);
  assert.deepEqual(rules["form-action"], ["'none'"]);
  assert.deepEqual(rules["base-uri"], ["'none'"]);
  for (const source of rules["script-src"]) assert.match(source, /^'(unsafe-hashes|sha256-[A-Za-z0-9+/]+=*)'$/);
});

test("the policy allows the scripts of the page and of the dashboard that replaces it, and no others", async () => {
  const app = await both(richServerRoutes());
  const html = viewerHtml();
  const { page } = await openReview(app.bundle);
  // the dashboard is written into the same document, so the page's policy holds for it too
  const scripts = [/<script>(.*)<\/script><\/body>/s.exec(html)![1], ...[...page.matchAll(/<script>(.*?)<\/script>/gs)].map((m) => m[1])];
  const handlers = [...page.replace(/<script.*?<\/script>/gs, "").matchAll(/ on\w+='([^']*)'/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 3 && handlers.length >= 1);
  assert.deepEqual(new Set(policy(html)["script-src"]), new Set([...scripts, ...handlers].map(sha).concat("'unsafe-hashes'")));
});

test("neither the page nor the dashboard holds a call to the network", async () => {
  const app = await both(richServerRoutes());
  const call = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|new Image\b/;
  for (const html of [viewerHtml(), (await openReview(app.bundle)).page]) {
    assert.doesNotMatch(html, call);
    assert.doesNotMatch(html, /<script[^>]+src=|<link |@import|<iframe|<img[^>]+src=.?http|from "node:/);
  }
});

test("the committed viewer is up to date", () => {
  const committed = readFileSync(new URL("../../../../dist/code-trust-review.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.equal(committed === viewerHtml(), true, "run npm run bundle");
});
