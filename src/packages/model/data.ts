// data.json: what collect writes and the checks read. Every field may be absent or null ("could not be read").
export type Condition = { metric: string; op?: string; error?: string | number };
export type AlmRef = { key?: string; membersSync?: boolean; personal?: boolean };
export type Plugin = { key?: string; name: string; type?: string; version?: string };
export type User = { login?: string; name?: string; lastConnectionDate?: string | null; sonarQubeLastConnectionDate?: string | null;
  sonarLintLastConnectionDate?: string | null; externalProvider?: string | null };
export type Group = { name: string; membersCount?: number; managed?: boolean };
export type Holder = { name?: string; login?: string; permissions?: string[] };
export type Template = { name: string; projectKeyPattern?: string };
export type Project = { key: string; name?: string; lastAnalysisDate?: string | null; analysisDate?: string | null; containsAiCode?: boolean };
export type Measures = { ncloc?: string | number | null; ncloc_language_distribution?: string | null; alert_status?: string | null;
  new_lines?: string | number | null };
export type Gate = { name: string; isDefault?: boolean; isBuiltIn?: boolean; conditions?: Condition[]; caycStatus?: string | null;
  projects?: string[] | null; isAiCodeSupported?: boolean; delegUsers?: number | null; delegGroups?: number | null };
export type Profile = { key: string; name: string; language: string; isBuiltIn?: boolean; isDefault?: boolean; projectCount?: number;
  parentKey?: string; userUpdatedAt?: string; rulesUpdatedAt?: string };
export type ProfileDelta = { missing: number; extra: number; sonarWay: number };
export type NewCode = { type?: string | null; value?: string | number | null };
export type Task = { id?: string; executionTimeMs?: number; componentKey?: string; branch?: string | null; branchType?: string | null };
export type Branch = { name?: string; isMain?: boolean };
export type Analysis = { date: string; version?: string | null; ci?: string | null };
export type GateStatus = { status?: string; conditions?: { status?: string; metricKey?: string }[] };
export type View = { key: string; qualifier?: string; selectionMode?: string | null; analysisDate?: string | null };
export type Provided = { developers?: number | null; repos?: number | null };
export type ApiUsage = { path: string; kind: string; ok: number; fail: Record<string, number>; refs: string[] };

/** The per-project deep dive. */
export type Sample = { key: string; name?: string; branches?: Branch[] | null; prs?: unknown[] | null; analyses?: Analysis[] | null;
  webhooks?: unknown[] | null; gateStatus?: GateStatus | null; settings?: Record<string, unknown> | null; permUsers?: number | null;
  permGroups?: number | null; ncd?: NewCode | null; autoscan?: boolean | null; durations?: number[] | null; qgWait?: boolean };

export type ReviewData = {
  cloud?: boolean; url?: string; org?: string | null; collectedAt?: string; customer?: string | null; provided?: Provided | null;
  transport?: { scheme?: string; tried_https?: boolean } | null;
  status?: { version?: string } | null;
  upgrades?: { installedVersionActive?: boolean; upgrades?: { version?: string | null }[]; latestLTA?: string; latestLTS?: string } | null;
  sysinfo?: { System?: Record<string, unknown> | null; Onboarding?: Record<string, unknown> | null } | null;
  plugins?: Plugin[] | null; plugin_updates?: string[] | null; plugin_rules?: Record<string, number | null> | null;
  alm?: Record<string, unknown> | null; bindings?: unknown[] | null;
  github_cfg?: { provisioningType?: string }[] | null; gitlab_cfg?: { provisioningType?: string }[] | null;
  license?: { loc?: unknown; maxLoc?: unknown } | null; features?: unknown;
  users?: User[] | null; ide_tokens?: { checked: number; ide: number } | null;
  organization?: { organizations?: { key?: string; alm?: AlmRef }[] } | null; org_v2?: Record<string, unknown> | null;
  nav_org?: { organization?: { alm?: AlmRef } } | null; roles_v2?: unknown;
  settings?: Record<string, unknown> | null; webhooks?: unknown[] | null; notifications?: unknown[] | null;
  rule_repos?: { key: string }[] | null; external_issues?: Record<string, number> | null;
  groups?: Group[] | null; perm_groups?: Holder[] | null; perm_users?: Holder[] | null;
  templates?: { permissionTemplates?: Template[] } | null;
  projects?: Project[] | null; measures?: Record<string, Measures> | null;
  gates?: Gate[] | null; profiles?: Profile[] | null; profile_deltas?: Record<string, ProfileDelta> | null;
  lang_loc?: Record<string, number> | null; main_langs?: string[] | null;
  views?: View[] | null; ncd?: NewCode | null; ce?: Task[] | null; sample?: Sample[] | null; api_usage?: ApiUsage[];
};

const LISTS = ["plugins", "plugin_updates", "bindings", "github_cfg", "gitlab_cfg", "users", "webhooks", "notifications", "rule_repos",
  "groups", "perm_groups", "perm_users", "projects", "gates", "profiles", "main_langs", "views", "ce", "sample"] as const;
const OBJECTS = ["provided", "transport", "status", "upgrades", "sysinfo", "plugin_rules", "alm", "license", "ide_tokens", "organization",
  "settings", "external_issues", "templates", "measures", "profile_deltas", "lang_loc", "ncd"] as const;

/** Parsed JSON as review data. Throws a RangeError naming the first part that has the wrong shape. */
export function reviewData(json: unknown): ReviewData {
  const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!isObject(json)) throw new RangeError("data.json: not a review");
  const absent = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && !v.length);
  for (const key of LISTS) {
    const value = json[key];
    if (!absent(value) && !(Array.isArray(value) && value.every((x) => x !== null))) throw new RangeError(`data.json: "${key}" should be a list`);
  }
  for (const key of OBJECTS) {
    if (!absent(json[key]) && !isObject(json[key])) throw new RangeError(`data.json: "${key}" should be an object`);
  }
  return json as ReviewData;
}
