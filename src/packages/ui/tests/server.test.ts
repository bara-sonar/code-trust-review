// The browser UI, driven in-process on an ephemeral port against the fake SonarQube.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { beforeEach, afterEach, describe, test } from "node:test";

import { TransportError, nodeTransport, type Transport } from "../../client/transport.ts";
import { NO_SIGNAL } from "../../content/sheet.ts";
import { FakeSonar } from "../../testkit/fakeSonar.ts";
import { markup } from "../../testkit/html.ts";
import { cloudRoutes, ok, serverRoutes } from "../../testkit/routes.ts";
import { parseToml } from "../../toml/toml.ts";
import { explain, makeServer, MAX_BODY, REGIONS, serve, STAGES, type UIServer } from "../server.ts";

process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1";
const TOKEN = "squ_SECRET0123456789abcdef";

let fake: FakeSonar, tmp: string, root: string, server: UIServer;
let bodies: string[];
let extra: UIServer[] = [];
let regions = { ...REGIONS };
let transport: Transport | undefined;
let collectStub: any;

async function start(options: Record<string, unknown> = {}) {
  const made = await makeServer({ port: 0, root, regions, ...options,
    transport: (url, opts) => (transport ?? nodeTransport)(url, opts),
    saveCollection: collectStub });
  extra.push(made);
  return made;
}

beforeEach(async () => {
  fake = await FakeSonar.start();
  fake.routes = serverRoutes();
  fake.routes["api/authentication/validate"] = ok({ valid: true });
  tmp = mkdtempSync(join(tmpdir(), "ui-"));
  root = join(tmp, "out");
  [bodies, extra, regions, transport, collectStub] = [[], [], { ...REGIONS }, undefined, undefined];
  server = await start();
});

afterEach(async () => {
  for (const made of extra) {
    made.run.stop();
    await made.close();
  }
  await fake.close();
  rmSync(tmp, { recursive: true, force: true });
});

type Sent = { secret?: boolean; headers?: Record<string, string> };

function request(method: string, path: string, body: string | null = null, { secret = true, headers = {} }: Sent = {}) {
  const sent: Record<string, string> = secret ? { Cookie: `${server.cookie}=${server.secret}` } : {};
  if (method === "POST") Object.assign(sent, { Origin: `http://${server.host}`, "Content-Type": "application/json" });
  Object.assign(sent, headers);
  if (body !== null && !("Content-Length" in sent)) sent["Content-Length"] = String(Buffer.byteLength(body));
  return new Promise<{ status: number; headers: Record<string, any>; text: string }>((done, failed) => {
    const req = httpRequest({ host: "127.0.0.1", port: server.port, method, path, headers: sent }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        bodies.push(text + JSON.stringify(res.headers));
        done({ status: res.statusCode!, headers: res.headers, text });
      });
    });
    req.on("error", failed);
    req.end(body ?? undefined);
  });
}

const get = async (path: string) => (await request("GET", path)).text;
async function post(path: string, form: unknown, sent: Sent = {}): Promise<[number, any]> {
  const r = await request("POST", path, JSON.stringify(form), sent);
  return [r.status, JSON.parse(r.text)];
}
const status = async () => JSON.parse(await get("/api/status"));
const form = (over: Record<string, unknown> = {}) => ({ product: "server", url: fake.url, token: TOKEN, company: "Acme", ...over });
async function finished() {
  for (let i = 0; i < 400; i++) {
    const s = await status();
    if (s.state !== "running") return s;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail("the run did not finish");
}
async function run(over: Record<string, unknown> = {}) {
  assert.equal((await post("/api/run", form(over)))[0], 200);
  const done = await finished();
  assert.equal(done.state, "done", done.message);
  return done;
}
const savedFiles = (folder = root): string[] => !existsSync(folder) ? [] : readdirSync(folder, { recursive: true, encoding: "utf8" })
  .map((name) => join(folder, name)).filter((path) => statSync(path).isFile());
const read = (...parts: string[]) => readFileSync(join(root, ...parts), "utf8");
const toml = (text: string): any => parseToml(text);
/** The answers.csv rows by Ref. */
function csvRows(text: string) {
  const records: string[][] = [[""]];
  for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g)) {
    records.at(-1)![records.at(-1)!.length - 1] = quoted?.replaceAll('""', '"') ?? plain;
    if (end === ",") records.at(-1)!.push("");
    else if (end) records.push([""]);
  }
  const [head, ...rest] = records;
  return Object.fromEntries(rest.filter((r) => r.length === head.length).map((r) => {
    const row = Object.fromEntries(head.map((h, i) => [h, r[i]]));
    return [row.Ref, row];
  }));
}
const resultsOf = (page: string) => JSON.parse(/id='results'>(.*?)<\/script>/s.exec(page)![1]);

/** A release that the fake waits for, so a run can be caught half-way. */
function hold() {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  fake.routes["api/system/status"] = async () => { await held; return ok({ version: "2025.1" }); };
  return release;
}

describe("access", () => {
  test("every request needs the session secret", async () => {
    for (const [method, path] of [["GET", "/"], ["GET", "/api/status"], ["GET", "/report/report.html"], ["GET", "/?s=wrong"],
      ["POST", "/api/run"], ["POST", "/api/check"], ["POST", "/api/finish"]]) {
      assert.equal((await request(method, path, method === "POST" ? "{}" : null, { secret: false })).status, 403, path);
    }
    assert.equal((await request("GET", "/", null, { secret: false, headers: { Cookie: `${server.cookie}=nope` } })).status, 403);
    assert.deepEqual(fake.requests, []);
  });

  test("the opening address sets a strict http-only cookie", async () => {
    const r = await request("GET", `/?s=${server.secret}`, null, { secret: false });
    assert.equal(r.status, 200);
    const cookie = String(r.headers["set-cookie"]);
    for (const part of [server.secret, "HttpOnly", "SameSite=Strict"]) assert.ok(cookie.includes(part), part);
    assert.ok(r.text.includes('type="password"'));
    assert.ok(!r.text.includes("http://cdn"));
    assert.equal(r.headers["x-frame-options"], "DENY");
    assert.equal(r.headers["cache-control"], "no-store");
    assert.ok(String(r.headers["content-security-policy"]).startsWith("default-src 'none'"));
  });

  test("a post from another origin or host is refused", async () => {
    for (const headers of [{ Origin: "https://evil.example" }, { Origin: "null" }, { Host: "evil.example" }, { Origin: "" }] as Record<string, string>[]) {
      assert.equal((await post("/api/run", form(), { headers }))[0], 403, JSON.stringify(headers));
    }
    assert.equal((await request("GET", "/", null, { headers: { Host: "evil.example" } })).status, 403);
    assert.deepEqual(fake.requests, []);
  });

  test("only loopback is bound", () => assert.equal(server.address, "127.0.0.1"));

  test("a taken port falls back to a free one", async () => {
    const other = await start({ port: server.port });
    assert.notEqual(other.port, server.port);
  });

  test("bad bodies are refused", async () => {
    assert.equal((await request("POST", "/api/run", null, { headers: { "Content-Length": String(MAX_BODY + 1) } })).status, 413);
    for (const body of ["not json", "[1]"]) assert.equal((await request("POST", "/api/run", body)).status, 400, body);
    assert.equal((await request("POST", "/api/run", "{}", { headers: { "Content-Type": "text/plain" } })).status, 400);
  });
});

describe("validation", () => {
  async function error(over: Record<string, unknown> = {}): Promise<string> {
    const [code, body] = await post("/api/check", form(over));
    assert.equal(code, 400, JSON.stringify(body));
    return body.error;
  }

  test("inputs are validated before anything is sent", async () => {
    for (const url of ["ftp://x", "http://user:pw@host", "http://host/?a=1", "http://host:abc", ""]) await error({ url });
    assert.match(await error({ url: "two words.example" }), /server address/);
    assert.match(await error({ product: "cloud", region: "eu", org: "../x" }), /organisation key/);
    assert.match(await error({ product: "cloud", region: "mars", org: "acme" }), /region/);
    for (const field of ["sample", "developers", "repos"]) assert.match(await error({ [field]: "ten" }), /whole number/, field);
    assert.match(await error({ token: "two words" }), /token/);
    assert.match(await error({ ca_file: "/no/such.pem" }), /certificate file was not found/);
    assert.deepEqual(fake.requests, []);
  });

  test("unreachable server", async () => assert.match(await error({ url: "http://127.0.0.1:1" }), /Could not reach/));

  test("an unexpected failure with no certificate file names its cause, not a certificate", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    server = await start({ connect: async () => { throw new TypeError(`sys access to "ca" refused for ${TOKEN}`); } });
    const message = await error();
    assert.equal(message, 'The connection check failed: sys access to "ca" refused for ***');
    const terminal = logged.mock.calls.map((c) => c.arguments.join(" ")).join("\n");
    assert.match(terminal, /TypeError: sys access[\s\S]*\n\s+at /);
    assert.ok(!terminal.includes(TOKEN));
  });

  test("a certificate file that is not PEM is the certificate message, naming the file", async () => {
    const file = join(tmp, "notes.txt");
    writeFileSync(file, "not a certificate");
    assert.equal(await error({ ca_file: file }), `The certificate file ${file} could not be read as a PEM certificate.`);
  });

  test("a server that does not answer in time is said so", async () => {
    transport = async () => { throw new TransportError("timeout", "timed out"); };
    assert.match(await error(), /did not answer within 15 seconds/);
  });

  test("other ways a request fails each have a plain message", async () => {
    transport = async () => { throw new TransportError("read", "socket hang up"); };
    assert.match(await error(), /dropped before an answer arrived \(socket hang up\)/);
    transport = async () => { throw new TransportError("connect", "Tunnel connection failed: 407"); };
    assert.match(await error(), /proxy.*407/);
    transport = async () => { throw new TypeError("something odd"); };
    assert.match(await error(), /^The connection check failed: something odd$/);
  });

  test("answers that are not SonarQube's are said so", async () => {
    for (const body of ["", "<html></html>", "null"]) {
      transport = async () => ({ status: 200, headers: {}, body });
      assert.match(await error(), /not like SonarQube/, JSON.stringify(body));
    }
    transport = async () => ({ status: 302, headers: { location: "http://[bad" }, body: "" });
    assert.match(await error(), /redirects to/);
  });

  test("invalid token", async () => {
    fake.routes["api/authentication/validate"] = ok({ valid: false });
    assert.match(await error(), /token was not accepted/);
    fake.routes["api/authentication/validate"] = [401, {}];
    assert.match(await error(), /token was not accepted/);
  });

  test("wrong path", async () => {
    delete fake.routes["api/authentication/validate"];
    assert.match(await error(), /HTTP 404/);
  });

  test("certificate problem", () => {
    assert.match(explain(new TransportError("cert", "self signed"), "https://x"), /certificate is not trusted/);
  });

  test("a redirect is explained with the other address", () => {
    const message = explain({ status: 302, headers: { location: "http://other.example:9000/x" } }, fake.url);
    assert.ok(message.includes("redirects to http://other.example:9000. Enter that address instead."), message);
  });

  test("a token without admin rights warns and may still run", async () => {
    fake.routes["api/system/info"] = [403, {}];
    const [code, body] = await post("/api/check", form());
    assert.equal(code, 200);
    assert.match(body.warning, /unanswered/);
    await run();
    assert.match(await get("/report/report.html"), /unanswered/);
  });

  test("an admin token has no warning", async () => {
    assert.deepEqual(await post("/api/check", form()), [200, { ok: true, warning: null }]);
  });

  test("a failed run request leaves the server ready", async () => {
    assert.equal((await post("/api/run", form({ url: "ftp://nope" })))[0], 400);
    assert.equal((await status()).state, "idle");
  });
});

describe("running", () => {
  test("a full run reaches the report and the token goes nowhere", async (t) => {
    const printed: string[] = [];
    for (const stream of [process.stderr] as const) t.mock.method(stream, "write", (text: any) => (printed.push(String(text)), true));
    for (const name of ["log", "error"] as const) t.mock.method(console, name, (...a: any[]) => { printed.push(a.join(" ")); });
    assert.equal((await post("/api/check", form()))[0], 200);
    const done = await run();
    assert.deepEqual([done.state, done.stage, done.done, done.total], ["done", STAGES.length - 1, 1, 1]);
    assert.equal(done.folder, join(root, "Acme"));
    assert.deepEqual(savedFiles().map((p) => basename(p)).sort(), ["answers.csv", "answers.toml", "data.json", "report.html"]);
    const served = await request("GET", "/report/report.html");
    assert.equal(served.status, 200);
    assert.ok(served.text.includes("Run another review"));
    assert.ok(!read("Acme", "report.html").includes("Run another review"));
    assert.equal((await request("GET", "/report/data.json")).status, 200);
    assert.equal(fake.requests.at(-1)!.headers.authorization, `Bearer ${TOKEN}`); // it was really used
    for (const path of savedFiles()) assert.ok(!readFileSync(path, "utf8").includes(TOKEN), path);
    for (const body of bodies) assert.ok(!body.includes(TOKEN));
    assert.ok(!printed.join("").includes(TOKEN));
    assert.equal(server.run.client!.token, null);
  });

  test("nothing outside the run folder is served", async () => {
    assert.equal((await request("GET", "/report/report.html")).status, 404); // before any run
    await run();
    const outside = join(root, "other.txt");
    writeFileSync(outside, "private");
    symlinkSync(outside, join(root, "Acme", "link"));
    for (const path of ["/report/../other.txt", "/report/%2e%2e/other.txt", "/report/..%2Fother.txt", `/report/${outside}`,
      `/report/${encodeURIComponent(outside)}`, "/report/link", "/report/%00", "/report/", "/other.txt", "/../review.py"]) {
      const r = await request("GET", path);
      assert.equal(r.status, 404, path);
      assert.ok(!r.text.includes("private"));
    }
  });

  test("company defaults to the host and cannot leave out", async () => {
    for (const [company, folder] of [["", "127.0.0.1"], ["../..", "_"], ["..", "customer"]]) {
      assert.equal((await post("/api/run", form({ company, sample: "0" })))[0], 400); // sample below 1
      assert.equal((await run({ company })).folder, join(root, folder), company);
    }
  });

  test("a cloud run uses the organisation key as the name", async () => {
    fake.routes = cloudRoutes();
    fake.routes["api/authentication/validate"] = ok({ valid: true });
    regions.us = fake.url;
    const [code, body] = await post("/api/run", { product: "cloud", region: "us", org: "acme", token: TOKEN });
    assert.equal(code, 200, JSON.stringify(body));
    const done = await finished();
    assert.deepEqual([done.state, basename(done.folder)], ["done", "acme"]);
  });

  test("only one run at a time", async () => {
    const release = hold();
    assert.equal((await post("/api/run", form()))[0], 200);
    const [code, body] = await post("/api/run", form());
    assert.equal(code, 409);
    assert.match(body.error, /already running/);
    assert.equal((await status()).state, "running");
    release();
    assert.equal((await finished()).state, "done");
  });

  test("a failure during the run is reported in plain words", async () => {
    collectStub = async () => { throw new TypeError(TOKEN); };
    server = await start();
    await post("/api/run", form());
    const done = await finished();
    assert.equal(done.state, "error");
    assert.match(done.message, /stopped unexpectedly \(TypeError\)/);
    assert.ok(!JSON.stringify(done).includes(TOKEN));
  });

  test("stopping cancels the run without writing partial results", async () => {
    const release = hold();
    await post("/api/run", form());
    server.run.stop();
    release();
    await server.run.work;
    assert.deepEqual(savedFiles(), []);
  });
});

describe("bare addresses (the fake speaks plain http only, so https fails its TLS handshake there)", () => {
  const bare = () => fake.url.replace("http://", "");
  async function report(): Promise<[any, string]> {
    assert.equal((await finished()).state, "done");
    return [JSON.parse(read("Acme", "data.json")), read("Acme", "report.html")];
  }

  test("https is tried first, then http, and the report says so", async () => {
    const tried: [string, boolean][] = [];
    transport = (url, options) => {
      tried.push([url.split(":")[0], "Authorization" in options.headers]);
      return nodeTransport(url, options);
    };
    const [code, body] = await post("/api/check", form({ url: bare() + "/" }));
    assert.equal(code, 200, JSON.stringify(body));
    assert.match(body.warning, /unencrypted/);
    assert.deepEqual(tried.slice(0, 3), [["https", true], ["http", false], ["http", true]]);
    assert.equal((await post("/api/run", form({ url: bare() })))[0], 200);
    const [data, page] = await report();
    assert.equal(data.url, fake.url);
    assert.deepEqual(data.transport, { scheme: "http", tried_https: true });
    for (const text of ["Platform notes", "over plain http", "An https connection was tried first", "securing-behind-proxy"]) {
      assert.ok(page.includes(text), text);
    }
    for (const path of savedFiles()) assert.ok(!readFileSync(path, "utf8").includes(TOKEN), path);
    for (const reply of bodies) assert.ok(!reply.includes(TOKEN));
  });

  test("an explicit scheme is respected", async () => {
    const [code, body] = await post("/api/check", form({ url: "https://" + bare() }));
    assert.equal(code, 400);
    assert.match(body.error, /start with http:\/\//);
    assert.deepEqual(fake.requests, []);
    assert.equal((await post("/api/run", form()))[0], 200);
    const [data, page] = await report();
    assert.deepEqual(data.transport, { scheme: "http", tried_https: false });
    assert.ok(page.includes("Platform notes"));
    assert.ok(!markup(page).includes("An https connection was tried first"));
  });

  test("the token is not sent to an http port that redirects", async () => {
    fake.routes["api/authentication/validate"] = [302, {}];
    const [code, body] = await post("/api/check", form({ url: bare() }));
    assert.equal(code, 400, JSON.stringify(body));
    assert.deepEqual(fake.requests.map((r) => r.headers.authorization), [undefined]);
  });

  test("neither https nor http", async () => {
    const [code, body] = await post("/api/check", form({ url: "127.0.0.1:1" }));
    assert.equal(code, 400);
    assert.ok(body.error.includes("Could not reach 127.0.0.1:1 over https or http"), body.error);
    assert.ok(!body.error.includes(TOKEN));
  });

  test("an untrusted certificate does not fall back to http", async () => {
    const tried: string[] = [];
    transport = async (url) => {
      tried.push(url.split(":")[0]);
      throw new TransportError("cert", "self signed");
    };
    const [code, body] = await post("/api/check", form({ url: "sonar.example.test" }));
    assert.equal(code, 400);
    assert.match(body.error, /certificate is not trusted/);
    assert.deepEqual([...new Set(tried)], ["https"]);
  });
});

describe("additional details", () => {
  const card = (ref: string) => {
    const page = markup(read("Acme", "report.html"));
    return page.slice(page.indexOf("<section id='discuss'>"), page.indexOf("<section id='tables'>")).includes(`<span class='ref'>${ref}</span>`);
  };

  test("an additional answer is kept in memory until a review takes it in", async () => {
    const draft = { ref: "2.8", answer: "Yes", notes: "platform team" };
    assert.equal((await post("/api/draft", draft))[0], 200);
    assert.deepEqual(JSON.parse(await get("/api/draft")).answers, { "2.8": { answer: "Yes", notes: "platform team" } });
    assert.ok(!existsSync(root), "nothing is written");
    for (const bad of [{ ref: "1.1" }, { answer: "Maybe" }, { notes: "x".repeat(501) }]) {
      assert.equal((await post("/api/draft", { ...draft, ...bad }))[0], 400);
    }
    assert.equal((await post("/api/draft", draft, { secret: false }))[0], 403);
    await post("/api/draft", { ref: "2.8", answer: "", notes: "" });
    assert.deepEqual(JSON.parse(await get("/api/draft")).answers, {});
  });

  test("the setup page offers every question the API cannot answer", async () => {
    const page = await get("/");
    const refs = NO_SIGNAL.map((q) => q[0]);
    assert.deepEqual(refs, ["2.8", "7.2", "7.3", "7.4", "7.6", "8.2", "8.3", "8.4"]);
    assert.deepEqual([...page.matchAll(/data-q="([\d.]+)"/g)].map((m) => m[1]).slice(0, refs.length), refs);
    for (const text of ["What a Yes looks like: Each plugin has a known installer", "Additional details",
      "Projects to examine in depth (default 30)", "<summary>Performance</summary>"]) assert.ok(page.includes(text), text);
    assert.ok(!page.includes("<summary>Advanced</summary>"));
  });

  test("provided answers are scored and blank ones stay still to answer", async () => {
    const answers = { "7.4": { answer: "Yes", notes: "pilot <next> quarter" }, "8.4": { answer: "N/A" },
      "8.3": { answer: "Partial", notes: "AppSec" }, "8.2": { notes: "ask later" } };
    await run({ answers, developers: "10", repos: "4" });
    const rows = csvRows(read("Acme", "answers.csv"));
    assert.deepEqual([rows["7.4"].Answer, rows["7.4"].Score], ["Yes", "1"]);
    assert.ok(rows["7.4"]["Evidence / Notes"].includes("pilot <next> quarter"));
    assert.deepEqual([rows["8.4"].Answer, rows["8.4"].Score], ["N/A", ""]);
    assert.deepEqual([rows["8.3"].Answer, rows["8.3"].Score], ["Partial", "0.5"]);
    assert.equal(rows["8.2"].Answer, "");
    assert.deepEqual(["7.4", "8.4", "8.3", "8.2"].map(card), [false, false, false, true]);
    const page = read("Acme", "report.html");
    assert.ok(markup(page).includes("pilot &lt;next&gt; quarter"));
    const scores = Object.fromEntries(resultsOf(page).findings.map((f: any) => [f.ref, [f.status, f.score, f.source]]));
    assert.deepEqual([scores["7.4"], scores["8.2"].slice(0, 2)], [["scored", 1, "provided"], ["unanswered", null]]);
    assert.deepEqual(JSON.parse(read("Acme", "data.json")).provided, { developers: 10, repos: 4 });
    const kept = toml(read("Acme", "answers.toml"));
    assert.deepEqual([kept["7.4"].answer, kept["8.3"].answer, kept["8.3"].source], ["Yes", "Partial", "provided"]);
    assert.ok(rows["1.2"]["Evidence / Notes"].includes("developers you gave"));
  });

  test("no command line flags appear in the report", async () => {
    await run();
    assert.doesNotMatch(markup(read("Acme", "report.html")), /--(developers|repos|sample|offline)/);
  });

  test("invalid values are rejected before anything is sent", async () => {
    for (const answers of [[1], { "1.1": { answer: "Yes" } }, { "7.4": "Yes" }, { "7.4": { answer: "Maybe" } }, { "7.4": { score: 1 } },
      { "7.2": { answer: "Copilot" } }, { "7.4": { notes: "x".repeat(501) } }, { "7.2": { answer: 5 } },
      { "7.2": { notes: String.fromCharCode(0xd800) } }, { "7.2": { answer: TOKEN } }, { "7.4": { notes: TOKEN } }]) {
      const [code, body] = await post("/api/run", form({ answers }));
      assert.equal(code, 400, JSON.stringify(answers));
      assert.ok(!body.error.includes(TOKEN));
    }
    assert.deepEqual(fake.requests, []);
    assert.deepEqual(savedFiles(), []);
  });

  test("the longest form fits in the body limit", () => {
    const answers = Object.fromEntries(NO_SIGNAL.map((q) => [q[0], { answer: "Partial", notes: "\u{1F600}".repeat(500) }]));
    assert.ok(Buffer.byteLength(JSON.stringify(form({ answers }))) < MAX_BODY);
  });
});

describe("editing the report", () => {
  let out: string;
  beforeEach(async () => {
    await run();
    out = join(root, "Acme");
    fake.requests.length = 0;
  });

  async function edit(ref: string, fields: Record<string, unknown>): Promise<string> {
    const [code, body] = await post("/api/edit", { folder: "Acme", ref, ...fields });
    assert.equal(code, 200, JSON.stringify(body));
    return body.message;
  }
  const served = () => get("/report/report.html");
  function results(): [any, Record<string, any>] {
    const found = resultsOf(read("Acme", "report.html"));
    return [found.summary, Object.fromEntries(found.findings.map((f: any) => [f.ref, f]))];
  }

  // Differs from the Python test: the saved report now has its own controls (they rescore in the browser),
  // but never anything that talks to the server.
  test("only the served copy saves to the server", async () => {
    const [page, saved] = [await served(), read("Acme", "report.html")];
    for (const text of ["<form class='edit'", "Correct this answer", "/api/edit", "name='count'"]) assert.ok(page.includes(text), text);
    for (const text of ["/api/edit", "/api/finish", "Run another review"]) assert.ok(!saved.includes(text), text);
    assert.ok(!markup(saved).includes("name='count'")); // the offline page cannot re-read the two numbers
    assert.ok(markup(saved).includes("<form class='edit'"));
    assert.ok(markup(saved).includes("choose Open a previous review"));
    assert.ok(!markup(page).includes("choose Open a previous review"));
  });

  test("an edit is saved, changes score and level, and can be reset", async () => {
    const [before, rows] = results();
    const automatic = [rows["1.7"].answer, rows["1.7"].source];
    let message = "";
    for (const ref of ["1.4", "1.7", "1.9"]) message = await edit(ref, { answer: "Yes", notes: 'Enforced in "CI"\nsince May' });
    let [now, changed] = results();
    assert.deepEqual([now.level, changed["1.7"].source, changed["1.7"].answer], [5, "provided", "Yes"]);
    assert.ok(now.score > before.score);
    assert.match(message, /Updated: score/);
    assert.deepEqual(toml(read("Acme", "answers.toml"))["1.7"], { answer: "Yes", notes: 'Enforced in "CI"\nsince May', source: "provided" });
    assert.ok((await served()).includes("Reset to automatic"));
    for (const ref of ["1.4", "1.7", "1.9"]) await edit(ref, { reset: true });
    [now, changed] = results();
    assert.deepEqual([now.level, now.score, [changed["1.7"].answer, changed["1.7"].source]], [before.level, before.score, automatic]);
    assert.deepEqual(toml(read("Acme", "answers.toml")), {});
    assert.deepEqual(fake.requests, []);
  });

  test("an answer returns the updated model, so the page need not be loaded again", async () => {
    const ref = "2.8";
    const [code, body] = await post("/api/edit", { folder: "Acme", ref, reset: false, answer: "Yes", notes: "" });
    assert.equal(code, 200);
    const { sections, items, heads, score } = body.update;
    assert.deepEqual([items[ref].answered, items[ref].reset, items[ref].source], [true, true, "provided"]);
    assert.match(items[ref].chip, />Yes</);
    assert.ok(sections.overview.includes("Code Trust Score") && sections.plan && sections.domains && score && Object.keys(heads).length === 8);
    assert.ok(!JSON.stringify([sections, items]).includes("<form"), "controls on the page are left alone");
  });

  test("answering a discussion item moves it into the findings", async () => {
    assert.equal(results()[1]["7.4"].status, "unanswered");
    await edit("7.4", { answer: "No", notes: "" });
    await edit("8.3", { answer: "", notes: "AppSec <b>" });
    const rows = results()[1];
    assert.deepEqual([rows["7.4"].status, rows["8.3"].status, rows["8.3"].score], ["scored", "unanswered", null]);
    const page = markup(await served());
    const discuss = page.slice(page.indexOf("<section id='discuss'>"), page.indexOf("<section id='tables'>"));
    assert.ok(!discuss.includes("id='q-7.4'"));
    assert.ok(page.includes("id='q-7.4'"));
    assert.ok(page.includes("value='AppSec &lt;b&gt;'"));
    assert.ok(read("Acme", "answers.csv").includes("AppSec"));
    assert.deepEqual(fake.requests, []);
  });

  test("developers and repositories can be added in the report", async () => {
    await edit("1.3", { answer: "", notes: "", count: "4" });
    assert.ok(results()[1]["1.3"].evidence.includes("repositories you gave"));
    await edit("1.3", { reset: true });
    assert.ok(!results()[1]["1.3"].evidence.includes("repositories you gave"));
  });

  test("edits need the session and origin and valid values", async () => {
    const saved = read("Acme", "answers.toml");
    const good = { folder: "Acme", ref: "1.7", answer: "Yes" };
    assert.equal((await post("/api/edit", good, { secret: false }))[0], 403);
    assert.equal((await post("/api/edit", good, { headers: { Origin: "https://evil.example" } }))[0], 403);
    for (const bad of [{ ref: "9.9" }, { ref: ["1.7"] }, { answer: "Maybe" }, { folder: "../Acme" }, { notes: "x".repeat(501) },
      { ref: "1.2", count: "many" }]) {
      assert.equal((await post("/api/edit", { ...good, ...bad }))[0], 400, JSON.stringify(bad));
    }
    assert.equal(read("Acme", "answers.toml"), saved);
  });

  test("a broken answers file is reported and left alone", async () => {
    writeFileSync(join(out, "answers.toml"), "[oops");
    const [code, body] = await post("/api/edit", { folder: "Acme", ref: "1.7", answer: "Yes" });
    assert.equal(code, 400);
    assert.match(body.error, /answers\.toml/);
    assert.equal(read("Acme", "answers.toml"), "[oops");
  });

  test("a previous review opens without a token or a call", async () => {
    server = await start();
    assert.deepEqual(JSON.parse(await get("/api/reviews")), { reviews: ["Acme"] });
    assert.equal((await request("GET", "/report/report.html")).status, 404);
    assert.deepEqual(await post("/api/open", { folder: "Acme" }), [200, { ok: true }]);
    assert.ok((await served()).includes("<title>Code Trust Review – Acme</title>"));
    await edit("7.4", { answer: "Yes" });
    assert.equal(results()[1]["7.4"].answer, "Yes");
    assert.deepEqual(fake.requests, []);
  });

  test("opening rejects anything but a listed folder", async () => {
    const outside = join(dirname(root), "elsewhere");
    mkdirSync(outside);
    writeFileSync(join(outside, "data.json"), "{}");
    symlinkSync(outside, join(root, "link"));
    mkdirSync(join(root, "broken"));
    writeFileSync(join(root, "broken", "data.json"), "not json");
    for (const name of ["..", "../elsewhere", outside, "link", "Acme/..", "", null, ["Acme"], "broken"]) {
      assert.equal((await post("/api/open", { folder: name }))[0], 400, String(name));
    }
    assert.ok(!JSON.parse(await get("/api/reviews")).reviews.includes("link"));
    assert.equal((await status()).folder, out);
    assert.equal((await post("/api/open", { folder: "Acme" }, { secret: false }))[0], 403);
  });
});

describe("launch", () => {
  test("serving opens the browser once, prints one line, and Finish stops it", async () => {
    const lines: string[] = [];
    const opened: string[] = [];
    const served = serve(server, { open: (url) => opened.push(url), print: (line) => lines.push(line) });
    assert.deepEqual(await post("/api/finish", {}), [200, { ok: true }]);
    await served;
    assert.deepEqual(opened, [server.url]);
    assert.equal(new URL(server.url).hostname, "127.0.0.1");
    assert.equal(lines.length, 1);
    assert.ok(lines[0].includes(server.url) && lines[0].includes("Press Ctrl+C to stop"));
  });
});
