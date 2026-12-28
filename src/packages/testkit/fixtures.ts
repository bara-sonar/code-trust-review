// Small collected-data objects for the tests, as tests/fixtures.py. Every call returns a fresh one.
export const COLLECTED_AT = "2025-06-30T12:00:00+0000";

export function data(over: Record<string, any> = {}): any {
  return { cloud: false, url: "https://sonar.example.test", org: null, collectedAt: COLLECTED_AT, ...over };
}

export function gate(name: string, over: Record<string, any> = {}): any {
  const g: any = { name, isDefault: false, isBuiltIn: false, conditions: [{ metric: "new_coverage", op: "LT", error: "80" }], ...over };
  if (!g.isDefault && !("projects" in over)) g.projects = [];
  return g;
}

export function project(key: string, last: string = "2025-06-29T12:00:00+0000"): any {
  return { key, lastAnalysisDate: last };
}

export function sampled(key: string = "p1", over: Record<string, any> = {}): any {
  return { key, name: key, branches: [], prs: [], analyses: [], gateStatus: null, settings: {}, permUsers: 0, permGroups: 1,
    ncd: { type: "PREVIOUS_VERSION" }, durations: [], ...over };
}

const two = (n: number) => String(n).padStart(2, "0");

/** An invented, mid-sized Server instance: enough variety to exercise every dashboard section. */
export function acme(): any {
  const projects = Array.from({ length: 24 }, (_, i) => ({ key: `acme_svc${two(i)}`, name: `Service ${two(i)}`,
    lastAnalysisDate: i % 6 ? `2025-06-${two(29 - (i % 5))}T10:00:00+0000` : "2025-02-01T10:00:00+0000" }));
  const measures: any = Object.fromEntries(projects.map((p, i) => [p.key, { ncloc: String(8000 + 9000 * (i % 7)),
    ncloc_language_distribution: `java=${8000 + 9000 * (i % 7)}`, alert_status: i % 4 === 0 ? "ERROR" : "OK", new_lines: "300" }]));
  const analyses = [20, 24, 28].map((day) => ({ date: `2025-06-${two(day)}T00:00:00+0000`, version: String(day), ci: "GitHub Actions" }));
  const sample = projects.slice(0, 10).map((p, i) => sampled(p.key, { analyses, prs: [{}], branches: [{}, {}], qgWait: i % 3 === 0,
    webhooks: [], gateStatus: { status: measures[p.key].alert_status }, durations: [120000] }));
  const users = Array.from({ length: 60 }, (_, i) => ({ login: `user${i}`,
    lastConnectionDate: i % 3 ? "2025-06-20T00:00:00+0000" : "2024-01-01T00:00:00+0000" }));
  return data({
    status: { version: "2025.1" }, sysinfo: { System: { Edition: "Enterprise" } }, upgrades: { installedVersionActive: true, upgrades: [] },
    alm: { github: [{ key: "gh" }] }, bindings: new Array(20).fill(1), projects, measures, lang_loc: { java: 400000 }, main_langs: ["java"],
    plugins: [], settings: { "sonar.forceAuthentication": "true" }, users, webhooks: [],
    templates: { permissionTemplates: [{ name: "Default" }, { name: "Teams", projectKeyPattern: "acme_.*" }] },
    gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true, caycStatus: "compliant" }),
      gate("Strict", { projects: projects.slice(0, 5).map((p) => p.key), caycStatus: "compliant" })],
    profiles: [{ key: "j", name: "Sonar way", language: "java", isBuiltIn: true, isDefault: true, projectCount: 24 }],
    views: [{ key: "pf", qualifier: "VW", selectionMode: "MANUAL", analysisDate: "2025-06-25T00:00:00+0000" }],
    groups: [{ name: "admins", membersCount: 3 }],
    perm_groups: [{ name: "admins", permissions: ["admin", "gateadmin", "profileadmin"] }], perm_users: [],
    sample, features: [], api_usage: [],
  });
}

/** A brand-new SonarQube Cloud organisation: GitHub-bound, 1 user, default gate and profiles, 0 projects. */
export function emptyOrg(): any {
  const repos = ["java", "python", "external_actionlint", "external_android-lint", "external_bandit"].map((k) => ({ key: k, name: k, language: k }));
  return data({
    cloud: true, url: "https://sonarqube.us", org: "empty",
    organization: { organizations: [{ key: "empty", alm: { key: "github", personal: true, membersSync: false } }] },
    users: [{ login: "owner@github", lastConnectionDate: "2025-06-30T11:00:00.000Z", sonarQubeLastConnectionDate: "2025-06-30T11:00:00+0000" }],
    features: [], settings: { "sonar.forceAuthentication": "false" }, webhooks: [], notifications: [], rule_repos: repos, external_issues: {},
    groups: [{ name: "Members", membersCount: 1 }, { name: "Owners", membersCount: 1 }],
    perm_groups: [{ name: "Anyone", permissions: [] }, { name: "Owners", permissions: ["admin", "gateadmin", "profileadmin", "scan"] }],
    perm_users: [{ login: "owner@github", permissions: [] }],
    templates: { permissionTemplates: [{ name: "Default template" }] },
    projects: [], measures: {}, lang_loc: {}, main_langs: [], profile_deltas: {}, views: null, sample: [],
    gates: [gate("Sonar way", { isDefault: true, isBuiltIn: true, caycStatus: "compliant",
      conditions: [{ metric: "new_security_rating", op: "GT", error: "1" }] })],
    profiles: [{ key: "j", name: "Sonar way", language: "java", isBuiltIn: true, isDefault: true, projectCount: 0 },
      { key: "p", name: "Sonar way", language: "py", isBuiltIn: true, isDefault: true, projectCount: 0 }],
  });
}
