// Port of tests/test_collect.py: collect() driven by a real Client against a local fake server.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { Client } from "../../client/client.ts";
import { FakeSonar, type Route } from "../../testkit/fakeSonar.ts";
import { cloudRoutes, ok, page, PROJECT, RULES, serverRoutes } from "../../testkit/routes.ts";
import { collect } from "../collect.ts";

let fake: FakeSonar;
beforeEach(async () => { fake = await FakeSonar.start(); });
afterEach(() => fake.close());

function run(routes: Record<string, Route>, org: string | null = null, sample = 30) {
  fake.routes = routes;
  return collect(new Client(fake.url, "tok", { org, apiUrl: fake.url }), sample, { log: () => {} }) as Promise<any>; // tests reach into the result
}
const queries = (path: string) => fake.requests.filter((r) => r.path === path).map((r) => r.query);

test("server: instance, projects, gates, profiles and permissions", async () => {
  const d = await run(serverRoutes());
  assert.deepEqual([d.cloud, d.org], [false, null]);
  assert.deepEqual(d.status, { version: "2025.1" });
  assert.deepEqual(d.bindings, [{ id: "b1" }]);
  assert.deepEqual(d.settings, { "sonar.forceAuthentication": "true" });
  assert.deepEqual(d.users, [{ login: "v2user" }]);
  assert.deepEqual(d.projects, [PROJECT]);
  assert.deepEqual(d.measures, { a: { ncloc: "900", ncloc_language_distribution: "java=900;py=10", new_lines: "5" } });
  assert.deepEqual(d.lang_loc, { java: 900, py: 10 });
  assert.deepEqual(d.main_langs, ["java"]);
  const [def, team] = d.gates;
  assert.ok(!("projects" in def));
  assert.deepEqual(team, { name: "Team", isDefault: false, isBuiltIn: false, projects: ["a"],
    conditions: [{ metric: "new_coverage", op: "LT", error: "80" }], caycStatus: "compliant", delegUsers: 2, delegGroups: 1 });
  assert.deepEqual(d.profile_deltas, { copy: { missing: 2, extra: 1, sonarWay: 3 } });
  assert.deepEqual(d.perm_groups.map((g: any) => g.name), ["admins", "idle"]);
  assert.deepEqual(d.perm_users.map((u: any) => u.login), ["root"]);
  assert.deepEqual(d.views, [{ key: "pf", qualifier: "VW", selectionMode: "REGEXP", analysisDate: "2026-01-02T00:00:00+0000" },
    { key: "app", qualifier: "APP", analysisDate: "2026-01-02T00:00:00+0000" }]);
  assert.deepEqual(d.ncd, { type: "PREVIOUS_VERSION" });
  assert.match(d.collectedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0000$/);
  assert.deepEqual(d.transport, { scheme: "http", tried_https: false });
});

test("server: the sampled project deep dive", async () => {
  const { sample } = await run(serverRoutes());
  assert.deepEqual(sample, [{
    key: "a", name: "Alpha", branches: [{ name: "main" }], prs: [{ key: "7" }],
    analyses: [{ date: "2026-01-03T00:00:00+0000", version: "1.2", ci: null }],
    gateStatus: { status: "OK" }, settings: { "sonar.exclusions": ["gen/**"] },
    permUsers: 1, permGroups: 1, ncd: { type: "NUMBER_OF_DAYS", value: "30" },
    durations: [4200], qgWait: true, webhooks: [{ name: "chat" }] }]);
});

test("every endpoint is recorded, and progress is reported", async () => {
  fake.routes = serverRoutes();
  const seen: [number, number][] = [];
  const stages: string[] = [];
  const d: any = await collect(new Client(fake.url, "tok"), 30, { log: (m) => stages.push(m.split(" ")[0]), progress: (a, b) => seen.push([a, b]) });
  const usage = Object.fromEntries(d.api_usage.map((u: any) => [u.path, u]));
  assert.deepEqual(usage["api/system/status"], { path: "api/system/status", kind: "public", ok: 1, fail: {}, refs: ["1.1"] });
  assert.equal(usage["api/rules/search"].ok, 2);
  assert.deepEqual(seen, [[0, 1], [1, 1]]);
  assert.deepEqual(stages, ["instance…", "permissions…", "projects…", "quality", "quality", "portfolios", "deep-dive"]);
});

test("users fall back to the v1 list", async () => {
  const routes = serverRoutes();
  delete routes["api/v2/users-management/users"];
  assert.deepEqual((await run(routes)).users, [{ login: "v1user" }]);
});

test("cloud: the organisation is sent on org-scoped calls", async () => {
  await run(cloudRoutes(), "acme");
  for (const path of ["api/projects/search", "api/qualitygates/list", "api/qualityprofiles/search", "api/permissions/groups", "api/user_groups/search", "api/rules/search"]) {
    assert.deepEqual(new Set(queries(path).map((q) => q.organization)), new Set(["acme"]), path);
  }
  assert.deepEqual(queries("api/webservices/list"), []);
});

test("cloud: users, New Code, CI and SCA", async () => {
  const d = await run(cloudRoutes(), "acme");
  assert.deepEqual(d.org_v2, { id: "uuid-1", uuidV4: "uuid-1" });
  assert.equal(queries("users/users")[0].organizationIds, "uuid-1");
  assert.equal(queries("users/roles")[0].principalIds, "g1,g2");
  assert.deepEqual(d.users.map((u: any) => u.sonarQubeLastConnectionDate), ["2026-01-02T03:04:05+0000", null]);
  const [sample] = d.sample;
  assert.deepEqual(sample.ncd, { type: "NUMBER_OF_DAYS", value: "30" });
  assert.equal(sample.analyses[0].ci, "GitHub Actions");
  assert.equal(sample.autoscan, false);
  assert.deepEqual(d.features, ["sca"]);
});

test("cloud: members fall back to the v1 search", async () => {
  const routes = cloudRoutes();
  delete routes["users/users"];
  routes["api/organizations/search_members"] = page("users", [{ login: "member" }]);
  assert.deepEqual((await run(routes, "acme")).users, [{ login: "member" }]);
});

test("over 300 projects use the batch measures endpoint", async () => {
  const keys = Array.from({ length: 301 }, (_, i) => `p${i}`);
  const routes = serverRoutes();
  routes["api/projects/search"] = page("components", keys.map((key) => ({ key })));
  routes["api/measures/search"] = (q) => ok({ measures: q.projectKeys.split(",").map((component) => ({ component, metric: "ncloc", value: "10" })) });
  const d = await run(routes, null, 0);
  assert.equal(Object.keys(d.measures).length, 301);
  assert.deepEqual(d.measures.p300, { ncloc: "10" });
  assert.deepEqual(queries("api/measures/search").map((q) => q.projectKeys.split(",").length).sort((a, b) => a - b), [1, 100, 100, 100]);
  assert.deepEqual(queries("api/measures/component"), []);
});

test("the Projects page endpoint is used when project search is forbidden", async () => {
  const routes = serverRoutes();
  routes["api/projects/search"] = [403, {}];
  routes["api/components/search_projects"] = page("components", [{ key: "a", analysisDate: "2026-01-03T00:00:00+0000" }]);
  assert.equal((await run(routes, null, 0)).projects[0].lastAnalysisDate, "2026-01-03T00:00:00+0000");
});

test("server with everything refused reads as unknown, with every key present", async () => {
  const d = await run({ "api/system/info": [403, {}] });
  for (const key of ["status", "upgrades", "sysinfo", "plugins", "alm", "bindings", "github_cfg", "gitlab_cfg", "license", "features", "users",
    "settings", "webhooks", "groups", "perm_groups", "perm_users", "templates", "projects", "gates", "profiles", "views", "ncd", "ce"]) {
    assert.equal(d[key], null, key);
  }
  assert.deepEqual([d.measures, d.sample], [{}, []]);
});

test("cloud with everything refused reads as unknown", async () => {
  const d = await run({}, "acme");
  for (const key of ["organization", "org_v2", "users", "features", "settings", "gates", "profiles", "projects"]) assert.equal(d[key], null, key);
});

test("refused per-project and per-gate calls read as unknown", async () => {
  for (const [routes, org] of [[serverRoutes(), null], [cloudRoutes(), "acme"]] as const) {
    for (const path of ["api/project_branches/list", "api/project_pull_requests/list", "api/project_analyses/search", "api/qualitygates/project_status",
      "api/settings/values", "api/permissions/users", "api/permissions/groups", "api/new_code_periods/show", "api/ce/activity",
      "api/qualitygates/search", "api/qualitygates/search_users", "api/qualitygates/search_groups", "api/rules/search", "api/webhooks/list"]) {
      routes[path] = [403, {}];
    }
    const d = await run(routes, org);
    for (const key of ["branches", "prs", "analyses", "gateStatus", "settings", "permUsers", "permGroups", "ncd", "durations", "webhooks"]) {
      assert.equal(d.sample[0][key], null, `${org} ${key}`);
    }
    const team = d.gates[1];
    assert.deepEqual([team.projects, team.delegUsers, team.delegGroups], [null, null, null]);
    assert.deepEqual(d.profile_deltas, {});
  }
});

function newSignals() {
  const routes = serverRoutes();
  routes["api/webservices/list"] = ok({ webServices: [
    { path: "api/rules", actions: [{ key: "repositories" }, { key: "search" }] }, { path: "api/issues", actions: [{ key: "search" }] },
    { path: "api/plugins", actions: [{ key: "updates" }] }, { path: "api/user_tokens", actions: [{ key: "search" }] },
    { path: "api/notifications", actions: [{ key: "list" }] }] });
  routes["api/plugins/installed"] = ok({ plugins: [{ key: "extra", name: "Extra", type: "EXTERNAL" }] });
  routes["api/plugins/updates"] = ok({ plugins: [{ key: "extra", updates: [{ status: "COMPATIBLE" }] }, { key: "x" }] });
  routes["api/rules/repositories"] = ok({ repositories: [{ key: "extra" }, { key: "external_eslint" }, { key: "java" }] });
  routes["api/notifications/list"] = ok({ notifications: [{ type: "NewAlerts" }] });
  routes["api/v2/users-management/users"] = page("users", [{ login: "dev", lastConnectionDate: "2099-01-01T00:00:00+0000" }]);
  routes["api/user_tokens/search"] = ok({ userTokens: [{ name: "SonarLint on laptop" }] });
  routes["api/rules/search"] = (q) => (q.facets ? ok({ rules: [], facets: [{ property: "repositories", values: [{ val: "extra", count: 5 }] }] })
    : page("rules", RULES[q.qprofile].map((key) => ({ key }))));
  return routes;
}

test("plugin rules, updates, IDE tokens and repositories", async () => {
  const d = await run(newSignals());
  assert.deepEqual(d.plugin_updates, ["extra"]);
  assert.deepEqual(d.plugin_rules, { extra: 10 }); // two profiles in use, 5 active rules each
  assert.deepEqual(d.ide_tokens, { checked: 1, ide: 1 });
  assert.deepEqual(d.rule_repos.map((r: any) => r.key), ["extra", "external_eslint", "java"]);
  assert.deepEqual(d.notifications, [{ type: "NewAlerts" }]);
  assert.equal(queries("api/user_tokens/search")[0].login, "dev");
  const usage = Object.fromEntries(d.api_usage.map((u: any) => [u.path, u.kind]));
  for (const path of ["api/rules/repositories", "api/plugins/updates", "api/user_tokens/search", "api/notifications/list"]) assert.equal(usage[path], "public", path);
});

test("external issues are counted from the rules facet, not from repositories", async () => {
  const routes = newSignals();
  routes["api/issues/search"] = ok({ issues: [], facets: [{ property: "rules", values: [{ val: "external_eslint:no-undef", count: 3 },
    { val: "external_eslint:semi", count: 2 }, { val: "java:S100", count: 9 }] }] });
  const d = await run(routes);
  assert.deepEqual(d.external_issues, { external_eslint: 5 });
  assert.equal(queries("api/issues/search")[0].facets, "rules");
  assert.equal(d.api_usage.find((u: any) => u.path === "api/issues/search").kind, "public");
  routes["api/issues/search"] = ok({ issues: [], facets: [{ property: "rules", values: [] }] });
  assert.deepEqual((await run(routes)).external_issues, {});
});

test("unreadable new endpoints and unmatched plugins", async () => {
  assert.equal((await run(newSignals())).external_issues, null);
  const routes = newSignals();
  routes["api/rules/repositories"] = ok({ repositories: [{ key: "java" }] });
  assert.deepEqual((await run(routes)).plugin_rules, { extra: null });
  const d = await run(serverRoutes());
  for (const key of ["plugin_updates", "rule_repos", "notifications", "plugin_rules", "ide_tokens"]) assert.equal(d[key], null, key);
});

test("cloud skips server-only calls", async () => {
  const d = await run(cloudRoutes(), "acme");
  assert.ok(!("plugin_rules" in d));
  assert.deepEqual(queries("api/plugins/updates"), []);
});

test("gate wait is read from the main branch task, not the newest one", async () => {
  const routes = serverRoutes();
  routes["api/project_branches/list"] = ok({ branches: [{ name: "main", isMain: true }, { name: "feature/x" }] });
  routes["api/ce/activity"] = ok({ tasks: [{ id: "feat", executionTimeMs: 100, branch: "feature/x", branchType: "BRANCH" },
    { id: "main", executionTimeMs: 100, branch: "main", branchType: "BRANCH" }] });
  routes["api/ce/task"] = (q) => ok({ task: { scannerContext: q.id === "main" ? "sonar.qualitygate.wait=true" : "x" } });
  assert.equal((await run(routes)).sample[0].qgWait, true);
});
