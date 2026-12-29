// The generated scripts against the fake SonarQube: what they record must give the same data.json as the executor.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { promisify } from "node:util";

import { connect } from "../../client/client.ts";
import { collect } from "../../collect/collect.ts";
import { replay } from "../../collect/replay.ts";
import { FakeSonar, type Route } from "../../testkit/fakeSonar.ts";
import { richCloudRoutes, richServerRoutes } from "../../testkit/rich.ts";
import { cloudRoutes, ok, page, serverRoutes } from "../../testkit/routes.ts";
import { bashCollector, powershellCollector } from "../collectors.ts";

const run = promisify(execFile);
const TOKEN = "squ_FAKE0000000000000000000000000000000000";
const DATA = "code-trust-review-data.json";

type Shell = { name: string; file: string; script: () => string; command: string; args: string[] };
const PS_ARGS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"];
const SHELLS: Record<string, Shell> = {
  bash: { name: "collect.sh", file: "collect.sh", script: bashCollector, command: "/bin/bash", args: [] },
  pwsh: { name: "collect.ps1", file: "collect.ps1", script: powershellCollector, command: "pwsh", args: PS_ARGS },
  powershell: { name: "collect.ps1 (Windows PowerShell)", file: "collect.ps1", script: powershellCollector, command: "powershell", args: PS_ARGS },
};
/** CI names the shells a job must test (COLLECTOR_SHELLS=bash,pwsh): a missing one then fails instead of skipping. */
const required = process.env.COLLECTOR_SHELLS?.split(",");
const chosen = (required ?? ["bash", "pwsh"]).map((name) => {
  assert.ok(SHELLS[name], `COLLECTOR_SHELLS: unknown shell ${name}`);
  return SHELLS[name];
});
const available = (shell: Shell) => (shell.file.endsWith(".sh") ? existsSync(shell.command) : !spawnSync(shell.command, ["-Version"]).error);

let fake: FakeSonar;
let folder: string;
beforeEach(async () => {
  fake = await FakeSonar.start();
  folder = mkdtempSync(join(tmpdir(), "collector-"));
});
afterEach(async () => {
  await fake.close();
  rmSync(folder, { recursive: true, force: true });
});

async function script(shell: Shell, env: Record<string, string>, typed?: string) {
  const file = join(folder, shell.file);
  writeFileSync(file, shell.script());
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SONAR_|https?_proxy|no_proxy|all_proxy)/i.test(name)));
  const args = typed === undefined ? shell.args : shell.args.filter((a) => a !== "-NonInteractive");
  const running = run(shell.command, [...args, file], { cwd: folder, env: { ...clean, ...env }, timeout: 120000 });
  running.child.stdin!.end(typed ?? "");
  return await running;
}

/** data.json as the app writes it, with the one thing that differs between two runs set alike. */
const written = (data: object) => JSON.stringify({ ...data, collectedAt: "-" }, null, 1);

async function compare(shell: Shell, routes: Record<string, Route>, org: string | null = null, sample = 30) {
  fake.routes = { "api/authentication/validate": ok({ valid: true }), ...routes };
  const env = { SONAR_URL: fake.url, SONAR_TOKEN: TOKEN, SONAR_SAMPLE: String(sample), ...(org ? { SONAR_ORG: org, SONAR_API_URL: fake.url } : {}) };
  const { stdout, stderr } = await script(shell, env);
  const file = readFileSync(join(folder, DATA), "utf8");
  for (const shown of [stdout, stderr, file]) assert.ok(!shown.includes(TOKEN), "the token is never written");
  assert.match(stderr, /Now open code-trust-review\.html and drop code-trust-review-data\.json into it\./);
  assert.ok(fake.requests.every((r) => r.headers.authorization === `Bearer ${TOKEN}`));
  assert.ok(fake.requests.every((r) => !JSON.stringify(r.query).includes(TOKEN)));
  const bundle = JSON.parse(file);
  const { data, missed } = await replay(bundle);
  assert.deepEqual(missed, [], "the script made every call the review asks for");

  fake.requests = [];
  const [client] = await connect(fake.url, TOKEN, { org, apiUrl: org ? fake.url : null });
  const direct = await collect(client, sample, { log: () => {} });
  assert.equal(written(data), written(direct));
  return { bundle, data: data as any, file, stderr };
}

for (const shell of chosen) {
  const options = { skip: required || available(shell) ? false : `${shell.command} is not installed` };

  test(`${shell.name}: a Server gives the same data.json as the executor`, options, async () => {
    const { data, file, bundle } = await compare(shell, serverRoutes());
    assert.equal(data.sample.length, 1);
    assert.match(bundle.collectedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0000$/);
    assert.ok(file.startsWith('{"format":"code-trust-review-responses"'));
  });

  test(`${shell.name}: a Cloud organization gives the same data.json as the executor`, options, async () => {
    const { data } = await compare(shell, cloudRoutes(), "acme");
    assert.equal(data.sample[0].autoscan, false);
  });

  test(`${shell.name}: paging, the newest projects, awkward names, refusals and redirects (Server)`, options, async () => {
    const { data, file, bundle } = await compare(shell, richServerRoutes(), null, 12);
    assert.equal(data.projects.length, 70);
    assert.equal(data.sample.length, 12);
    assert.deepEqual(data.ide_tokens, { checked: 5, ide: 3 });
    assert.deepEqual(data.plugin_rules, { extra: 10, SonarFoo: 0, abc: null });
    const asked = bundle.responses.map((r: any) => new URL(r.url).searchParams.get("repositories")).filter(Boolean);
    assert.deepEqual([...new Set(asked)], ["SonarFoo,extra,sonarfoo-java"]);
    assert.equal(data.gates[1].delegUsers, 2);
    assert.equal(data.sample[0].qgWait, true);
    assert.deepEqual(data.notifications, [{ type: "NewAlerts" }]);
    assert.ok(!file.includes("SECRET_ENV"), "the scanner context is not kept");
    assert.ok(!file.includes("ci pipeline"), "token names are not kept");
  });

  test(`${shell.name}: paging, refusals and group ids (Cloud)`, options, async () => {
    const { data } = await compare(shell, richCloudRoutes(), "acme", 5);
    assert.equal(data.sample.length, 5);
  });

  test(`${shell.name}: a token that may read little still gives a data file`, options, async () => {
    const { data } = await compare(shell, { "api/system/info": [403, {}], "api/projects/search": [403, {}],
      "api/components/search_projects": page("components", [{ key: "a", analysisDate: "2026-01-03T00:00:00+0000" }]) });
    assert.equal(data.users, null);
    assert.equal(data.projects.length, 1);
  });

  test(`${shell.name}: over 300 projects use the batch measures endpoint`, options, async () => {
    const keys = Array.from({ length: 301 }, (_, i) => `p${i}`);
    const { data } = await compare(shell, { ...serverRoutes(), "api/projects/search": page("components", keys.map((key) => ({ key }))),
      "api/measures/search": (q) => ok({ measures: q.projectKeys.split(",").map((component) => ({ component, metric: "ncloc", value: "10" })) }) });
    assert.equal(Object.keys(data.measures).length, 301);
  });

  test(`${shell.name}: without a scheme, http is used with a warning when https does not answer`, options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    const { stderr } = await script(shell, { SONAR_URL: fake.url.slice("http://".length), SONAR_TOKEN: TOKEN });
    assert.match(stderr, /plain http is used/);
    const bundle = JSON.parse(readFileSync(join(folder, DATA), "utf8"));
    assert.deepEqual([bundle.url, bundle.triedHttps], [fake.url, true]);
  });

  test(`${shell.name}: asks for the address and the token when they are not given`, options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    // PowerShell reads hidden input from the console, which a test cannot type into: there the token is given.
    const hidden = shell.file.endsWith(".sh");
    const { stdout, stderr } = await script(shell, hidden ? {} : { SONAR_TOKEN: TOKEN }, `${fake.url}/\n${hidden ? TOKEN + "\n" : ""}`);
    assert.equal(JSON.parse(readFileSync(join(folder, DATA), "utf8")).url, fake.url);
    assert.ok(!stdout.includes(TOKEN) && !stderr.includes(TOKEN));
  });

  test(`${shell.name}: a token echoed by the server does not reach the file`, options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }),
      "api/system/info": ok({ System: { Edition: "Enterprise", "Env": `SONAR_TOKEN=${TOKEN}` } }) };
    await script(shell, { SONAR_URL: fake.url, SONAR_TOKEN: TOKEN });
    assert.ok(!readFileSync(join(folder, DATA), "utf8").includes(TOKEN));
  });

  test(`${shell.name}: a refused token stops with a message and writes nothing`, options, async () => {
    fake.routes = { "api/authentication/validate": ok({ valid: false }) };
    await assert.rejects(script(shell, { SONAR_URL: fake.url, SONAR_TOKEN: TOKEN }),
      (e: any) => /Could not authenticate/.test(e.stderr) && !e.stderr.includes(TOKEN));
    assert.ok(!existsSync(join(folder, DATA)));
  });
}

test("the committed collector scripts are up to date", () => {
  for (const { file, script: generated } of Object.values(SHELLS)) {
    const committed = readFileSync(new URL(`../../../../dist/${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
    assert.equal(committed === generated(), true, `run npm run bundle (${file})`);
  }
});

test("the scripts say they are generated, and hold only ASCII for Windows PowerShell 5.1", () => {
  for (const { script: generated } of Object.values(SHELLS)) assert.match(generated(), /GENERATED by .*\n.*Do not edit/);
  assert.match(bashCollector(), /^#!\/bin\/bash\n# GENERATED/);
  assert.doesNotMatch(powershellCollector(), /[^\x00-\x7f]/);
});
