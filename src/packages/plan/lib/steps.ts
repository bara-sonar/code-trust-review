// Everything the collector asks SonarQube, as data. The TypeScript executor (collect) and the generated
// collector scripts (collectors) both take their requests from here. Pure.
//
// The executor uses id, path, refs, params and page, and decides in code what to call. The scripts cannot
// decide, so each step also says how they make at least the same calls: collect a bit extra, and leave the
// choice to the executor when it reads their responses.

/** classic: p/ps. v2: pageIndex/pageSize. key: the list in the answer. cap: most items read ({take}: the sample). */
export type Paging = { style: "classic" | "v2"; key: string; ps: number; cap: number | "{take}" };

/** Scripts: one call per value ({item}) found in the answers of an earlier step. */
export type Each = {
  from: string[]; // the first of these steps that yields anything
  pick: string; // the JSON key whose string values are taken
  limit?: number; // only the first values
  join?: number; // comma-joined in groups of this size; 0 = all in one call
  atMost?: number; // only when there are no more values than this
  over?: number; // only when there are more
};

/** Scripts: replace an answer by one of two small ones, so that nothing else of it is kept. */
export type Keep = { match: string; yes: string; no: string };

export type Step = {
  id: string;
  path: string; // "@..." is on the Cloud API host
  refs: string; // the questions that depend on it
  only?: "server" | "cloud";
  params?: Record<string, string>; // {org} {item} {project} {take} and the names in VARS are filled in
  page?: Paging;
  scope?: "project"; // once per sampled project
  each?: Each;
  unless?: string; // scripts: a fallback, skipped when that step answered a non-empty list
  keep?: Keep;
};

/** Scripts: a value taken once, after a step: the first of the keys that step's answers hold. With namedLike, all
 *  values named like the "key" of an object of another step that matches, sorted and comma-joined. */
export type Var = { name: string; after: string; pick: string[]; namedLike?: { step: string; match: string } };

/** Scripts: which projects get the per-project steps. All listed ones when few, else the newest by server-side sort. */
export type DeepDive = { all: string[]; newest: string; margin: number };

export const SAMPLE = 30;

const SETTING_KEYS = ["sonar.forceAuthentication", "sonar.exclusions", "sonar.global.exclusions", "sonar.test.exclusions",
  "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions", "sonar.issue.ignore.multicriteria",
  "sonar.scim.enabled", "provisioning.github.enabled", "provisioning.gitlab.enabled",
  "sonar.auth.github.enabled", "sonar.auth.gitlab.enabled", "sonar.auth.saml.enabled",
  "sonar.auth.bitbucket.enabled", "sonar.qualitygate.ignoreSmallChanges", "sonar.ai.suggestions.enabled"].join(",");
const PROJECT_SETTING_KEYS = "sonar.exclusions,sonar.coverage.exclusions,sonar.cpd.exclusions,sonar.inclusions";
const METRIC_KEYS = "ncloc,ncloc_language_distribution,alert_status,new_lines";

const classic = (key: string, ps = 500, cap: Paging["cap"] = 20000): Paging => ({ style: "classic", key, ps, cap });
const v2 = (key: string, ps = 500): Paging => ({ style: "v2", key, ps, cap: 20000 });
const PROJECT_LISTS = ["projects", "projects-listed"];
const perProject = (id: string, path: string, refs: string, rest: Partial<Step>): Step => ({ id, path, refs, scope: "project", ...rest });

const INSTANCE: Step[] = [
  { id: "validate", path: "api/authentication/validate", refs: "" },
  { id: "catalog", path: "api/webservices/list", refs: "", only: "server", params: { include_internals: "true" } },

  // Server
  { id: "status", path: "api/system/status", refs: "1.1", only: "server" },
  { id: "upgrades", path: "api/system/upgrades", refs: "1.1", only: "server" },
  { id: "sysinfo", path: "api/system/info", refs: "1.1,1.5,2.1,2.5", only: "server" },
  { id: "plugins", path: "api/plugins/installed", refs: "2.7,2.8,2.9,1.12", only: "server" },
  { id: "alm", path: "api/alm_settings/list_definitions", refs: "1.5", only: "server" },
  { id: "bindings", path: "api/v2/dop-translation/project-bindings", refs: "1.5", only: "server", page: v2("projectBindings") },
  { id: "github-configurations", path: "api/v2/dop-translation/github-configurations", refs: "2.5", only: "server" },
  { id: "gitlab-configurations", path: "api/v2/dop-translation/gitlab-configurations", refs: "2.5", only: "server" },
  { id: "license", path: "api/editions/show_license", refs: "license", only: "server" },
  { id: "features", path: "api/features/list", refs: "8.1", only: "server" },
  { id: "users-v2", path: "api/v2/users-management/users", refs: "1.2,1.10,2.5", only: "server", page: v2("users") },
  { id: "users-v1", path: "api/users/search", refs: "1.2,1.10,2.5", only: "server", page: classic("users"), unless: "users-v2" },

  // Cloud: documented v2 API first; the DevOps binding is only exposed by the undocumented v1 call.
  { id: "organization", path: "api/organizations/search", refs: "1.5,2.5", only: "cloud", params: { organizations: "{org}", member: "true" } },
  { id: "orgs", path: "@organizations/organizations", refs: "1.2", only: "cloud", params: { organizationKey: "{org}" } },
  { id: "users-cloud", path: "@users/users", refs: "1.2", only: "cloud", params: { organizationIds: "{orgId}" }, page: v2("users", 100) },
  { id: "members", path: "api/organizations/search_members", refs: "1.2", only: "cloud", page: classic("users"), unless: "users-cloud" },
  { id: "groups-cloud", path: "@users/groups", refs: "1.9,2.2,2.3", only: "cloud", params: { organizationIds: "{orgId}" }, page: v2("groups", 100) },
  { id: "roles", path: "@users/roles", refs: "1.9,2.2,2.3,3.8,5.7", only: "cloud",
    params: { resourceType: "organization", resourceId: "{orgId}", principalType: "group", principalIds: "{item}" },
    each: { from: ["groups-cloud"], pick: "id", join: 0 } },
  { id: "sca", path: "@sca/feature-enabled", refs: "8.1", only: "cloud", params: { organization: "{org}" } },

  // Configuration
  { id: "settings", path: "api/settings/values", refs: "2.1,2.5,misc", params: { keys: SETTING_KEYS } },
  { id: "webhooks", path: "api/webhooks/list", refs: "1.8,1.11,6.3" },
  { id: "notifications", path: "api/notifications/list", refs: "1.8" },
  { id: "rule-repositories", path: "api/rules/repositories", refs: "1.12,2.9" },
  { id: "external-issues", path: "api/issues/search", refs: "1.12", params: { ps: "1", facets: "rules" } },

  // Permissions
  { id: "groups", path: "api/user_groups/search", refs: "1.9,2.3,2.5", page: classic("groups") },
  { id: "permission-groups", path: "api/permissions/groups", refs: "1.9,2.2,2.3,3.8", page: classic("groups", 100) },
  { id: "permission-users", path: "api/permissions/users", refs: "1.9,2.2,2.3,3.8", page: classic("users", 100) },
  { id: "templates", path: "api/permissions/search_templates", refs: "2.4" },

  // Projects. A non-admin token falls back to the internal endpoint the Projects page uses.
  { id: "projects", path: "api/projects/search", refs: "1.3,2.6,5.1,5.2", page: classic("components") },
  { id: "projects-listed", path: "api/components/search_projects", refs: "1.3,2.6,5.1,5.2", params: { f: "analysisDate" },
    page: classic("components"), unless: "projects" },
  // One public call per project; big instances use the internal batch endpoint.
  { id: "measures", path: "api/measures/component", refs: "1.13,3.5,5.3,5.4", params: { component: "{item}", metricKeys: METRIC_KEYS },
    each: { from: PROJECT_LISTS, pick: "key", atMost: 300 } },
  { id: "measures-batch", path: "api/measures/search", refs: "1.13,3.5,5.3,5.4", params: { projectKeys: "{item}", metricKeys: METRIC_KEYS },
    each: { from: PROJECT_LISTS, pick: "key", over: 300, join: 100 } },

  // Quality gates and profiles
  { id: "gates", path: "api/qualitygates/list", refs: "3.1,3.2,3.6" },
  { id: "gate", path: "api/qualitygates/show", refs: "3.2,3.3,3.4", params: { name: "{item}" }, each: { from: ["gates"], pick: "name" } },
  { id: "gate-projects", path: "api/qualitygates/search", refs: "3.5,3.7,5.8", params: { gateName: "{item}", selected: "selected" },
    page: classic("results"), each: { from: ["gates"], pick: "name" } },
  { id: "gate-users", path: "api/qualitygates/search_users", refs: "3.8", params: { gateName: "{item}", selected: "selected" },
    each: { from: ["gates"], pick: "name" } },
  { id: "gate-groups", path: "api/qualitygates/search_groups", refs: "3.8", params: { gateName: "{item}", selected: "selected" },
    each: { from: ["gates"], pick: "name" } },
  { id: "profiles", path: "api/qualityprofiles/search", refs: "4.1,4.2,4.3" },
  { id: "profile-rules", path: "api/rules/search", refs: "4.1", params: { qprofile: "{item}", activation: "true", f: "name" },
    page: classic("rules", 500, 10000), each: { from: ["profiles"], pick: "key" } },

  // Server extras
  { id: "plugin-updates", path: "api/plugins/updates", refs: "2.8", only: "server" },
  { id: "plugin-rules", path: "api/rules/search", refs: "2.9", only: "server",
    params: { qprofile: "{item}", activation: "true", repositories: "{repositories}", ps: "1", facets: "repositories" },
    each: { from: ["profiles"], pick: "key" } },
  // Token names are not kept: only whether one was made by SonarQube for IDE.
  // keep and namedLike patterns are matched against the raw JSON, not parsed values: a string can hold \" and
  // \uXXXX (SonarQube writes = < > & ' that way).
  { id: "user-tokens", path: "api/user_tokens/search", refs: "1.10", only: "server", params: { login: "{item}" },
    each: { from: ["users-v2", "users-v1"], pick: "login", limit: 1000 },
    keep: { match: '"name" *: *"([^"\\\\]|\\\\.)*(sonar ?lint|for ide|connected)', yes: '{"userTokens":[{"name":"SonarQube for IDE"}]}', no: '{"userTokens":[]}' } },

  // Portfolios and applications
  { id: "views", path: "api/components/search", refs: "6.1,6.2", only: "server", params: { qualifiers: "VW,APP" }, page: classic("components") },
  { id: "view", path: "api/views/show", refs: "6.2", only: "server", params: { key: "{item}" }, each: { from: ["views"], pick: "key" } },
  { id: "view-refreshed", path: "api/components/show", refs: "1.11,6.4", only: "server", params: { component: "{item}" },
    each: { from: ["views"], pick: "key", limit: 25 } },
  { id: "new-code", path: "api/new_code_periods/show", refs: "5.4", only: "server" },
  { id: "activity", path: "api/ce/activity", refs: "5.3,misc", only: "server", params: { ps: "500", status: "SUCCESS,FAILED", type: "REPORT" } },

  // Scripts only: which projects they look at closely. The executor never asks it.
  { id: "newest", path: "api/components/search_projects", refs: "", params: { s: "analysisDate", asc: "false", f: "analysisDate" },
    page: classic("components", 500, "{take}") },
];

const PER_PROJECT: Step[] = [
  perProject("branches", "api/project_branches/list", "5.5", { params: { project: "{project}" } }),
  perProject("pull-requests", "api/project_pull_requests/list", "1.6", { params: { project: "{project}" } }),
  perProject("analyses", "api/project_analyses/search", "1.4,5.4,5.6", { params: { project: "{project}", ps: "100" } }),
  perProject("project-webhooks", "api/webhooks/list", "1.8,6.3", { params: { project: "{project}" } }),
  perProject("gate-status", "api/qualitygates/project_status", "3.5", { params: { projectKey: "{project}" } }),
  perProject("project-settings", "api/settings/values", "misc", { params: { component: "{project}", keys: PROJECT_SETTING_KEYS } }),
  perProject("project-users", "api/permissions/users", "5.7", { params: { projectKey: "{project}" }, page: classic("users", 100) }),
  perProject("project-groups", "api/permissions/groups", "5.7", { params: { projectKey: "{project}" }, page: classic("groups", 100) }),
  // SonarQube Cloud keeps the New Code definition in settings, and knows whether a project is analysed automatically.
  perProject("leak-period", "api/settings/values", "5.4",
    { only: "cloud", params: { component: "{project}", keys: "sonar.leak.period,sonar.leak.period.type" } }),
  perProject("navigation", "api/navigation/component", "1.4", { only: "cloud", params: { component: "{project}" } }),
  perProject("project-new-code", "api/new_code_periods/show", "5.4", { only: "server", params: { project: "{project}" } }),
  perProject("tasks", "api/ce/activity", "1.7,5.3", { params: { component: "{project}", ps: "20", type: "REPORT" } }),
  // The scanner context can hold environment details: only the one flag read from it is kept.
  // The pattern reads the raw JSON, where SonarQube writes "=" as \u003d.
  perProject("task", "api/ce/task", "1.7", { params: { id: "{item}", additionalFields: "scannerContext" }, each: { from: ["tasks"], pick: "id" },
    keep: { match: "sonar\\.qualitygate\\.wait(=|\\\\u003d)true", yes: '{"task":{"scannerContext":"sonar.qualitygate.wait=true"}}', no: '{"task":{}}' } }),
];

export const PLAN: readonly Step[] = [...INSTANCE, ...PER_PROJECT];

export const VARS: readonly Var[] = [
  { name: "orgId", after: "orgs", pick: ["uuidV4", "id"] }, // v2 calls take the UUID
  // the rule repositories of third-party plugins; none: no call
  { name: "repositories", after: "rule-repositories", pick: ["key"], namedLike: { step: "plugins", match: '"type" *: *"EXTERNAL"' } },
];

export const DEEP_DIVE: DeepDive = { all: PROJECT_LISTS, newest: "newest", margin: 10 };

const byId = new Map(PLAN.map((s) => [s.id, s]));

export function step(id: string): Step {
  const found = byId.get(id);
  if (!found) throw new Error(`no step ${id} in the collection plan`);
  return found;
}
