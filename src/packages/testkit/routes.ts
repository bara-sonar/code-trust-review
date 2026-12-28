// The fake SonarQube answers, as tests/test_collect.py.
import type { Route } from "./fakeSonar.ts";

export const ok = (body: unknown): [number, unknown] => [200, body];

/** A successful one-page answer, in the classic and the v2 paging shapes at once. */
export const page = (key: string, items: unknown[]) => ok({ [key]: items, paging: { total: items.length }, page: { total: items.length } });

export const PROJECT = { key: "a", name: "Alpha", lastAnalysisDate: "2026-01-03T00:00:00+0000" };
export const RULES: Record<string, string[]> = { sway: ["r1", "r2", "r3"], copy: ["r1", "r4"] };

/** Endpoints that answer alike on Server and Cloud. */
function sharedRoutes(): Record<string, Route> {
  const permissions = (key: string, items: unknown[]) => (q: Record<string, string>) => page(key, "projectKey" in q ? items.slice(0, 1) : items);
  return {
    "api/projects/search": page("components", [PROJECT]),
    "api/measures/component": ok({ component: { measures: [{ metric: "ncloc", value: "900" },
      { metric: "ncloc_language_distribution", value: "java=900;py=10" }, { metric: "new_lines", period: { value: "5" } }] } }),
    "api/qualitygates/list": ok({ qualitygates: [{ name: "Sonar way", isDefault: true, isBuiltIn: true }, { name: "Team", isDefault: false, isBuiltIn: false }] }),
    "api/qualitygates/show": () => ok({ conditions: [{ metric: "new_coverage", op: "LT", error: "80" }], caycStatus: "compliant" }),
    "api/qualitygates/search": page("results", [{ key: "a" }]),
    "api/qualitygates/search_users": ok({ users: [{}, {}] }),
    "api/qualitygates/search_groups": ok({ groups: [{}] }),
    "api/qualityprofiles/search": ok({ profiles: [{ key: "sway", name: "Sonar way", language: "java", isBuiltIn: true, isDefault: true },
      { key: "copy", name: "Copy", language: "java", isBuiltIn: false, projectCount: 1 }] }),
    "api/rules/search": (q) => page("rules", RULES[q.qprofile].map((key) => ({ key }))),
    "api/user_groups/search": page("groups", [{ name: "admins", membersCount: 2 }]),
    "api/permissions/groups": permissions("groups", [{ name: "admins", permissions: ["admin"] }, { name: "idle", permissions: [] }]),
    "api/permissions/users": permissions("users", [{ login: "root", permissions: ["admin"] }]),
    "api/permissions/search_templates": ok({ permissionTemplates: [{ name: "Default" }] }),
    "api/webhooks/list": ok({ webhooks: [{ name: "chat" }] }),
    "api/project_branches/list": ok({ branches: [{ name: "main" }] }),
    "api/project_pull_requests/list": ok({ pullRequests: [{ key: "7" }] }),
    "api/project_analyses/search": ok({ analyses: [{ date: "2026-01-03T00:00:00+0000", projectVersion: "1.2" }] }),
    "api/qualitygates/project_status": ok({ projectStatus: { status: "OK" } }),
    "api/ce/activity": ok({ tasks: [{ id: "t1", executionTimeMs: 4200, componentKey: "a" }] }),
    "api/ce/task": ok({ task: { scannerContext: "x\nsonar.qualitygate.wait=true\ny" } }),
  };
}

export function serverRoutes(): Record<string, Route> {
  const settings = (q: Record<string, string>) => ("component" in q
    ? ok({ settings: [{ key: "sonar.exclusions", values: ["gen/**"] }, { key: "sonar.inclusions", value: "src/**", inherited: true }] })
    : ok({ settings: [{ key: "sonar.forceAuthentication", value: "true" }] }));
  return { ...sharedRoutes(),
    "api/webservices/list": ok({ webServices: [{ path: "api/system", actions: [{ key: "status" }] }] }),
    "api/system/status": ok({ version: "2025.1" }),
    "api/system/upgrades": ok({ upgrades: [] }),
    "api/system/info": ok({ System: { Edition: "Enterprise" } }),
    "api/plugins/installed": ok({ plugins: [{ name: "Extra", type: "EXTERNAL" }] }),
    "api/alm_settings/list_definitions": ok({ github: [{ key: "gh" }] }),
    "api/v2/dop-translation/project-bindings": page("projectBindings", [{ id: "b1" }]),
    "api/v2/dop-translation/github-configurations": ok({ githubConfigurations: [] }),
    "api/v2/dop-translation/gitlab-configurations": ok({ gitlabConfigurations: [] }),
    "api/editions/show_license": ok({ loc: 900, maxLoc: 1000 }),
    "api/features/list": ok(["sca"]),
    "api/v2/users-management/users": page("users", [{ login: "v2user" }]),
    "api/users/search": page("users", [{ login: "v1user" }]),
    "api/settings/values": settings,
    "api/components/search": page("components", [{ key: "pf", qualifier: "VW" }, { key: "app", qualifier: "APP" }]),
    "api/views/show": ok({ selectionMode: "REGEXP" }),
    "api/components/show": ok({ component: { analysisDate: "2026-01-02T00:00:00+0000" } }),
    "api/new_code_periods/show": (q) => ok("project" in q ? { type: "NUMBER_OF_DAYS", value: "30" } : { type: "PREVIOUS_VERSION" }),
  };
}

export function cloudRoutes(): Record<string, Route> {
  const settings = (q: Record<string, string>) => ((q.keys ?? "").startsWith("sonar.leak")
    ? ok({ settings: [{ key: "sonar.leak.period", value: "30" }, { key: "sonar.leak.period.type", value: "days" }] })
    : ok({ settings: [] }));
  return { ...sharedRoutes(),
    "api/organizations/search": ok({ organizations: [{ key: "acme" }] }),
    "organizations/organizations": ok([{ id: "legacy", uuidV4: "uuid-1" }]),
    "users/users": page("users", [{ login: "u", lastConnectionDate: "2026-01-02T03:04:05.123Z" }, { login: "never" }]),
    "users/groups": page("groups", [{ id: "g1" }, { id: "g2" }]),
    "users/roles": ok({ roles: [] }),
    "sca/feature-enabled": ok({ enabled: true }),
    "api/settings/values": settings,
    "api/navigation/component": ok({ ciName: "GitHub Actions", autoscanEnabled: false }),
  };
}
