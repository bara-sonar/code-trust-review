// Port of tests/test_checks.py and the check parts of tests/test_empty_org.py.
import assert from "node:assert/strict";
import { test } from "node:test";

import { QUESTIONS } from "../../content/sheet.ts";
import { data, emptyOrg, gate, project, sampled } from "../../testkit/fixtures.ts";
import { basics } from "../facts.ts";
import { Review, who } from "../review.ts";

const run = (d: any, developers?: number, repos?: number) => new Review(QUESTIONS, d, developers, repos).run();
const answers = (d: any, developers?: number, repos?: number): Record<string, any> =>
  Object.fromEntries(Object.entries(run(d, developers, repos)).map(([ref, [a]]) => [ref, a]));
const pick = (d: any, ...refs: string[]) => { const got = answers(d); return refs.map((r) => got[r]); };
const got = (d: any, ref: string, developers?: number, repos?: number) => run(d, developers, repos)[ref as `${number}.${number}`]!;
const RECENT = "2025-06-20T00:00:00+0000";
const OLD = "2024-01-01T00:00:00+0000";

test("gate usage questions are pending when gate projects are unknown", () => {
  const d = data({ projects: [project("a"), project("b")], measures: { a: { alert_status: "OK" } },
    gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true }), gate("Team", { projects: null })] });
  assert.deepEqual(pick(d, "3.5", "3.7", "5.8"), [null, null, null]);
});

test("half-readable project permissions are pending", () => {
  assert.equal(answers(data({ sample: [sampled("p1", { permGroups: null })] }))["5.7"], null);
});

test("an unknown project list scores nothing", () => {
  const a = answers(data({ projects: null, alm: { github: [{ key: "gh" }] } }), undefined, 10);
  assert.deepEqual([a["1.3"], a["1.5"], a["2.6"]], [null, null, null]);
});

test("ages are measured from collection time, not today", () => {
  const d = data({ projects: [project("a", "2025-06-28T12:00:00+0000")] });
  assert.deepEqual(got(d, "5.2"), ["Yes", "Most recent analysis 2 day(s) ago; 1 projects analysed in the last 7 days."]);
  assert.equal(got(d, "5.1")[0], "No");
});

test("nobody active is not counted as everybody", () => {
  const users = Array.from({ length: 400 }, (_, i) => ({ login: `u${i}`, lastConnectionDate: OLD }));
  assert.equal(answers(data({ users }), 400)["1.2"], "No");
});

const profile = (key: string, over: any = {}) => ({ key, name: key, language: "java", isBuiltIn: false, parentKey: null, projectCount: 1, ...over });
const copied = (profiles: any[], profile_deltas: any) => answers(data({ profiles, main_langs: ["java"], profile_deltas }))["4.1"];

test("copied profiles without a usable delta are pending", () => {
  const profiles = [profile("sway", { isBuiltIn: true, name: "Sonar way" }), profile("copy")];
  assert.equal(copied(profiles, {}), null);
  assert.equal(copied(profiles, { copy: { missing: 0, extra: 3, sonarWay: 0 } }), null);
});

test("inherited and unused profiles are fine", () => {
  const profiles = [profile("sway", { isBuiltIn: true }), profile("child", { parentKey: "sway" }), profile("idle", { projectCount: 0 })];
  assert.equal(copied(profiles, {}), "Yes");
});

test("size is pending without any lines of code", () => {
  assert.equal(answers(data({ measures: { a: { alert_status: "OK" }, b: {} } }))["5.3"], null);
});

test("unknown New Code types are left out of the ratio", () => {
  const sample = [sampled("a"), sampled("b", { ncd: { type: "?" } }), sampled("c", { ncd: null })];
  sample[0].analyses = [{ date: "2025-06-01T00:00:00+0000", version: "1" }, { date: "2025-06-02T00:00:00+0000", version: "2" }];
  const [answer, evidence] = got(data({ sample }), "5.4");
  assert.equal(answer, "Yes");
  assert.ok(evidence.startsWith("1/1 sampled projects"), evidence);
  assert.equal(answers(data({ sample: [sampled("p1", { ncd: { type: "?" } })] }))["5.4"], null);
});

test("custom gates with unknown CaYC status are not credited", () => {
  const d = data({ gates: [gate("Team", { isDefault: true, caycStatus: null }), gate("Other", { projects: ["a"], caycStatus: "compliant" })] });
  assert.deepEqual(pick(d, "3.1", "3.2"), [null, null]);
});

test("no PR analysis is only certain on Community Server", () => {
  const sample = () => [sampled("p1", { prs: null })];
  assert.equal(answers(data({ sample: sample(), sysinfo: { System: { Edition: "Community" } } }))["1.6"], "No");
  assert.equal(answers(data({ sample: sample(), sysinfo: { System: { Edition: "Enterprise" } } }))["1.6"], null);
  assert.equal(answers(data({ sample: sample(), cloud: true, org: "o" }))["1.6"], null);
});

test("unreadable sources are pending", () => {
  assert.deepEqual(pick(data({ cloud: true, org: "o", organization: null }), "1.5", "2.5"), [null, null]);
  assert.equal(answers(data({ users: null, groups: null, settings: null }))["2.5"], null);
  assert.equal(answers(data({ views: null }))["6.2"], null);
  assert.equal(answers(data({ views: null, cloud: true, org: "o" }))["6.2"], "N/A");
});

test("a licence without a line count does not crash", () => {
  const facts = Object.fromEntries(basics(data({ license: { maxLoc: 1000000 }, measures: { a: { ncloc: "1500" } } })));
  assert.equal(facts["Lines of code"], "1,500 (sum of main branches)");
});

test("active users are counted from either sign-in field", () => {
  const seen = "2025-06-29T00:00:00+0000";
  const users = [{ lastConnectionDate: seen, sonarLintLastConnectionDate: seen },
    { sonarQubeLastConnectionDate: seen, sonarLintLastConnectionDate: null },
    { sonarQubeLastConnectionDate: seen, sonarLintLastConnectionDate: null }];
  assert.ok(got(data({ users }), "1.10")[1].startsWith("1 of 3 active users"));
});

test("New Code focus is pending if a possibly used gate lacks it", () => {
  const d = data({ gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true }), gate("Old", { projects: null, conditions: [] })] });
  assert.equal(answers(d)["3.3"], null);
});

test("a typical healthy server", () => {
  const analyses = [27, 28].map((day) => ({ date: `2025-06-${day}T00:00:00+0000`, version: String(day), ci: "GitHub Actions" }));
  const d = data({
    status: { version: "2025.1" }, sysinfo: { System: { Edition: "Enterprise", "Force authentication": true } },
    upgrades: { installedVersionActive: true, upgrades: [] }, plugins: [], alm: { github: [{ key: "gh" }] },
    bindings: [1, 2], projects: [project("a"), project("b")], settings: { "sonar.scim.enabled": "true" },
    measures: { a: { ncloc: "600000", ncloc_language_distribution: "java=600000", alert_status: "ERROR" } },
    lang_loc: { java: 600000 }, templates: { permissionTemplates: [{ name: "Default" }] },
    gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true })], views: [{ qualifier: "VW", selectionMode: "REGEXP" }],
    groups: [{ name: "admins", membersCount: 2 }],
    perm_groups: [{ name: "admins", permissions: ["admin", "gateadmin", "profileadmin"] }], perm_users: [],
    sample: [sampled("p1", { analyses, prs: [{}], branches: [{}, {}], qgWait: true, durations: [20 * 60000] })],
  });
  const a = answers(d, undefined, 2);
  const expected: Record<string, string> = { "1.1": "Yes", "1.3": "Yes", "1.4": "Yes", "1.5": "Yes", "1.6": "Yes", "1.7": "Yes",
    "1.9": "Yes", "1.13": "Yes", "2.1": "Yes", "2.2": "Yes", "2.3": "Yes", "2.4": "Partial", "2.5": "Yes", "2.7": "N/A", "3.1": "Yes",
    "3.2": "N/A", "3.3": "Yes", "3.5": "Yes", "3.6": "No", "3.7": "No", "3.8": "Yes", "5.1": "No", "5.2": "Yes", "5.3": "Partial",
    "5.4": "Yes", "5.5": "Yes", "5.6": "Yes", "5.7": "Yes", "5.8": "No", "6.1": "Partial", "6.2": "Yes" };
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((ref) => [ref, a[ref]])), expected);
  assert.deepEqual([a["1.2"], a["1.8"], a["7.1"]], [null, null, null]);
});

test("failed per-project fetches give no score", () => {
  assert.deepEqual(pick(data({ sample: [sampled("p1", { analyses: null, branches: null })] }), "1.4", "5.5", "5.6", "5.4"), [null, null, null, null]);
});

test("the DevOps platform is pending when settings are not readable", () => {
  assert.equal(answers(data({ alm: null }))["1.5"], null);
  assert.equal(answers(data({ alm: { github: [] } }))["1.5"], "No");
});

test("binding coverage needs bindings or onboarding counts", () => {
  const d = (over: any = {}) => data({ alm: { github: [{ key: "gh" }] }, bindings: null, projects: [project("a")], ...over });
  assert.equal(answers(d())["1.5"], null);
  assert.equal(answers(d({ sysinfo: { Onboarding: { "Bound Projects (GitHub)": 1 } } }))["1.5"], "Yes");
});

test("performance is pending only when there is something huge to judge", () => {
  assert.equal(answers(data({ measures: { a: { ncloc: "500000" } } }))["5.3"], null);
  assert.equal(answers(data({ measures: { a: { ncloc: "499999" } } }))["5.3"], "Yes");
});

test("admin groups of unknown size are only Partial", () => {
  for (const groups of [null, []]) {
    const [answer, evidence] = got(data({ groups, perm_groups: [{ name: "admins", permissions: ["admin"] }] }), "2.3");
    assert.equal(answer, "Partial");
    assert.match(evidence, /member counts were unreadable/);
  }
  assert.equal(answers(data({ groups: null, perm_groups: [{ name: "sonar-users", permissions: ["admin"] }] }))["2.3"], "No");
});

test("editions without portfolios are not applicable", () => {
  for (const edition of ["Community", "Developer"]) {
    assert.equal(answers(data({ views: null, sysinfo: { System: { Edition: edition } } }))["6.2"], "N/A", edition);
  }
});

test("active accounts score adoption without a developer count", () => {
  const users = [...Array(7).fill({ lastConnectionDate: RECENT }), ...Array(3).fill({ lastConnectionDate: OLD })];
  const [answer, evidence] = got(data({ users }), "1.2");
  assert.equal(answer, "Yes");
  assert.match(evidence, /7 during the last 90/);
  assert.equal(got(data({ users: [{ login: "a" }] }), "1.2")[0], null);
});

test("coverage uses the share analysed in the last 30 days and says so", () => {
  const d = data({ projects: [project("a"), project("b", OLD)] });
  const [answer, evidence] = got(d, "1.3");
  assert.equal(answer, "Partial");
  assert.match(evidence, /last 30 days/);
  assert.equal(got(d, "1.3", undefined, 2)[0], "Yes");
});

test("notifications: webhooks, else the DevOps binding", () => {
  assert.equal(got(data({ webhooks: [{}] }), "1.8")[0], "Yes");
  assert.equal(got(data({ webhooks: [], sample: [sampled("p1", { webhooks: [{}] })] }), "1.8")[0], "Yes");
  assert.equal(got(data({ webhooks: [], alm: { github: [{}] }, sample: [sampled()] }), "1.8")[0], "Partial");
  assert.equal(got(data({ webhooks: [], alm: {} }), "1.8")[0], "No");
  assert.equal(got(data({ webhooks: null }), "1.8")[0], null);
});

test("IDE token names are a labelled proxy, and no signal says so", () => {
  const [answer, evidence] = got(data({ users: [{ login: "a" }], ide_tokens: { checked: 10, ide: 4 } }), "1.10");
  assert.equal(answer, "Yes");
  assert.match(evidence, /proxy/);
  const none = got(data({ users: [{ login: "a" }] }), "1.10");
  assert.equal(none[0], null);
  assert.match(none[1], /no honest signal/);
});

test("reporting signals", () => {
  const d = data({ views: [{ qualifier: "VW", analysisDate: RECENT }], webhooks: [{}] });
  assert.deepEqual(pick(d, "1.11", "6.3", "6.4"), ["Yes", "Yes", "Yes"]);
  assert.equal(got(data({ views: [], webhooks: [] }), "1.11")[0], "No");
  assert.equal(got(data({ views: [{ qualifier: "VW", analysisDate: OLD }] }), "6.4")[0], "No");
  assert.equal(got(data({ views: [{ qualifier: "VW" }] }), "6.4")[0], null);
  assert.equal(got(data({ webhooks: [] }), "6.3")[0], null);
});

const plugins = [{ name: "Extra", key: "extra", type: "EXTERNAL", version: "1" }];

test("external issue imports and plugins count as other tools", () => {
  assert.equal(got(data({ external_issues: { external_eslint: 12 } }), "1.12")[0], "Yes");
  assert.equal(got(data({ plugins }), "1.12")[0], "Yes");
  assert.equal(got(data({ rule_repos: [{ key: "java" }], plugins: [] }), "1.12")[0], null);
});

test("a plugin with no active rules is noise; who installed it is never answered", () => {
  const [answer, evidence] = got(data({ plugins, plugin_rules: { extra: 0 } }), "2.9");
  assert.equal(answer, "No");
  assert.match(evidence, /candidates for removal/);
  assert.equal(got(data({ plugins, plugin_rules: { extra: 12 } }), "2.9")[0], "Yes");
  assert.equal(got(data({ plugins, plugin_rules: { extra: null } }), "2.9")[0], null);
  const who2 = got(data({ plugins, plugin_updates: ["extra"] }), "2.8");
  assert.equal(who2[0], null);
  assert.match(who2[1], /update available/);
});

test("gate levels", () => {
  const d = (strict: number) => data({ projects: Array.from({ length: 20 }, (_, i) => project(`p${i}`)),
    gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true }), gate("Strict", { projects: Array.from({ length: strict }, (_, i) => `p${i}`) })] });
  assert.equal(got(d(6), "3.9")[0], "Yes");
  assert.equal(got(d(1), "3.9")[0], "Partial");
  assert.equal(got(d(0), "3.9")[0], "No");
});

test("AI and SCA signals", () => {
  assert.equal(got(data({ settings: { "sonar.ai.suggestions.enabled": "ENABLED_FOR_ALL_PROJECTS" } }), "7.1")[0], "Yes");
  assert.equal(got(data({ gates: [gate("g", { isDefault: true, isAiCodeSupported: true })] }), "7.5")[0], "Yes");
  assert.equal(got(data({ projects: [{ ...project("a"), containsAiCode: true }] }), "7.1")[0], "Yes");
  const off = data({ settings: {}, gates: [gate("g", { isDefault: true })] });
  assert.deepEqual(pick(off, "7.5", "7.1"), [null, null]);
  assert.equal(got(data({ sysinfo: { System: { Edition: "Community" } } }), "7.5")[0], "N/A");
  assert.equal(got(data({ features: ["sca"] }), "8.1")[0], "Yes");
  assert.equal(got(data({ features: [] }), "8.1")[0], null);
  for (const ref of ["7.2", "7.3", "7.4", "7.6", "8.2", "8.3", "8.4"]) assert.equal(got(data(), ref)[0], null, ref);
});

test("no wait flag is No unless pull requests reach a bound platform", () => {
  const sample = () => [sampled("p1", { qgWait: false, prs: [{}] })];
  assert.equal(got(data({ sample: sample(), alm: {} }), "1.7")[0], "No");
  assert.equal(got(data({ sample: sample(), alm: { github: [{}] } }), "1.7")[0], "Partial");
});

test("who reads naturally, with no list syntax in permission evidence", () => {
  assert.equal(who(["sonar-administrators"], []), "the sonar-administrators group; no individual users");
  assert.equal(who([], []), "no groups; no individual users");
  assert.equal(who(["a", "b"], ["bob"]), "the groups a, b; the user bob");
  const d = data({ groups: [{ name: "sonar-administrators", membersCount: 1 }],
    perm_groups: [{ name: "sonar-administrators", permissions: ["admin", "gateadmin", "profileadmin"] }], perm_users: [] });
  for (const ref of ["1.9", "2.3", "3.8"]) assert.doesNotMatch(got(d, ref)[1], /[[\]{}]/, ref);
  assert.match(got(d, "1.9")[1], /the sonar-administrators group; no individual users/);
});

// ---- a brand-new organisation must not read as a healthy one

test("built-in external repositories do not prove other tools", () => {
  const [answer, evidence] = got(emptyOrg(), "1.12");
  assert.equal(answer, null);
  assert.match(evidence, /not evidence/);
  assert.equal(got({ ...emptyOrg(), external_issues: { external_bandit: 4 } }, "1.12")[0], "Yes");
  assert.equal(got({ ...emptyOrg(), plugins: [{ name: "Extra", key: "extra", type: "EXTERNAL" }] }, "1.12")[0], "Yes");
  assert.equal(got({ ...emptyOrg(), external_issues: null }, "1.12")[0], null);
});

test("an empty project list is not unreadable", () => {
  assert.deepEqual(got(emptyOrg(), "1.3"), ["No", "No projects analysed yet: the organisation has 0 projects."]);
  assert.equal(got(emptyOrg(), "5.2")[0], "No");
  for (const ref of ["1.3", "5.1", "5.2", "1.13", "2.6", "5.8", "3.9"]) assert.doesNotMatch(got(emptyOrg(), ref)[1], /not readable/, ref);
  for (const ref of ["1.3", "5.1", "5.2"]) assert.deepEqual(got({ ...emptyOrg(), projects: null }, ref), [null, "Project list not readable."], ref);
});

test("per-project questions stay out of the score of an empty organisation", () => {
  for (const ref of ["1.4", "1.6", "1.13", "3.5", "5.1", "5.3", "5.4", "5.5", "5.6", "5.7"]) {
    const [answer, evidence] = got(emptyOrg(), ref);
    assert.equal(answer, null, ref);
    assert.match(evidence, /No analysed projects yet/, ref);
  }
});

test("no usage overclaims and no positive from defaults", () => {
  const a = run(emptyOrg());
  assert.equal(a["1.8"][0], null);
  assert.doesNotMatch(a["1.8"][1].replace("no results to reach", ""), /reach pull requests/);
  assert.equal(a["4.2"][0], null);
  assert.doesNotMatch(a["4.2"][1], /All are in use/);
  assert.equal(a["3.7"][0], "N/A");
  assert.doesNotMatch(a["3.7"][1], /Every custom gate/);
  assert.equal(a["3.3"][0], null);
  assert.doesNotMatch(a["3.3"][1], /in use focus/);
  assert.deepEqual([a["3.1"][0], a["4.1"][0], a["3.6"][0], a["1.2"][0], a["1.10"][0]], ["Yes", null, "N/A", null, null]);
});

test("a server binding with no projects is unknown", () => {
  assert.equal(got(data({ projects: [], alm: { github: [{ key: "gh" }] }, bindings: [] }), "1.5")[0], null);
});

test("no custom gates with real projects is still a good sign", () => {
  const d = { ...emptyOrg(), projects: [project("a")], sample: [sampled("a")] };
  assert.deepEqual(pick(d, "3.7", "3.6"), ["No", "No"]);
});

test("the built-in AI gate is not AI usage; a used or custom one is", () => {
  const ai = (over: any) => ({ name: "Sonar way for Agentic AI", isBuiltIn: true, isAiCodeSupported: true, isDefault: false, projects: [], ...over });
  const withGate = (g: any) => run({ ...emptyOrg(), gates: [gate("Sonar way", { isDefault: true }), g] });
  const builtin = withGate(ai({}));
  assert.doesNotMatch(builtin["7.1"][1], /AI Code Assurance/);
  assert.notEqual(builtin["7.5"][0], "Yes");
  for (const g of [ai({ projects: ["p1"] }), ai({ name: "Our AI gate", isBuiltIn: false })]) assert.match(withGate(g)["7.1"][1], /AI Code Assurance/);
});

test("a configured but unbound DevOps platform does not reach pull requests", () => {
  const d = data({ alm: { github: [{ key: "gh" }] }, bindings: [], webhooks: [], projects: [project("p1")], sample: [sampled("p1")] });
  const [answer, evidence] = got(d, "1.8");
  assert.equal(answer, "No");
  assert.match(evidence, /no project is bound/);
});

test("one analysis cannot show that the version never changes", () => {
  const one = sampled("p1", { analyses: [{ date: "2025-06-29T10:00:00+0000", version: "1.0" }] });
  const [answer, evidence] = got(data({ projects: [project("p1")], sample: [one] }), "5.4");
  assert.equal(answer, null);
  assert.doesNotMatch(evidence, /never changes/);
});

// ---- Python behaviour the evidence text relies on

test("percentages and decimals round half to even, as Python does", () => {
  const projects = Array.from({ length: 8 }, (_, i) => project(`p${i}`, i < 1 ? RECENT : OLD));
  assert.match(got(data({ projects }), "1.3")[1], /\(12%\)/); // 12.5% is "12%" in Python
});
