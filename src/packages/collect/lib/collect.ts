// Pull everything the review needs from a SonarQube Server or Cloud instance into one object.
// The object is data.json: every key is present, null meaning "could not be read".
import type { Client, Item } from "../../client/client.ts";
import { compare, get, or, truthy } from "../../compat/python.ts";
import { collectionTime, daysAgo, type Time } from "../../compat/time.ts";
import type { Gate, Measures, Plugin, Profile, ReviewData, Sample, Task, User, View } from "../../model/data.ts";
import { SAMPLE, step } from "../../plan/plan.ts";

type Setting = { key: string; value?: unknown; values?: unknown; fieldValues?: unknown; inherited?: boolean };
type Facets<T> = { facets?: { property: string; values?: T[] }[] };
type Measure = { metric: string; value?: string; period?: { value?: string }; periods?: { value?: string }[] };
type Listed = { key: string; permissions?: string[] };

const IDE_TOKEN = /sonar\s?lint|for ide|connected/i;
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
  const r = await ask<{ plugins?: { key: string; updates?: unknown[] }[] }>(c, "plugin-updates");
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
    const r = await ask<Facets<{ val: string; count: number }>>(c, "plugin-rules", { item: p.key, repositories: wanted.join(",") });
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
    const r = await ask<{ userTokens?: { name?: string }[] }>(c, "user-tokens", { item: login });
    return r === null ? null : (r.userTokens ?? []).some((t) => IDE_TOKEN.test(t.name ?? ""));
  };
  const found = (await parallel(6, logins, tokens)).filter((x) => x !== null);
  return found.length ? { checked: found.length, ide: found.filter(Boolean).length } : null;
}

export type Hooks = { log?: (message: string) => void; progress?: (done: number, total: number) => void;
  /** When the responses were recorded earlier: the time they were collected. */
  collectedAt?: string };

type Project = NonNullable<ReviewData["projects"]>[number];
type Measured = Map<string, Record<string, string | null>>;
/** What the plan's placeholders stand for in one request. */
type Fill = Record<string, string | null | undefined>;

/** The path and parameters of one step of the plan. */
function request(id: string, fill: Fill) {
  const s = step(id);
  const params = Object.fromEntries(Object.entries(s.params ?? {}).map(([key, value]) =>
    [key, value.replace(/\{(\w+)\}/g, (_all, name) => fill[name] ?? "")]));
  return { ...s, params };
}

/** The answer of one step. */
function ask<T = Item>(c: Client, id: string, fill: Fill = {}) {
  const { path, refs, params } = request(id, { org: c.org, ...fill });
  return c.get<T>(path, refs, params);
}

/** All pages of one step. null when the first page fails. */
function pages<T = Item>(c: Client, id: string, fill: Fill = {}) {
  const { path, refs, params, page } = request(id, { org: c.org, ...fill });
  const { style, key, ps, cap } = page!;
  return style === "v2" ? c.pagedV2<T>(path, key, refs, { pageSize: ps, ...params }) : c.paged<T>(path, key, refs, { ps, cap: cap as number, ...params });
}

/** d.get(key) of a step's answer: null when the call failed or the key is absent. */
const field = async <T>(c: Client, id: string, key: string, fill: Fill = {}): Promise<T | null> =>
  ((await ask(c, id, fill))?.[key] ?? null) as T | null;

async function serverInstance(c: Client, d: ReviewData) {
  d.status = await ask<NonNullable<ReviewData["status"]>>(c, "status");
  d.upgrades = await ask<NonNullable<ReviewData["upgrades"]>>(c, "upgrades");
  d.sysinfo = await ask<NonNullable<ReviewData["sysinfo"]>>(c, "sysinfo");
  d.plugins = await field(c, "plugins", "plugins");
  d.alm = await ask(c, "alm");
  d.bindings = await pages(c, "bindings");
  d.github_cfg = await field(c, "github-configurations", "githubConfigurations");
  d.gitlab_cfg = await field(c, "gitlab-configurations", "gitlabConfigurations");
  d.license = await ask<NonNullable<ReviewData["license"]>>(c, "license");
  d.features = await ask(c, "features");
  let users = await pages<User>(c, "users-v2");
  if (!truthy(users)) users = await pages<User>(c, "users-v1");
  d.users = users;
}

async function cloudInstance(c: Client, d: ReviewData) {
  d.organization = await ask<NonNullable<ReviewData["organization"]>>(c, "organization");
  const orgs = await ask<{ id?: string; uuidV4?: string }[]>(c, "orgs");
  const found: { id?: string; uuidV4?: string } = or(orgs, [{}])[0];
  const org = { ...found, id: or(found.uuidV4, found.id) ?? null }; // v2 calls take the UUID
  d.org_v2 = truthy(orgs) ? org : null;
  d.users = await cloudUsers(c, org.id);
  if (truthy(org.id)) await cloudRoles(c, d, org.id!);
  const sca = await ask<{ enabled?: boolean }>(c, "sca");
  d.features = scaFeatures(sca);
}

async function cloudUsers(c: Client, orgId: string | null) {
  const users = truthy(orgId) ? await pages<User>(c, "users-cloud", { orgId }) : null;
  for (const u of list(users)) {
    const last = u.lastConnectionDate;
    u.sonarQubeLastConnectionDate = last ? last.slice(0, 19) + "+0000" : null;
  }
  return truthy(users) ? users : pages<User>(c, "members");
}

/** Documented, but only enabled on some plans; recorded so the report shows whether it worked. */
async function cloudRoles(c: Client, d: ReviewData, orgId: string) {
  const groups = await pages(c, "groups-cloud", { orgId });
  d.roles_v2 = truthy(groups) ? await ask(c, "roles", { orgId, item: groups!.map((g) => g.id).join(",") }) : null;
}

function scaFeatures(sca: { enabled?: boolean } | null) {
  if (truthy(sca?.enabled)) return ["sca"];
  return truthy(sca) ? [] : null;
}

async function configuration(c: Client, d: ReviewData) {
  const values = await ask<{ settings?: Setting[] }>(c, "settings");
  d.settings = values === null ? null : Object.fromEntries((values.settings ?? []).map((s) => [s.key, settingValue(s)]));
  d.webhooks = await field(c, "webhooks", "webhooks");
  d.notifications = await field(c, "notifications", "notifications");
  d.rule_repos = await field(c, "rule-repositories", "repositories");
  d.external_issues = await externalIssues(c);
}

/** The external_* rule repositories are built in everywhere; only issues actually imported from them show a tool feeding Sonar. */
async function externalIssues(c: Client) {
  const issues = await ask<Facets<{ val: string; count: number }>>(c, "external-issues");
  const facet = (issues?.facets ?? []).find((f) => f.property === "rules");
  if (!facet) return null;
  const repoOf = (v: { val: string }) => v.val.split(":")[0];
  const external = sorted(facet.values!.map(repoOf).filter((r) => r.startsWith("external_")));
  return Object.fromEntries(external.map((repo) => [repo, facet.values!.filter((v) => repoOf(v) === repo).reduce((n, v) => n + v.count, 0)]));
}

async function permissions(c: Client, d: ReviewData) {
  d.groups = await pages(c, "groups");
  d.perm_groups = await pages(c, "permission-groups");
  d.perm_users = await pages(c, "permission-users");
  d.templates = await ask<NonNullable<ReviewData["templates"]>>(c, "templates");
}

/** null = could not be listed. */
async function listProjects(c: Client) {
  const found = await pages<Project>(c, "projects");
  if (truthy(found)) return found;
  const fallback = await pages<Project>(c, "projects-listed");
  return fallback === null ? found : fallback.map((p) => ({ ...p, lastAnalysisDate: p.analysisDate ?? null }));
}

const metricValue = (m: Measure): string | null =>
  m.value ?? (or(m.period?.value, (or(m.periods, [{} as { value?: string }])[0]).value) ?? null);

function addMeasures(measures: Measured, component: string, found: Measure[]) {
  const mine = measures.get(component) ?? {};
  measures.set(component, mine);
  for (const m of found) mine[m.metric] = metricValue(m);
}

async function projectMeasures(c: Client, keys: string[]): Promise<Measured> {
  const measures: Measured = new Map();
  const { atMost } = step("measures").each!;
  if (keys.length <= atMost!) {
    const answers = await parallel(8, keys, (item) => ask<{ component?: { measures?: Measure[] } }>(c, "measures", { item }));
    keys.forEach((k, i) => addMeasures(measures, k, answers[i]?.component?.measures ?? []));
    return measures;
  }
  const { join } = step("measures-batch").each!;
  const chunks = Array.from({ length: Math.ceil(keys.length / join!) }, (_, i) => keys.slice(i * join!, (i + 1) * join!));
  const answers = await parallel(8, chunks, (ch) =>
    ask<{ measures?: (Measure & { component: string })[] }>(c, "measures-batch", { item: ch.join(",") }));
  for (const r of answers) for (const m of r?.measures ?? []) addMeasures(measures, m.component, [m]);
  return measures;
}

async function qualityGates(c: Client) {
  const gates = await field<Gate[]>(c, "gates", "qualitygates");
  for (const g of list(gates)) await gateDetails(c, g);
  return gates;
}

async function gateDetails(c: Client, g: Gate) {
  const fill = { item: g.name };
  const shown: Partial<Gate> = (await ask<Gate>(c, "gate", fill)) ?? {};
  g.conditions = get(shown, "conditions", get(g, "conditions", []));
  g.caycStatus = get(shown, "caycStatus", get(g, "caycStatus"));
  if (!g.isDefault) {
    const selected = await pages<Listed>(c, "gate-projects", fill);
    g.projects = selected === null ? null : selected.map((p) => p.key);
  }
  if (g.isBuiltIn) return;
  for (const [key, what] of [["delegUsers", "users"], ["delegGroups", "groups"]] as const) {
    const r = await ask<{ users?: unknown[]; groups?: unknown[] }>(c, `gate-${what}`, fill);
    g[key] = r === null ? null : (r[what] ?? []).length;
  }
}

/** Lines of code per language, over all projects. */
function languageLines(measures: Measured) {
  const langLoc = new Map<string, number>();
  const parts = [...measures.values()].flatMap((m) => (or(m.ncloc_language_distribution, "") ?? "").split(";"));
  for (const part of parts.filter((x) => x.includes("="))) {
    const [lang, n] = part.split("=");
    langLoc.set(lang, (langLoc.get(lang) ?? 0) + Number(n));
  }
  return langLoc;
}

/** Up to five languages with at least 5% of the code, largest first. */
function mainLanguages(langLoc: Map<string, number>) {
  const total = [...langLoc.values()].reduce((a, b) => a + b, 0) || 1;
  return [...langLoc].sort((a, b) => b[1] - a[1]).filter(([, n]) => n / total >= 0.05).map(([l]) => l).slice(0, 5);
}

async function ruleKeys(c: Client, qprofile: string) {
  const rules = await pages<{ key: string }>(c, "profile-rules", { item: qprofile });
  return rules === null ? null : new Set<string>(rules.map((r) => r.key));
}

function sonarWayOf(profiles: Profile[]): Profile | undefined {
  const builtin = profiles.filter((p) => p.isBuiltIn && p.name.toLowerCase().startsWith("sonar way")).sort((a, b) => a.name.length - b.name.length);
  return builtin.find((p) => ["sonar way", "sonar way core"].includes(p.name.toLowerCase())) ?? builtin[0];
}

/** A custom profile in use that does not inherit from a built-in one. */
function standsAlone(p: Profile, byKey: Map<string, Profile>): boolean {
  let root = p;
  while (byKey.has(root.parentKey!)) root = byKey.get(root.parentKey!)!;
  return !(p.isBuiltIn || !(p.isDefault || p.projectCount! > 0) || root.isBuiltIn);
}

/** null when either rule list is unreadable: the review then leaves the question pending. */
async function profileDelta(c: Client, profile: Profile, sonarWay: Profile) {
  const base = await ruleKeys(c, sonarWay.key);
  const own = await ruleKeys(c, profile.key);
  if (base === null || own === null) return null;
  const missing = (from: Set<string>, what: Set<string>) => [...from].filter((k) => !what.has(k)).length;
  return { missing: missing(base, own), extra: missing(own, base), sonarWay: base.size };
}

async function profileDeltas(c: Client, profiles: Profile[], languages: string[]) {
  const deltas: NonNullable<ReviewData["profile_deltas"]> = {};
  const byKey = new Map(profiles.map((p) => [p.key, p]));
  for (const lang of languages) {
    const mine = profiles.filter((p) => p.language === lang);
    const sonarWay = sonarWayOf(mine);
    if (!sonarWay) continue;
    for (const p of mine.filter((x) => standsAlone(x, byKey))) {
      const delta = await profileDelta(c, p, sonarWay);
      if (delta) deltas[p.key] = delta;
    }
  }
  return deltas;
}

async function serverExtras(c: Client, d: ReviewData, profiles: Profile[]) {
  d.plugin_updates = await pluginUpdates(c);
  d.plugin_rules = await pluginRules(c, d.plugins, d.rule_repos, profiles);
  d.ide_tokens = await ideTokens(c, d.users, collectionTime(d.collectedAt));
}

async function portfolios(c: Client) {
  const views = await pages<View>(c, "views");
  if (views === null) return null;
  for (const v of views) {
    if (v.qualifier === "VW") v.selectionMode = await field(c, "view", "selectionMode", { item: v.key });
  }
  // freshness: when the portfolio or application was last refreshed
  for (const v of views.slice(0, step("view-refreshed").each!.limit)) {
    const shown = await ask<{ component?: { analysisDate?: string } }>(c, "view-refreshed", { item: v.key });
    v.analysisDate = shown?.component?.analysisDate ?? null;
  }
  return views;
}

async function serverOnly(c: Client, d: ReviewData) {
  const views = await portfolios(c);
  if (views !== null) d.views = views;
  d.ncd = await ask<NonNullable<ReviewData["ncd"]>>(c, "new-code");
  d.ce = await field<Task[]>(c, "activity", "tasks");
}

async function sampleAnalyses(c: Client, project: string): Promise<Sample["analyses"]> {
  const analyses = await field<{ date: string; projectVersion?: string; detectedCI?: string }[]>(c, "analyses", "analyses", { project });
  return analyses === null ? null : analyses.map((a) => ({ date: a.date, version: a.projectVersion ?? null, ci: a.detectedCI ?? null }));
}

async function sampleSettings(c: Client, project: string) {
  const own = await ask<{ settings?: Setting[] }>(c, "project-settings", { project });
  return own === null ? null : Object.fromEntries((own.settings ?? []).filter((x) => !x.inherited)
    .map((x) => [x.key, get(x, "values", get(x, "value"))]));
}

async function samplePermissions(c: Client, s: Sample) {
  for (const [key, what] of [["permUsers", "users"], ["permGroups", "groups"]] as const) {
    const found = await pages<Listed>(c, `project-${what}`, { project: s.key });
    s[key] = found === null ? null : found.filter((x) => truthy(x.permissions)).length;
  }
}

async function cloudNewCode(c: Client, s: Sample) {
  const found = await ask<{ settings?: { key: string; value?: string }[] }>(c, "leak-period", { project: s.key });
  s.ncd = leakPeriod(found);
  const nav: { autoscanEnabled?: boolean; ciName?: string } = (await ask(c, "navigation", { project: s.key })) ?? {};
  s.autoscan = nav.autoscanEnabled ?? null;
  for (const a of list(s.analyses)) a.ci = or(a.ci, nav.ciName) ?? null;
}

function leakPeriod(found: { settings?: { key: string; value?: string }[] } | null): Sample["ncd"] {
  if (found === null) return null;
  const leak = Object.fromEntries((found.settings ?? []).map((x) => [x.key, x.value ?? null] as const));
  const type = leak["sonar.leak.period.type"] as string | null | undefined;
  return { type: LEAK_TYPES[type ?? ""] ?? (type || "?").toUpperCase(), value: leak["sonar.leak.period"] ?? null };
}

/** The newest task may be a feature branch or a PR; the pipeline that guards merges runs on the main branch. */
function mainTask(tasks: Task[], branches: Sample["branches"]): Task {
  const mainBranch = list(branches).find((b) => b.isMain)?.name ?? null;
  return tasks.find((t) => [null, "BRANCH"].includes(t.branchType ?? null) && [null, mainBranch].includes(t.branch ?? null)) ?? tasks[0];
}

async function sampleTasks(c: Client, s: Sample) {
  const tasks = await field<Task[]>(c, "tasks", "tasks", { project: s.key });
  s.durations = tasks === null ? null : tasks.filter((t) => truthy(t.executionTimeMs)).map((t) => t.executionTimeMs!);
  if (!tasks?.length) return;
  const task = mainTask(tasks, s.branches);
  const shown = await field<{ scannerContext?: string }>(c, "task", "task", { item: task.id });
  s.qgWait = (shown?.scannerContext ?? "").includes("sonar.qualitygate.wait=true");
}

async function deepDive(c: Client, cloud: boolean, p: Project): Promise<Sample> {
  const project = p.key;
  const s: Sample = { key: project, name: get(p, "name", project) as string };
  s.branches = await field<NonNullable<Sample["branches"]>>(c, "branches", "branches", { project });
  s.prs = await field<unknown[]>(c, "pull-requests", "pullRequests", { project });
  s.analyses = await sampleAnalyses(c, project);
  const hooks = await ask(c, "project-webhooks", { project });
  s.webhooks = hooks === null ? null : get(hooks, "webhooks", []) as unknown[];
  s.gateStatus = await field<NonNullable<Sample["gateStatus"]>>(c, "gate-status", "projectStatus", { project });
  s.settings = await sampleSettings(c, project);
  await samplePermissions(c, s);
  if (cloud) await cloudNewCode(c, s);
  else s.ncd = await ask<NonNullable<Sample["ncd"]>>(c, "project-new-code", { project });
  await sampleTasks(c, s);
  return s;
}

/** Run the collection plan and shape the answers into data.json. The client, and so the HTTP adapter, is injected. */
export async function collect(c: Client, sampleSize = SAMPLE, { log = console.log, progress, collectedAt }: Hooks = {}): Promise<ReviewData> {
  const cloud = Boolean(c.org);
  const d: ReviewData = { cloud, url: c.url, org: c.org, collectedAt: collectedAt ?? new Date().toISOString().slice(0, 19) + "+0000" };
  if (c.url.toLowerCase().startsWith("http://")) d.transport = { scheme: "http", tried_https: c.triedHttps };
  await c.loadCatalog();

  log("instance…");
  await (cloud ? cloudInstance(c, d) : serverInstance(c, d));
  await configuration(c, d);

  log("permissions…");
  await permissions(c, d);

  log("projects…");
  d.projects = await listProjects(c);
  const projects = list(d.projects);
  const measures = await projectMeasures(c, projects.map((p) => p.key));
  d.measures = Object.fromEntries(measures) as Record<string, Measures>;

  log("quality gates…");
  d.gates = await qualityGates(c);

  log("quality profiles…");
  d.profiles = await field<Profile[]>(c, "profiles", "profiles");
  const profiles = list(d.profiles);
  const langLoc = languageLines(measures);
  d.lang_loc = Object.fromEntries(langLoc);
  d.main_langs = mainLanguages(langLoc);
  d.profile_deltas = await profileDeltas(c, profiles, d.main_langs);
  if (!cloud) await serverExtras(c, d, profiles);

  log("portfolios & applications…");
  d.views = null;
  if (!cloud) await serverOnly(c, d);

  log(`deep-dive on the ${sampleSize} most recently analysed projects…`);
  const analysed = projects.filter((p) => truthy(p.lastAnalysisDate)).sort((a, b) => compare(b.lastAnalysisDate!, a.lastAnalysisDate!));
  const chosen = analysed.slice(0, sampleSize);
  const sample: Sample[] = [];
  d.sample = sample;
  progress?.(0, chosen.length);
  await parallel(6, chosen, (p) => deepDive(c, cloud, p), (s) => {
    sample.push(s);
    progress?.(sample.length, chosen.length);
  });
  d.api_usage = c.usage();
  return d;
}
