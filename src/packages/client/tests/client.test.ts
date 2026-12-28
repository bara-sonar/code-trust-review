// Port of tests/test_client.py, plus the redirect, address and certificate rules.
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { FakeSonar } from "../../testkit/fakeSonar.ts";
import { Client, connect, parseAddress } from "../client.ts";
import { nodeTransport, TransportError } from "../transport.ts";

let fake: FakeSonar;
beforeEach(async () => { fake = await FakeSonar.start(); });
afterEach(() => fake.close());
const client = (options: any = {}) => new Client(fake.url, "tok123", options);

test("a failed first page is unknown, not empty", async () => {
  fake.routes["api/qualitygates/search"] = [500, {}];
  assert.equal(await client().paged("api/qualitygates/search", "results"), null);
  fake.routes["api/v2/x"] = [403, {}];
  assert.equal(await client().pagedV2("api/v2/x", "items"), null);
});

test("a URL without an http(s) scheme is refused", () => {
  for (const url of ["sonar.example.com", "ftp://sonar.example.com", "localhost:9000"]) assert.throws(() => new Client(url, "t"), RangeError, url);
});

test("@ paths go to the API URL", async () => {
  fake.routes["users/users"] = [200, { users: [1] }];
  const c = new Client("https://sonar.example.test", "t", { apiUrl: fake.url });
  assert.deepEqual(await c.get("@users/users"), { users: [1] });
});

test("the API of SonarQube Cloud is on api.<host>", async () => {
  const seen: string[] = [];
  const c = new Client("https://sonarqube.us", "t", { transport: async (url) => { seen.push(url); return { status: 200, headers: {}, body: "[]" }; } });
  await c.get("@users/users", "", { organizationIds: "u 1" });
  assert.deepEqual(seen, ["https://api.sonarqube.us/users/users?organizationIds=u+1"]);
});

test("a missing or malformed certificate file is refused", () => {
  assert.throws(() => client({ caFile: "no-such-file.pem" }), /no-such-file\.pem/);
  const dir = mkdtempSync(join(tmpdir(), "ca-"));
  writeFileSync(join(dir, "bad.pem"), "not a certificate");
  assert.throws(() => client({ caFile: join(dir, "bad.pem") }), /certificate/i);
  rmSync(dir, { recursive: true });
});

test("the token is sent as a bearer header", async () => {
  await client().get("api/system/status");
  assert.equal(fake.requests[0].headers.authorization, "Bearer tok123");
});

test("organization is added only to org-scoped paths; missing parameters are dropped", async () => {
  const cloud = client({ org: "acme" });
  await cloud.get("api/qualitygates/list");
  await cloud.get("api/settings/values", "", { keys: "a", component: null });
  await client().get("api/qualitygates/list");
  assert.deepEqual(fake.requests.map((r) => r.query), [{ organization: "acme" }, { keys: "a" }, {}]);
});

test("paged follows every page, and keeps what was read when a later one fails", async () => {
  fake.routes["api/projects/search"] = (q) => [200, { components: [Number(q.p)], paging: { total: 3 } }];
  assert.deepEqual(await client().paged("api/projects/search", "components", "", { ps: 1 }), [1, 2, 3]);
  fake.routes["api/projects/search"] = (q) => (q.p === "1" ? [200, { components: [1], paging: { total: 2 } }] : [500, {}]);
  assert.deepEqual(await client().paged("api/projects/search", "components"), [1]);
});

test("errors return null and are recorded", async () => {
  fake.routes["api/system/info"] = [403, {}];
  const c = client();
  assert.equal(await c.get("api/system/info", "2.1,1.10"), null);
  assert.deepEqual(c.usage(), [{ path: "api/system/info", kind: "unlisted", ok: 0, fail: { "403": 1 }, refs: ["1.10", "2.1"] }]);
});

test("a body that is not JSON is returned as text", async () => {
  fake.routes["api/x"] = [200, "pong"];
  assert.deepEqual(await client().get("api/x"), { _text: "pong" });
});

test("on Server the instance's own catalog classifies endpoints", async () => {
  fake.routes["api/webservices/list"] = [200, { webServices: [
    { path: "api/system", actions: [{ key: "status", internal: false }, { key: "info", internal: true }] }] }];
  const c = client();
  await c.loadCatalog();
  assert.deepEqual(["api/system/status", "api/system/info", "api/nope/x", "api/v2/x"].map((p) => c.classify(p)), ["public", "internal", "unlisted", "v2"]);
});

test("on Cloud the documented list classifies endpoints", () => {
  const c = client({ org: "acme" });
  assert.deepEqual(["api/qualitygates/list", "api/navigation/component", "@users/users", "@sca/feature-enabled"].map((p) => c.classify(p)),
    ["public", "undocumented", "public (v2)", "undocumented"]);
});

test("a cancelled client makes no more requests", async () => {
  const c = client();
  c.cancelled = true;
  await assert.rejects(c.get("api/x"), { name: "Cancelled" });
  assert.equal(fake.requests.length, 0);
});

test("a redirect on the same origin is followed; one to another origin never is", async () => {
  const other = await FakeSonar.start();
  fake.routes["api/a"] = [302, {}, { Location: "/api/b" }];
  fake.routes["api/b"] = [200, { ok: 1 }];
  fake.routes["api/away"] = [302, {}, { Location: `${other.url}/api/b` }];
  const c = client();
  assert.deepEqual(await c.get("api/a"), { ok: 1 });
  assert.equal(fake.requests[1].headers.authorization, "Bearer tok123");
  assert.equal(await c.get("api/away"), null);
  assert.equal((c.error as any).status, 302);
  assert.equal(other.requests.length, 0);
  await other.close();
});

test("addresses: a host, host:port or URL; nothing with credentials, a query or spaces", () => {
  assert.deepEqual(parseAddress(" sonar.example.com/ "), [null, "sonar.example.com"]);
  assert.deepEqual(parseAddress("localhost:9000/sonar"), [null, "localhost:9000/sonar"]);
  assert.deepEqual(parseAddress("HTTPS://Sonar.example.com"), ["https", "HTTPS://Sonar.example.com"]);
  for (const bad of ["ftp://x", "http://user:pw@host", "http://host/?a=1", "http://host:abc", "host:99999", "", "two words.example"]) {
    assert.throws(() => parseAddress(bad), RangeError, bad);
  }
});

test("a bare host tries https, then http without the token, then with it", async () => {
  const tried: [string, boolean][] = [];
  const transport: typeof nodeTransport = (url, options) => {
    tried.push([url.split(":")[0], "Authorization" in options.headers]);
    return nodeTransport(url, options);
  };
  fake.routes["api/authentication/validate"] = [200, { valid: true }];
  const [c, answer] = await connect(fake.url.slice("http://".length), "tok123", { transport });
  assert.deepEqual(answer, { valid: true });
  assert.equal(c.triedHttps, true);
  assert.deepEqual(tried, [["https", true], ["http", false], ["http", true]]);
});

test("the token is not sent to an http port that redirects", async () => {
  fake.routes["api/authentication/validate"] = [302, {}];
  const [, answer] = await connect(fake.url.slice("http://".length), "tok123");
  assert.equal(answer, null);
  assert.deepEqual(fake.requests.map((r) => r.headers.authorization), [undefined]);
});

test("an untrusted certificate does not fall back to http", async () => {
  const transport = async () => { throw new TransportError("cert", "self signed"); };
  const [c, answer] = await connect("sonar.example.test", "t", { transport });
  assert.deepEqual([c.url, c.triedHttps, answer], ["https://sonar.example.test", false, null]);
});

test("SonarQube Cloud is https only", async () => {
  const seen: string[] = [];
  const transport = async (url: string) => { seen.push(url.split(":")[0]); throw new TransportError("connect", "refused"); };
  await connect("sonarcloud.io", "t", { org: "o", transport });
  assert.deepEqual(seen, ["https"]);
});

test("a proxy from the environment is used, unless the host is excluded", async () => {
  const asked: string[] = [];
  const proxy = createServer((req, res) => { asked.push(req.url!); res.end("{}"); }).listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const saved = { ...process.env };
  Object.assign(process.env, { http_proxy: `http://127.0.0.1:${(proxy.address() as any).port}`, no_proxy: "127.0.0.1", NO_PROXY: "127.0.0.1" });
  try {
    await new Client("http://sonar.example.invalid", "t").get("api/x");
    await client().get("api/y");
  } finally {
    process.env = saved;
    proxy.close();
  }
  assert.deepEqual(asked, ["http://sonar.example.invalid/api/x"]);
  assert.equal(fake.requests[0].path, "api/y");
});
