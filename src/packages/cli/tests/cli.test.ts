// The built file, run as a person or a CI job runs it.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, test } from "node:test";

import { FakeSonar } from "../../testkit/fakeSonar.ts";
import { ok, serverRoutes } from "../../testkit/routes.ts";
import { main } from "../cli.ts";
import { cliBundle } from "../../bundler/bundle.ts";
import { data, project } from "../../testkit/fixtures.ts";

let tmp: string, tool: string, script: string, out: string;

const writeData = (folder: string) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "data.json"), JSON.stringify(data({ projects: [project("a")] })));
};

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "cli-"));
  tool = join(tmp, "tool");
  script = join(tool, "dist", "code-trust-review.mjs");
  mkdirSync(join(tool, "dist"), { recursive: true });
  writeFileSync(script, cliBundle());
});
after(() => rmSync(tmp, { recursive: true, force: true }));
beforeEach(() => {
  out = mkdtempSync(join(tmp, "out-"));
  writeData(out);
});

const run = (args: string[], file = script, nodeArgs: string[] = [], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [...nodeArgs, file, ...args], { cwd: tmp, encoding: "utf8", timeout: 60_000, env: { ...process.env, ...env } });
const offline = (...args: string[]) => run(["--customer", "Acme", "--offline", "--out", out, ...args]);
const online = (...args: string[]) => run(["--customer", "Acme", "--token", "t", "--out", out, ...args]);
const noTraceback = (text: string) => assert.doesNotMatch(text, /\n\s+at .+:\d+:\d+/);
const row = (ref: string) => readFileSync(join(out, "answers.csv"), "utf8").split("\r\n").find((l) => l.startsWith(ref + ",") || l.includes("," + ref + ","))!;

test("a bad answer exits with a message, not a traceback", () => {
  writeFileSync(join(out, "answers.toml"), '["2.6"]\nanswer = "Maybe"\n');
  const r = offline();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Maybe/);
  noTraceback(r.stderr);
});

test("answers saved with a byte order mark are read", () => {
  writeFileSync(join(out, "answers.toml"), '\ufeff["2.6"]\nanswer = "Yes"\n');
  const r = offline();
  assert.equal(r.status, 0, r.stderr);
});

test("a customer name of dots stays inside out", () => {
  writeData(join(tool, "out", "customer"));
  const r = run(["--customer", "..", "--offline"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(tool, "out", "customer", "report.html")));
});

test("installed by npm, output goes to the current folder", () => {
  const installed = join(tmp, "node_modules", "pkg", "dist", "code-trust-review.mjs");
  mkdirSync(join(installed, ".."), { recursive: true });
  writeFileSync(installed, readFileSync(script));
  writeData(join(tmp, "out", "Npx"));
  const r = run(["--customer", "Npx", "--offline"], installed);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(tmp, "out", "Npx", "report.html")));
});

describe("connection options", () => {
  test("an unreachable bare host is a clean error", () => {
    const r = online("--url", "127.0.0.1:1");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Could not reach 127\.0\.0\.1:1 over https or http/);
    noTraceback(r.stderr);
  });

  test("a bad address is a clean error", () => {
    const r = online("--url", "ftp://sonar.example.test");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /server address/);
    noTraceback(r.stderr);
  });

  test("an unreadable CA file is a clean error", () => {
    const r = online("--url", "https://sonar.example.test", "--ca-file", "no-such-file.pem");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no-such-file\.pem/);
    noTraceback(r.stderr);
  });

  test("certificate checks cannot be switched off", () => {
    const r = offline("--insecure");
    assert.equal(r.status, 2);
    assert.match(r.stderr, /--insecure/);
  });

  test("a token is needed", () => {
    const r = run(["--customer", "Acme", "--url", "http://127.0.0.1:1", "--out", out], script, [], { SONAR_TOKEN: "" });
    assert.equal(r.status, 1);
    assert.equal(r.stderr.trim(), "Need --url and a token (--token or SONAR_TOKEN).");
  });
});

test("--customer is required", () => {
  const r = run(["--offline"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /the following arguments are required: --customer/);
});

test("--help exits cleanly", () => {
  const r = run(["--help"]);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /--token-file/);
});

test("a complete report needs no manual step", () => {
  const r = offline();
  assert.equal(r.status, 0, r.stderr);
  for (const name of ["report.html", "answers.csv", "answers.toml", "data.json"]) assert.ok(existsSync(join(out, name)), name);
  assert.match(r.stdout, /Code Trust Score .* · level \d · \d+ of 56 answered, \d+ still to answer/);
  const text = readFileSync(join(out, "answers.toml"), "utf8");
  assert.ok(!text.includes('answer = ""')); // a short commented example, not a blank template
  assert.ok(text.split("\n").length < 15);
});

test("an optional override is picked up", () => {
  assert.equal(offline().status, 0);
  writeFileSync(join(out, "answers.toml"), '["1.11"]\nanswer = "Partial"\nnotes = "checked with the team"\n');
  const r = offline();
  assert.equal(r.status, 0, r.stderr);
  assert.match(row("1.11"), /,Partial,.*0\.5/);
  assert.ok(row("1.11").includes("checked with the team"));
});

test("--advice replaces the built-in text", () => {
  const file = join(out, "advice.md");
  writeFileSync(file, readFileSync(new URL("../../../../advice.md", import.meta.url), "utf8").replace(/^## 1\.1\b.*$/m, "## 1.1 A title of our own"));
  const r = offline("--advice", file);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readFileSync(join(out, "report.html"), "utf8").includes("A title of our own"));
});

test("an old Node gets one plain sentence", () => {
  const preload = join(tmp, "old.mjs");
  writeFileSync(preload, 'Object.defineProperty(process, "versions", { value: { ...process.versions, node: "18.19.0" } });');
  const r = run(["--help"], script, ["--import", preload]);
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), "This tool needs Node 20 or newer; you have 18.19.0. Install Node 20+ from nodejs.org, then run: npx github:bara-sonar/code-trust-review");
});

test("a compiled executable keeps out/ in the current folder", () => {
  const preload = join(tmp, "compiled.mjs");
  writeFileSync(preload, "globalThis.Deno = { build: { standalone: true } };");
  const r = spawnSync(process.execPath, ["--import", preload, script, "--customer", "Acme", "--offline"], { cwd: tmp, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(join(realpathSync(tmp), "out", "Acme", "data.json")), r.stderr);
});

test("no arguments starts the UI and Ctrl+C stops it without a traceback", async () => {
  const browser = join(tmp, "browser.sh");
  writeFileSync(browser, "#!/bin/sh\nexit 0\n");
  chmodSync(browser, 0o755);
  const child = spawn(process.execPath, [script], { cwd: tmp, env: { ...process.env, BROWSER: browser } });
  let printed = "", errors = "";
  child.stderr.on("data", (c) => { errors += c; });
  await new Promise<void>((done) => child.stdout.on("data", (c) => {
    printed += c;
    if (printed.includes("\n")) done();
  }));
  assert.match(printed, /^Code Trust Review: open http:\/\/127\.0\.0\.1:\d+\/\?s=\S+ \(it should open by itself\)\. Press Ctrl\+C to stop\n$/);
  child.kill("SIGINT");
  const code = await new Promise((done) => child.on("exit", done));
  assert.equal(code, 0, errors);
  noTraceback(errors);
});

// The same command in this process, against the fake SonarQube.
describe("main", () => {
  let fake: FakeSonar, printed: string[], errors: string[];
  const call = (argv: string[], env: Record<string, string> = {}) =>
    main(argv, { env, print: (l) => printed.push(l), error: (l) => errors.push(l), root: tmp });

  beforeEach(async () => {
    fake = await FakeSonar.start();
    fake.routes = serverRoutes();
    fake.routes["api/authentication/validate"] = ok({ valid: true });
    [printed, errors] = [[], []];
    process.env.NO_PROXY = "127.0.0.1";
  });
  afterEach(() => fake.close());

  test("a run reads the instance and writes the report; offline scores it again with more detail", async () => {
    assert.equal(await call(["--customer", "Beta Co", "--url", fake.url], { SONAR_TOKEN: "squ_abc" }), 0, errors.join("\n"));
    assert.ok(existsSync(join(tmp, "out", "Beta_Co", "report.html")));
    assert.equal(await call(["--customer", "Beta Co", "--offline", "--developers=40", "--repos", "3"]), 0, errors.join("\n"));
    assert.match(printed.at(-2)!, /^Code Trust Score /);
    assert.ok(!printed.join("\n").includes("squ_abc"));
  });

  test("help and mistakes", async () => {
    assert.equal(await call(["-h"]), 0);
    assert.match(printed[0], /your company name/);
    for (const [argv, code, message] of [
      [["--offline"], 2, /--customer/], [["--cust"], 2, /expected one argument/], [["--o", "x"], 2, /ambiguous/],
      [["--customer", "Acme", "--sample", "x"], 2, /invalid int/], [["--customer", "Acme"], 1, /Need --url/],
      [["--customer", "Acme", "--url", fake.url, "--token", "t", "--ca-file", join(tmp, "none")], 1, /ca-file/],
      [["--customer", "Nobody", "--offline"], 1, /run once without --offline/],
    ] as [string[], number, RegExp][]) {
      errors = [];
      assert.equal(await call(argv), code, argv.join(" "));
      assert.match(errors.join("\n"), message);
    }
  });

  test("saved data of the wrong shape is named", async () => {
    mkdirSync(join(tmp, "out", "Acme"), { recursive: true });
    writeFileSync(join(tmp, "out", "Acme", "data.json"), '{"projects": 4}');
    assert.equal(await call(["--customer", "Acme", "--offline"]), 1);
    assert.deepEqual(errors, ['data.json: "projects" should be a list']);
  });
});

test("the committed dist file is up to date", () => {
  const committed = readFileSync(new URL("../../../../dist/code-trust-review.mjs", import.meta.url), "utf8");
  assert.equal(committed === cliBundle(), true, "run npm run bundle");
});
