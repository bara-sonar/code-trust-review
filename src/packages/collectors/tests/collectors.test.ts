// The generated scripts against the fake SonarQube: what they record must give the same data.json as the executor.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { connect } from "../../client/client.ts";
import { collect } from "../../collect/collect.ts";
import { replay } from "../../collect/replay.ts";
import { FakeSonar, type Route } from "../../testkit/fakeSonar.ts";
import { richCloudRoutes, richServerRoutes } from "../../testkit/rich.ts";
import { cloudRoutes, ok, page, serverRoutes } from "../../testkit/routes.ts";
import { bashCollector, powershellCollector } from "../collectors.ts";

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

type Output = { stdout: string; stderr: string; code: number | null };

/** Run a command with no controlling terminal, as CI does. Rejects, with the output, when it fails. */
function run(command: string, args: string[], env: Record<string, string> = {}, input = ""): Promise<Output> {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(SONAR_|https?_proxy|no_proxy|all_proxy)/i.test(name)));
  // detached: a new session, so that /dev/tty cannot reach the terminal the tests were started from
  const child = spawn(command, args, { cwd: folder, env: { ...clean, ...env }, timeout: 120000, detached: process.platform !== "win32" });
  const out: Output = { stdout: "", stderr: "", code: null };
  child.stdout.on("data", (chunk) => (out.stdout += chunk));
  child.stderr.on("data", (chunk) => (out.stderr += chunk));
  child.stdin.on("error", () => {}); // the script may end before it has read everything
  child.stdin.end(input);
  return new Promise((done, failed) => {
    child.on("error", failed);
    child.on("close", (code) => {
      out.code = code;
      if (code === 0) done(out);
      else failed(Object.assign(new Error(out.stderr), out));
    });
  });
}

/** The script written to the folder, as downloaded. */
function download(shell: Shell) {
  const file = join(folder, shell.file);
  writeFileSync(file, shell.script());
  return file;
}

async function script(shell: Shell, env: Record<string, string>, typed?: string, args: string[] = []) {
  const options = typed === undefined ? shell.args : shell.args.filter((a) => a !== "-NonInteractive");
  return await run(shell.command, [...options, download(shell), ...args], env, typed ?? "");
}

/** The address, or the Cloud organization and region, as each script takes them on its command line. */
const asArgs = (shell: Shell, url: string, org: string | null) => shell.file.endsWith(".sh")
  ? org ? ["--cloud", org, "--region", "us"] : [url]
  : org ? ["-Org", org, "-Region", "us"] : ["-Url", url];

// Types each reply once its prompt shows, in a terminal of its own.
const TERMINAL = `
import json, os, pty, sys, time
script, command = json.loads(sys.argv[1]), sys.argv[2:]
pid, terminal = pty.fork()
if pid == 0:
    os.execvp(command[0], command)
seen, at = b"", 0
while True:
    try:
        chunk = os.read(terminal, 1024)
    except OSError:
        break
    if not chunk:
        break
    seen += chunk
    if script and script[0][0].encode() in seen[at:]:
        time.sleep(0.3)  # read -s switches the echo off just after its prompt
        os.write(terminal, (script.pop(0)[1] + chr(10)).encode())
        at = len(seen)
sys.stdout.buffer.write(seen)
sys.exit(os.waitpid(pid, 0)[1] >> 8)
`;

/** What the terminal showed while a person answered the prompts. */
const typeInto = (replies: [string, string][], command: string[]) =>
  run("python3", ["-c", TERMINAL, JSON.stringify(replies), ...command]);

/** data.json as the app writes it, with the one thing that differs between two runs set alike. */
const written = (data: object) => JSON.stringify({ ...data, collectedAt: "-" }, null, 1);

async function compare(shell: Shell, routes: Record<string, Route>, org: string | null = null, sample = 30, byArgument = false) {
  fake.routes = { "api/authentication/validate": ok({ valid: true }), ...routes };
  const env = { SONAR_URL: fake.url, SONAR_TOKEN: TOKEN, SONAR_SAMPLE: String(sample), ...(org ? { SONAR_ORG: org, SONAR_API_URL: fake.url } : {}) };
  const { SONAR_URL, SONAR_ORG, ...rest } = env;
  // Cloud keeps SONAR_URL beside SONAR_API_URL: the only way to reach the fake
  const { stdout, stderr } = byArgument ? await script(shell, org ? { ...rest, SONAR_URL } : rest, undefined, asArgs(shell, fake.url, org))
    : await script(shell, env);
  const file = readFileSync(join(folder, DATA), "utf8");
  for (const shown of [stdout, stderr, file]) assert.ok(!shown.includes(TOKEN), "the token is never written");
  assert.match(stderr, /Now open https:\/\/bara-sonar\.github\.io\/code-trust-review\/ \(or code-trust-review\.html\) and drop code-trust-review-data\.json into it\./);
  assert.ok(fake.requests.every((r) => r.headers.authorization === `Bearer ${TOKEN}`));
  assert.ok(fake.requests.every((r) => r.method === "GET"), "the script only reads");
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

  const interactive = shell.file.endsWith(".sh");

  test(`${shell.name}: asks for the address and the token when they are not given`, options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    // PowerShell reads hidden input from the console, which a test cannot type into: there the token is given.
    const shown = interactive
      ? (await typeInto([["SonarQube Server address", `${fake.url}/`], ["Token", TOKEN]], [shell.command, download(shell)])).stdout
      : Object.values(await script(shell, { SONAR_TOKEN: TOKEN }, `${fake.url}/\n`)).join();
    assert.equal(JSON.parse(readFileSync(join(folder, DATA), "utf8")).url, fake.url);
    assert.ok(!shown.includes(TOKEN), "the token is not shown");
  });

  test(`${shell.name}: the address as an argument gives the same data.json as the executor (Server)`, options, async () => {
    await compare(shell, serverRoutes(), null, 30, true);
  });

  test(`${shell.name}: the organization as an argument gives the same data.json as the executor (Cloud)`, options, async () => {
    const { bundle } = await compare(shell, cloudRoutes(), "acme", 30, true);
    assert.equal(bundle.org, "acme");
  });

  test(`${shell.name}: an argument wins over the environment`, options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    await script(shell, { SONAR_URL: "https://other.invalid", SONAR_ORG: "other", SONAR_TOKEN: TOKEN }, undefined, asArgs(shell, fake.url, null));
    const bundle = JSON.parse(readFileSync(join(folder, DATA), "utf8"));
    assert.deepEqual([bundle.url, bundle.org], [fake.url, null]);
  });

  test(`${shell.name}: an unknown option stops without repeating it`, options, async () => {
    const wrong = interactive ? [`--token=${TOKEN}`] : ["-Token", TOKEN];
    await assert.rejects(script(shell, {}, undefined, wrong), (e: any) => interactive ? !(e.stdout + e.stderr).includes(TOKEN) : true);
    assert.ok(!existsSync(join(folder, DATA)));
    assert.equal(fake.requests.length, 0);
  });

  test(`${shell.name}: with nobody to ask and no token it stops with a message and writes nothing`, options, async () => {
    await assert.rejects(script(shell, {}, undefined, asArgs(shell, fake.url, null)), (e: any) => /Set SONAR_TOKEN/.test(e.stderr) && e.code === 1);
    assert.ok(!existsSync(join(folder, DATA)));
    assert.equal(fake.requests.length, 0);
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

// curl ... | bash: the script itself is on stdin, so nothing can be read from there.
const bash = SHELLS.bash;
if (chosen.includes(bash)) {
  const options = { skip: required || available(bash) ? false : "/bin/bash is not installed" };
  const piped = (args: string) => [bash.command, "-c", `cat ${bash.file} | ${bash.command} -s -- ${args}`];

  test("collect.sh: piped into bash with SONAR_TOKEN set, it collects", options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    await run(bash.command, ["-s", "--", fake.url], { SONAR_TOKEN: TOKEN }, bash.script());
    assert.equal(JSON.parse(readFileSync(join(folder, DATA), "utf8")).url, fake.url);
  });

  test("collect.sh: piped into bash in a terminal, the token is typed at a hidden prompt", options, async () => {
    fake.routes = { ...serverRoutes(), "api/authentication/validate": ok({ valid: true }) };
    download(bash);
    const { stdout } = await typeInto([["Token", TOKEN]], piped(fake.url));
    assert.equal(JSON.parse(readFileSync(join(folder, DATA), "utf8")).url, fake.url);
    assert.ok(!stdout.includes(TOKEN), "the token is not shown");
  });

  test("collect.sh: piped into bash with no terminal and no token, it stops and writes nothing", options, async () => {
    await assert.rejects(run(bash.command, ["-s", "--", fake.url], {}, bash.script()),
      (e: any) => /Set SONAR_TOKEN/.test(e.stderr) && e.code === 1);
    assert.ok(!existsSync(join(folder, DATA)));
    assert.equal(fake.requests.length, 0);
  });

  test("collect.sh: a download cut short runs nothing", options, async () => {
    const whole = bash.script();
    for (const part of [0.5, 0.9, 0.999]) {
      await run(bash.command, ["-s", "--", fake.url], { SONAR_TOKEN: TOKEN }, whole.slice(0, Math.floor(whole.length * part))).catch(() => {});
      assert.equal(fake.requests.length, 0, `cut at ${part}`);
    }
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
