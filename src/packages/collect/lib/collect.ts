// Pull everything the review needs from a SonarQube Server or Cloud instance into one object.
// The object is data.json: every key is present, null meaning "could not be read".
import type { Client, Item, Params } from "../../client/client.ts";
import { compare, get, or, truthy } from "../../compat/python.ts";
import { collectionTime, daysAgo, type Time } from "../../compat/time.ts";
import type { Gate, Measures, Plugin, Profile, ReviewData, Sample, Task, User, View } from "../../model/data.ts";

type Setting = { key: string; value?: unknown; values?: unknown; fieldValues?: unknown; inherited?: boolean };
type Facets<T> = { facets?: { property: string; values?: T[] }[] };
type Measure = { metric: string; value?: string; period?: { value?: string }; periods?: { value?: string }[] };
type Listed = { key: string; permissions?: string[] };

const SETTING_KEYS = ["sonar.forceAuthentication", "sonar.exclusions", "sonar.global.exclusions", "sonar.test.exclusions",
  "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions", "sonar.issue.ignore.multicriteria",
  "sonar.scim.enabled", "provisioning.github.enabled", "provisioning.gitlab.enabled",
  "sonar.auth.github.enabled", "sonar.auth.gitlab.enabled", "sonar.auth.saml.enabled",
  "sonar.auth.bitbucket.enabled", "sonar.qualitygate.ignoreSmallChanges", "sonar.ai.suggestions.enabled"];
const IDE_TOKEN = /sonar\s?lint|for ide|connected/i;
const PROJECT_SETTING_KEYS = ["sonar.exclusions", "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions"];
const LEAK_TYPES: Record<string, string> = { previous_version: "PREVIOUS_VERSION", days: "NUMBER_OF_DAYS", date: "SPECIFIC_DATE", version: "SPECIFIC_VERSION" };

const list = <T>(value: T[] | null | undefined): T[] => (or(value, []) ?? []) as T[];
const settingValue = (s: Setting): unknown => get(s, "value", get(s, "values", get(s, "fieldValues")));
const lastSeen = (u: User) => or(get(u, "sonarQubeLastConnectionDate"), get(u, "lastConnectionDate"));
const sorted = (items: Iterable<string>) => [...new Set(items)].sort(compare);

/** Run fn over the items, at most `limit` at a time; results keep the order of the items and are handed over in it. */
async function parallel<T, R>(limit: number, items: T[], fn: (item: T) => Promise<R>, each?: (result: R) => void): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const done: boolean[] = [];
  let next = 0;
  let handed = 0;
  let failed = false;
  const worker = async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        results[i] = await fn(items[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
      done[i] = true;
      for (; done[handed]; handed++) each?.(results[handed]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A plugin usually ships one rule repository named like itself. */
function related(pluginKey: string, repoKey: string): boolean {
  const a = pluginKey.toLowerCase();
  const b = repoKey.toLowerCase();
  return a === b || (a.length >= 4 && (b.startsWith(a) || a.startsWith(b)));
}

/** Keys of installed plugins the update centre offers a newer version for (null when unreadable). */
async function pluginUpdates(c: Client) {
  const r = await c.get<{ plugins?: { key: string; updates?: unknown[] }[] }>("api/plugins/updates", "2.8");
  return r === null ? null : (r.plugins ?? []).filter((p) => truthy(p.updates)).map((p) => p.key);
}

/** Active rule count per third-party plugin across the profiles in use; null for a plugin means no rule repository
 *  matched it. Returns null when nothing could be read. */
async function pluginRules(c: Client, plugins: Plugin[] | null | undefined, repos: { key: string }[] | null | undefined, profiles: Profile[]) {
  const external = list(plugins).filter((p) => p.type === "EXTERNAL");
  if (!external.length || !repos) return null;
  const match = external.map((p): [string, string[]] => {
    const key = or(p.key, p.name);
    return [key, repos.filter((r) => related(key, r.key)).map((r) => r.key)];
  });
  const wanted = sorted(match.flatMap(([, rs]) => rs));
  if (!wanted.length) return Object.fromEntries(match.map(([k]) => [k, null]));
  const counts = new Map<string, number>();
  let read = false;
  for (const p of profiles.filter((x) => x.isDefault || truthy(x.projectCount)).slice(0, 40)) {
    const r = await c.get<Facets<{ val: string; count: number }>>("api/rules/search", "2.9", { qprofile: p.key, activation: "true", repositories: wanted.join(","), ps: 1, facets: "repositories" });
    if (r === null) continue;
    read = true;
    for (const f of r.facets ?? []) {
      if (f.property === "repositories") for (const v of f.values ?? []) counts.set(v.val, (counts.get(v.val) ?? 0) + v.count);
    }
  }
  return read ? Object.fromEntries(match.map(([k, rs]) => [k, rs.length ? rs.reduce((n, r) => n + (counts.get(r) ?? 0), 0) : null])) : null;
}

/** How many recently active users hold a token created by SonarQube for IDE (a Connected Mode proxy). */
async function ideTokens(c: Client, users: User[] | null | undefined, now: Time) {
  const logins = list(users).filter((u) => truthy(u.login) && (!truthy(lastSeen(u)) || daysAgo(lastSeen(u), now, 9999) <= 90))
    .map((u) => u.login!).slice(0, 150);
  if (!logins.length) return null;
  const tokens = async (login: string) => {
    const r = await c.get<{ userTokens?: { name?: string }[] }>("api/user_tokens/search", "1.10", { login });
    return r === null ? null : (r.userTokens ?? []).some((t) => IDE_TOKEN.test(t.name ?? ""));
  };
  const found = (await parallel(6, logins, tokens)).filter((x) => x !== null);
  return found.length ? { checked: found.length, ide: found.filter(Boolean).length } : null;
}

export type Hooks = { log?: (message: string) => void; progress?: (done: number, total: number) => void };

export async function collect(c: Client, sampleSize = 30, { log = console.log, progress }: Hooks = {}): Promise<ReviewData> {
  const cloud = Boolean(c.org);
  const d: ReviewData = { cloud, url: c.url, org: c.org, collectedAt: new Date().toISOString().slice(0, 19) + "+0000" };
  if (c.url.toLowerCase().startsWith("http://")) d.transport = { scheme: "http", tried_https: c.triedHttps };
  /** d.get(key) of an endpoint's answer: null when the call failed or the key is absent. */
  const field = async <T>(key: string, path: string, refs: string, params: Params = {}) =>
    ((await c.get(path, refs, params))?.[key] ?? null) as T | null;
  await c.loadCatalog();

  log("instance…");
  if (!cloud) {
    d.status = await c.get<NonNullable<ReviewData["status"]>>("api/system/status", "1.1");
    d.upgrades = await c.get<NonNullable<ReviewData["upgrades"]>>("api/system/upgrades", "1.1");
    d.sysinfo = await c.get<NonNullable<ReviewData["sysinfo"]>>("api/system/info", "1.1,1.5,2.1,2.5");
    d.plugins = await field("plugins", "api/plugins/installed", "2.7,2.8,2.9,1.12");
    d.alm = await c.get("api/alm_settings/list_definitions", "1.5");
    d.bindings = await c.pagedV2("api/v2/dop-translation/project-bindings", "projectBindings", "1.5");
    d.github_cfg = await field("githubConfigurations", "api/v2/dop-translation/github-configurations", "2.5");
    d.gitlab_cfg = await field("gitlabConfigurations", "api/v2/dop-translation/gitlab-configurations", "2.5");
    d.license = await c.get<NonNullable<ReviewData["license"]>>("api/editions/show_license", "license");
    d.features = await c.get("api/features/list", "8.1");
    let users = await c.pagedV2<User>("api/v2/users-management/users", "users", "1.2,1.10,2.5");
    if (!truthy(users)) users = await c.paged<User>("api/users/search", "users", "1.2,1.10,2.5");
    d.users = users;
  } else {
    // Documented v2 API first; the DevOps binding is only exposed by the undocumented v1 call.
    d.organization = await c.get<NonNullable<ReviewData["organization"]>>("api/organizations/search", "1.5,2.5", { organizations: c.org, member: "true" });
    const orgs = await c.get<{ id?: string; uuidV4?: string }[]>("@organizations/organizations", "1.2", { organizationKey: c.org });
    const found: { id?: string; uuidV4?: string } = or(orgs, [{}])[0];
    const org = { ...found, id: or(found.uuidV4, found.id) ?? null }; // v2 calls take the UUID
    d.org_v2 = truthy(orgs) ? org : null;
    const users = truthy(org.id) ? await c.pagedV2<User>("@users/users", "users", "1.2", { organizationIds: org.id }) : null;
    for (const u of list(users)) {
      const last = u.lastConnectionDate;
      u.sonarQubeLastConnectionDate = last ? last.slice(0, 19) + "+0000" : null;
    }
    d.users = truthy(users) ? users : await c.paged<User>("api/organizations/search_members", "users", "1.2");
    if (truthy(org.id)) { // documented, but only enabled on some plans; recorded so the report shows whether it worked
      const groups = await c.pagedV2("@users/groups", "groups", "1.9,2.2,2.3", { organizationIds: org.id });
      d.roles_v2 = truthy(groups) ? await c.get("@users/roles", "1.9,2.2,2.3,3.8,5.7", { resourceType: "organization", resourceId: org.id,
        principalType: "group", principalIds: groups!.map((g) => g.id).join(",") }) : null;
    }
    const sca = await c.get<{ enabled?: boolean }>("@sca/feature-enabled", "8.1", { organization: c.org });
    d.features = truthy(sca?.enabled) ? ["sca"] : truthy(sca) ? [] : null;
  }
  const values = await c.get<{ settings?: Setting[] }>("api/settings/values", "2.1,2.5,misc", { keys: SETTING_KEYS.join(",") });
  d.settings = values === null ? null : Object.fromEntries((values.settings ?? []).map((s) => [s.key, settingValue(s)]));
  d.webhooks = await field("webhooks", "api/webhooks/list", "1.8,1.11,6.3");
  d.notifications = await field("notifications", "api/notifications/list", "1.8");
  d.rule_repos = await field("repositories", "api/rules/repositories", "1.12,2.9");
  // The external_* rule repositories are built in everywhere; only issues actually imported from them show a tool feeding Sonar.
  const issues = await c.get<Facets<{ val: string; count: number }>>("api/issues/search", "1.12", { ps: 1, facets: "rules" });
  const facet = (issues?.facets ?? []).find((f) => f.property === "rules");
  const repoOf = (v: { val: string }) => v.val.split(":")[0];
  d.external_issues = !facet ? null : Object.fromEntries(sorted(facet.values!.map(repoOf).filter((r) => r.startsWith("external_")))
    .map((repo) => [repo, facet.values!.filter((v) => repoOf(v) === repo).reduce((n, v) => n + v.count, 0)]));

  log("permissions…");
  d.groups = await c.paged("api/user_groups/search", "groups", "1.9,2.3,2.5");
  d.perm_groups = await c.paged("api/permissions/groups", "groups", "1.9,2.2,2.3,3.8", { ps: 100 });
  d.perm_users = await c.paged("api/permissions/users", "users", "1.9,2.2,2.3,3.8", { ps: 100 });
  d.templates = await c.get<NonNullable<ReviewData["templates"]>>("api/permissions/search_templates", "2.4");

  log("projects…");
  let found = await c.paged<NonNullable<ReviewData["projects"]>[number]>("api/projects/search", "components", "1.3,2.6,5.1,5.2");
  if (!truthy(found)) { // non-admin token: fall back to the internal endpoint the Projects page uses
    const fallback = await c.paged<NonNullable<ReviewData["projects"]>[number]>("api/components/search_projects", "components", "1.3,2.6,5.1,5.2", { f: "analysisDate" });
    if (fallback !== null) found = fallback.map((p) => ({ ...p, lastAnalysisDate: p.analysisDate ?? null }));
  }
  d.projects = found; // null = could not be listed
  const projects = list(found);
  const keys = projects.map((p) => p.key);
  const metricKeys = "ncloc,ncloc_language_distribution,alert_status,new_lines";
  const measures = new Map<string, Record<string, string | null>>();
  const add = (component: string, found: Measure[]) => {
    const mine = measures.get(component) ?? {};
    measures.set(component, mine);
    for (const m of found) mine[m.metric] = m.value ?? (or(m.period?.value, (or(m.periods, [{} as { value?: string }])[0]).value) ?? null);
  };
  if (keys.length <= 300) { // public endpoint, one call per project
    const answers = await parallel(8, keys, (component) =>
      c.get<{ component?: { measures?: Measure[] } }>("api/measures/component", "1.13,3.5,5.3,5.4", { component, metricKeys }));
    keys.forEach((k, i) => add(k, answers[i]?.component?.measures ?? []));
  } else { // big instance: internal batch endpoint (100 projects per call)
    const chunks = Array.from({ length: Math.ceil(keys.length / 100) }, (_, i) => keys.slice(i * 100, i * 100 + 100));
    const answers = await parallel(8, chunks, (ch) => c.get<{ measures?: (Measure & { component: string })[] }>(
      "api/measures/search", "1.13,3.5,5.3,5.4", { projectKeys: ch.join(","), metricKeys }));
    for (const r of answers) for (const m of r?.measures ?? []) add(m.component, [m]);
  }
  d.measures = Object.fromEntries(measures) as Record<string, Measures>;

  log("quality gates…");
  const gates = await field<Gate[]>("qualitygates", "api/qualitygates/list", "3.1,3.2,3.6");
  for (const g of list(gates)) {
    const shown: Partial<Gate> = (await c.get<Gate>("api/qualitygates/show", "3.2,3.3,3.4", { name: g.name })) ?? {};
    g.conditions = get(shown, "conditions", get(g, "conditions", []));
    g.caycStatus = get(shown, "caycStatus", get(g, "caycStatus"));
    if (!g.isDefault) {
      const selected = await c.paged<Listed>("api/qualitygates/search", "results", "3.5,3.7,5.8", { ps: 500, gateName: g.name, selected: "selected" });
      g.projects = selected === null ? null : selected.map((p) => p.key);
    }
    if (!g.isBuiltIn) {
      for (const [key, what] of [["delegUsers", "users"], ["delegGroups", "groups"]] as const) {
        const r = await c.get<{ users?: unknown[]; groups?: unknown[] }>(`api/qualitygates/search_${what}`, "3.8", { gateName: g.name, selected: "selected" });
        g[key] = r === null ? null : (r[what] ?? []).length;
      }
    }
  }
  d.gates = gates;

  log("quality profiles…");
  d.profiles = await field<Profile[]>("profiles", "api/qualityprofiles/search", "4.1,4.2,4.3");
  const profiles = list(d.profiles);
  const langLoc = new Map<string, number>();
  for (const m of measures.values()) {
    for (const part of (or(m.ncloc_language_distribution, "") ?? "").split(";")) {
      if (part.includes("=")) {
        const [lang, n] = part.split("=");
        langLoc.set(lang, (langLoc.get(lang) ?? 0) + Number(n));
      }
    }
  }
  d.lang_loc = Object.fromEntries(langLoc);
  const total = [...langLoc.values()].reduce((a, b) => a + b, 0) || 1;
  const main = [...langLoc].sort((a, b) => b[1] - a[1]).filter(([, n]) => n / total >= 0.05).map(([l]) => l).slice(0, 5);
  d.main_langs = main;

  const ruleKeys = async (qprofile: string) => {
    const rules = await c.paged<{ key: string }>("api/rules/search", "rules", "4.1", { cap: 10000, qprofile, activation: "true", f: "name" });
    return rules === null ? null : new Set<string>(rules.map((r) => r.key));
  };
  const deltas: NonNullable<ReviewData["profile_deltas"]> = {};
  const byKey = new Map(profiles.map((p) => [p.key, p]));
  for (const lang of main) {
    const mine = profiles.filter((p) => p.language === lang);
    const builtin = mine.filter((p) => p.isBuiltIn && p.name.toLowerCase().startsWith("sonar way")).sort((a, b) => a.name.length - b.name.length);
    const sonarWay = builtin.find((p) => ["sonar way", "sonar way core"].includes(p.name.toLowerCase())) ?? builtin[0];
    for (const p of mine) {
      let root = p;
      while (byKey.has(root.parentKey!)) root = byKey.get(root.parentKey!)!;
      if (p.isBuiltIn || !(p.isDefault || p.projectCount! > 0) || root.isBuiltIn || !sonarWay) continue;
      const base = await ruleKeys(sonarWay.key);
      const own = await ruleKeys(p.key);
      if (base === null || own === null) continue; // no delta: the review leaves the question pending
      const missing = (from: Set<string>, what: Set<string>) => [...from].filter((k) => !what.has(k)).length;
      deltas[p.key] = { missing: missing(base, own), extra: missing(own, base), sonarWay: base.size };
    }
  }
  d.profile_deltas = deltas;
  if (!cloud) {
    d.plugin_updates = await pluginUpdates(c);
    d.plugin_rules = await pluginRules(c, d.plugins, d.rule_repos, profiles);
    d.ide_tokens = await ideTokens(c, d.users, collectionTime(d.collectedAt));
  }

  log("portfolios & applications…");
  d.views = null;
  if (!cloud) {
    const views = await c.paged<View>("api/components/search", "components", "6.1,6.2", { qualifiers: "VW,APP" });
    if (views !== null) {
      d.views = views;
      for (const v of views) {
        if (v.qualifier === "VW") v.selectionMode = await field("selectionMode", "api/views/show", "6.2", { key: v.key });
      }
      for (const v of views.slice(0, 25)) { // freshness: when the portfolio or application was last refreshed
        const shown = await c.get<{ component?: { analysisDate?: string } }>("api/components/show", "1.11,6.4", { component: v.key });
        v.analysisDate = shown?.component?.analysisDate ?? null;
      }
    }
    d.ncd = await c.get<NonNullable<ReviewData["ncd"]>>("api/new_code_periods/show", "5.4");
    d.ce = await field<Task[]>("tasks", "api/ce/activity", "5.3,misc", { ps: 500, status: "SUCCESS,FAILED", type: "REPORT" });
  }

  log(`deep-dive on the ${sampleSize} most recently analysed projects…`);
  const analysed = projects.filter((p) => truthy(p.lastAnalysisDate)).sort((a, b) => compare(b.lastAnalysisDate!, a.lastAnalysisDate!));

  const deep = async (p: (typeof projects)[number]) => {
    const k = p.key;
    const s: Sample = { key: k, name: get(p, "name", k) as string };
    s.branches = await field<NonNullable<Sample["branches"]>>("branches", "api/project_branches/list", "5.5", { project: k });
    s.prs = await field<unknown[]>("pullRequests", "api/project_pull_requests/list", "1.6", { project: k });
    const analyses = await field<{ date: string; projectVersion?: string; detectedCI?: string }[]>("analyses", "api/project_analyses/search", "1.4,5.4,5.6", { project: k, ps: 100 });
    s.analyses = analyses === null ? null : analyses.map((a) => ({ date: a.date, version: a.projectVersion ?? null, ci: a.detectedCI ?? null }));
    const hooks = await c.get("api/webhooks/list", "1.8,6.3", { project: k });
    s.webhooks = hooks === null ? null : get(hooks, "webhooks", []) as unknown[];
    s.gateStatus = await field<NonNullable<Sample["gateStatus"]>>("projectStatus", "api/qualitygates/project_status", "3.5", { projectKey: k });
    const own = await c.get<{ settings?: Setting[] }>("api/settings/values", "misc", { component: k, keys: PROJECT_SETTING_KEYS.join(",") });
    s.settings = own === null ? null : Object.fromEntries((own.settings ?? []).filter((x) => !x.inherited)
      .map((x) => [x.key, get(x, "values", get(x, "value"))]));
    for (const [key, what] of [["permUsers", "users"], ["permGroups", "groups"]] as const) {
      const found = await c.paged<Listed>(`api/permissions/${what}`, what, "5.7", { ps: 100, projectKey: k });
      s[key] = found === null ? null : found.filter((x) => truthy(x.permissions)).length;
    }
    if (cloud) {
      const found = await c.get<{ settings?: { key: string; value?: string }[] }>("api/settings/values", "5.4", { component: k, keys: "sonar.leak.period,sonar.leak.period.type" });
      const leak = Object.fromEntries((found?.settings ?? []).map((x) => [x.key, x.value ?? null] as const));
      const type = leak["sonar.leak.period.type"] as string | null | undefined;
      s.ncd = found === null ? null : { type: LEAK_TYPES[type ?? ""] ?? (type || "?").toUpperCase(), value: leak["sonar.leak.period"] ?? null };
      const nav: { autoscanEnabled?: boolean; ciName?: string } = (await c.get("api/navigation/component", "1.4", { component: k })) ?? {};
      s.autoscan = nav.autoscanEnabled ?? null;
      for (const a of list(s.analyses)) a.ci = or(a.ci, nav.ciName) ?? null;
    } else {
      s.ncd = await c.get<NonNullable<Sample["ncd"]>>("api/new_code_periods/show", "5.4", { project: k });
    }
    const tasks = await field<Task[]>("tasks", "api/ce/activity", "1.7,5.3", { component: k, ps: 20, type: "REPORT" });
    s.durations = tasks === null ? null : tasks.filter((t) => truthy(t.executionTimeMs)).map((t) => t.executionTimeMs!);
    if (tasks?.length) {
      // The newest task may be a feature branch or a PR; the pipeline that guards merges runs on the main branch.
      const mainBranch = list(s.branches).find((b) => b.isMain)?.name ?? null;
      const task = tasks.find((t) => [null, "BRANCH"].includes(t.branchType ?? null) && [null, mainBranch].includes(t.branch ?? null)) ?? tasks[0];
      const shown = await field<{ scannerContext?: string }>("task", "api/ce/task", "1.7", { id: task.id, additionalFields: "scannerContext" });
      s.qgWait = (shown?.scannerContext ?? "").includes("sonar.qualitygate.wait=true");
    }
    return s;
  };

  const chosen = analysed.slice(0, sampleSize);
  const sample: Sample[] = [];
  d.sample = sample;
  progress?.(0, chosen.length);
  await parallel(6, chosen, deep, (s) => {
    sample.push(s);
    progress?.(sample.length, chosen.length);
  });
  d.api_usage = c.usage();
  return d;
}
