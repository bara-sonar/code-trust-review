// The offline viewer: a data file gives the same answers, scores and level as the app.
import assert from "node:assert/strict";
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
import { richCloudRoutes, richServerRoutes } from "../../testkit/rich.ts";
import { ok } from "../../testkit/routes.ts";
import { viewerHtml } from "../html.ts";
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

test("the built page is one file with no way to the network", () => {
  const html = viewerHtml();
  assert.match(html, /Content-Security-Policy" content="default-src 'none';/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link |@import|\bfetch\(|XMLHttpRequest|from "node:/);
});

test("the built page reads a dropped file and replaces itself with the dashboard", async () => {
  const app = await both(richServerRoutes());
  const script = /<script>(.*)<\/script><\/body>/s.exec(viewerHtml())![1];
  const elements: Record<string, any> = {};
  const listeners: Record<string, (event: any) => void> = {};
  let written = "";
  const done = Promise.withResolvers<void>();
  const document = { getElementById: (id: string) => (elements[id] ??= { value: "", textContent: "", hidden: true }),
    addEventListener: (type: string, fn: (event: any) => void) => (listeners[type] = fn),
    open: () => {}, write: (html: string) => (written = html), close: () => done.resolve() };
  runInNewContext(script, { document, URL, URLSearchParams, console });
  listeners.drop({ preventDefault() {}, dataTransfer: { files: [{ text: async () => app.bundle }] } });
  await done.promise;
  assert.equal(shown(written).summary.level, app.results.summary.level);
  assert.match(written, /id='ld-answers'/);
});

test("the committed viewer is up to date", () => {
  const committed = readFileSync(new URL("../../../../dist/code-trust-review.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.equal(committed === viewerHtml(), true, "run npm run bundle");
});
