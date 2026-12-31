// The commands the opening screen shows. The expected texts are written out here: they are what a customer pastes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import { detectOs, guide, type Choices } from "../commands.ts";

const RELEASE = "https://github.com/bara-sonar/code-trust-review/releases/latest/download";
const chosen = (over: Partial<Choices> = {}): Choices =>
  ({ product: "server", region: "eu", address: "sonarqube.example.com", org: "my-org", os: "unix", ...over });

function methods(over: Partial<Choices> = {}) {
  const made = guide(chosen(over));
  assert.ok("methods" in made, "problem" in made ? made.problem : "");
  return Object.fromEntries(made.methods.map((m) => [m.id, m]));
}
const quick = (over: Partial<Choices> = {}) => methods(over).quick.blocks[0].code;
const allCode = (over: Partial<Choices> = {}) => Object.values(methods(over)).flatMap((m) => m.blocks.map((b) => b.code)).join("\n");

test("macOS and Linux: one pipe into bash, with the address or the organization", () => {
  assert.equal(quick(), `curl -fsSL ${RELEASE}/collect.sh | bash -s -- sonarqube.example.com`);
  assert.equal(quick({ product: "cloud" }), `curl -fsSL ${RELEASE}/collect.sh | bash -s -- --cloud my-org`);
  assert.equal(quick({ product: "cloud", region: "us" }), `curl -fsSL ${RELEASE}/collect.sh | bash -s -- --cloud my-org --region us`);
});

test("Windows: the script is saved to a file and run from it, never piped into iex", () => {
  const start = `$f = "$env:TEMP\\collect.ps1"; [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; ` +
    `Invoke-WebRequest -UseBasicParsing ${RELEASE}/collect.ps1 -OutFile $f; if ($?) { powershell -ExecutionPolicy Bypass -File $f`;
  assert.equal(quick({ os: "windows" }), `${start} -Url 'sonarqube.example.com' }`);
  assert.equal(quick({ os: "windows", product: "cloud", region: "us" }), `${start} -Org 'my-org' -Region us }`);
  assert.doesNotMatch(allCode({ os: "windows" }), /\biex\b|Invoke-Expression|\birm\b/);
  assert.match(methods({ os: "windows" }).quick.notes.join(" "), /EDR/);
});

test("download, verify, run: checked against SHA256SUMS before it is run, with no chmod", () => {
  const code = allCode();
  assert.match(code, /shasum -a 256 -c SHA256SUMS --ignore-missing/);
  assert.match(code, /^bash collect\.sh sonarqube\.example\.com$/m);
  assert.doesNotMatch(code, /chmod/);
  assert.match(allCode({ os: "windows" }), /Get-FileHash collect\.ps1/);
});

test("unattended: the four pipelines take the token from their secret store and keep the data file", () => {
  const blocks = methods({ product: "cloud", region: "us" }).unattended.blocks;
  for (const [id, secret, keep] of [
    ["github", "${{ secrets.SONAR_REVIEW_TOKEN }}", "actions/upload-artifact@"],
    ["gitlab", "SONAR_TOKEN", "artifacts:"],
    ["azure", "$(SONAR_REVIEW_TOKEN)", "publish: code-trust-review-data.json"],
    ["jenkins", "withCredentials", "archiveArtifacts"],
  ]) {
    const code = blocks.find((b) => b.id === id)!.code;
    assert.ok(code.includes(secret), `${id}: ${secret}`);
    assert.ok(code.includes(keep), `${id}: ${keep}`);
    assert.ok(code.includes("bash collect.sh --cloud my-org --region us"), id);
    assert.ok(code.includes("sha256sum -c SHA256SUMS --ignore-missing"), id);
  }
  assert.match(blocks.find((b) => b.id === "host")!.code, /export SONAR_ORG=my-org\nexport SONAR_REGION=us/);
  assert.match(methods({ os: "windows" }).unattended.blocks.find((b) => b.id === "host")!.code, /\$env:SONAR_URL = 'sonarqube\.example\.com'/);
});

test("no command carries the token", () => {
  for (const os of ["unix", "windows"] as const) assert.doesNotMatch(allCode({ os }), /sq[uap]_|--token|-Token\b|Bearer|Authorization/);
});

test("the address may be typed with a scheme, a port, a context path or a trailing slash", () => {
  assert.ok(quick({ address: " https://ci.example.com:9000/sonarqube/ " }).endsWith(" -- https://ci.example.com:9000/sonarqube"));
  assert.ok(quick({ address: "localhost:9000" }).endsWith(" -- localhost:9000"));
  assert.ok(quick({ address: "http://[::1]:9000" }).endsWith(" -- 'http://[::1]:9000'"));
});

test("what could be read as more than an address or a key gives a message and no command", () => {
  for (const address of ["", "a b", "x;rm -rf ~", "$(id)", "`id`", "a'b", "a|b", "-x", "host/?a=1", "https://u:p@host", "ftp://host", "a&b"]) {
    const made = guide(chosen({ address }));
    assert.ok("problem" in made && made.problem, address);
  }
  for (const org of ["", "a b", "x;id", "-x", "$(id)", "a'b"]) assert.ok("problem" in guide(chosen({ product: "cloud", org })), org);
});

test("the page to create a token is on your own SonarQube", () => {
  const page = (over: Partial<Choices>) => (guide(chosen(over)) as { tokenPage: string }).tokenPage;
  assert.equal(page({}), "https://sonarqube.example.com/account/security");
  assert.equal(page({ address: "http://localhost:9000" }), "http://localhost:9000/account/security");
  assert.equal(page({ product: "cloud" }), "https://sonarcloud.io/account/security");
  assert.equal(page({ product: "cloud", region: "us" }), "https://sonarqube.us/account/security");
});

test("the computer is guessed from the browser", () => {
  assert.equal(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "windows");
  assert.equal(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), "unix");
  assert.equal(detectOs("Mozilla/5.0 (X11; Linux x86_64)"), "unix");
});

test("the shell commands parse", { skip: process.platform === "win32" }, () => {
  for (const over of [{}, { product: "cloud" as const, region: "us" as const }, { address: "http://[::1]:9000" }]) {
    for (const method of Object.values(methods(over))) {
      for (const block of method.blocks.filter((b) => b.shell)) {
        const read = spawnSync("bash", ["-n"], { input: block.code, encoding: "utf8" });
        assert.equal(read.status, 0, `${method.id}: ${read.stderr}`);
      }
    }
  }
});
