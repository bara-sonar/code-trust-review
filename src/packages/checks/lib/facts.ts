// What the dashboard says about the instance itself, outside the questions. Pure.
import { commas, get, or, str, truthy } from "../../compat/python.ts";
import { daysAgo, type Time } from "../../compat/time.ts";
import type { Gate, ReviewData } from "../../model/data.ts";
import { STALE_DAYS } from "../../scoring/score.ts";

export type Facts = { product: string; edition: unknown; version: string; loc: number; projects: number; analysed: number | null;
  users: number | null };
export type Note = { title: string; text: string; link: string };
export type ProjectRow = { key: string; name: string; loc: number; days: number | null; stale: boolean; gate: string; gateName: string };
export type GateRow = { name: string; kind: string; default: boolean; conditions: number; projects: number | null; cayc: string };
export type ProfileRow = { name: string; language: string; kind: string; default: boolean; projects: number; inherits: boolean;
  missing: number | null };
export type Tables = { projects: ProjectRow[]; gates: GateRow[]; profiles: ProfileRow[] };

const obj = <T extends object>(value: T | null | undefined): Partial<T> => (or(value, {}) ?? {}) as Partial<T>;
const list = <T>(value: T[] | null | undefined): T[] => (or(value, []) ?? []) as T[];
const loc = (d: ReviewData): number => Object.values(d.measures ?? {}).reduce((n, v) => n + Math.trunc(Number(or(v.ncloc, 0))), 0);
const externalPlugins = (d: ReviewData) => list(d.plugins).filter((p) => p.type === "EXTERNAL").map((p) => p.name);

/** Facts for the 'Instance details' panel. */
export function basics(d: ReviewData): [string, string][] {
  const system: Record<string, unknown> = obj(d.sysinfo).System ?? {};
  const lic = obj(d.license);
  let alm: unknown[] = Object.entries(obj(d.alm)).filter(([, v]) => truthy(v)).map(([k]) => k);
  if (d.cloud) {
    const org = list(obj(d.organization).organizations)[0] ?? {};
    alm = truthy(org.alm) ? [org.alm!.key] : [];
  }
  const excluded = Object.entries(obj(d.settings)).filter(([k, v]) => k.includes("clusion") && truthy(v));
  const sample = list(d.sample);
  const licensed = (["loc", "maxLoc"] as const).every((k) => typeof lic[k] === "number");
  return [
    ["Instance", String(d.url) + (truthy(d.org) ? ` (organisation ${d.org})` : "")],
    ["Installed version", d.cloud ? "SonarQube Cloud" : `${str(get(obj(d.status), "version", "?"))} ${str(get(system, "Edition", ""))}`.trim()],
    ["Lines of code", `${commas(loc(d))} (sum of main branches)` + (licensed ? `; licence: ${commas(lic.loc as number)} of ${commas(lic.maxLoc as number)}` : "")],
    ["Total projects", String(list(d.projects).length)],
    ["DevOps platform(s)", alm.filter(truthy).join(", ") || "none configured"],
    ["User accounts", truthy(d.users) ? String(d.users!.length) : "not readable"],
    ["Third-party plugins", externalPlugins(d).join(", ") || "none"],
    ["Global exclusions", excluded.map(([k, v]) => `${k}=${str(v)}`).join("; ") || "none"],
    ["Project-level exclusions", `${sample.filter((x) => truthy(x.settings)).length} of ${sample.length} sampled projects override exclusion settings`],
    ["Collected", get(d, "collectedAt", "") as string],
  ];
}

/** Things worth knowing that no review question covers: shown on the overview, never scored. */
export function platformNotes(d: ReviewData): Note[] {
  const t = obj(d.transport);
  if (t.scheme !== "http") return [];
  const tried = truthy(t.tried_https) ? " An https connection was tried first and failed." : "";
  return [{ title: "SonarQube is reached over plain http",
    text: "Tokens, passwords and source code travel unencrypted between SonarQube, scanners and browsers." + tried +
      " Put SonarQube behind TLS, for example with a reverse proxy that serves https.",
    link: "https://docs.sonarsource.com/sonarqube-server/server-installation/network-security/securing-behind-proxy" }];
}

/** Headline numbers for the dashboard overview. */
export function facts(d: ReviewData): Facts {
  const system: Record<string, unknown> = obj(d.sysinfo).System ?? {};
  return { product: d.cloud ? "SonarQube Cloud" : "SonarQube Server",
    edition: d.cloud ? "" : get(system, "Edition", ""),
    version: d.cloud ? "" : get(obj(d.status), "version", "") as string,
    loc: loc(d),
    projects: list(d.projects).length,
    analysed: (d.projects ?? null) === null ? null : d.projects!.filter((x) => x.lastAnalysisDate).length,
    users: truthy(d.users) ? d.users!.length : null };
}

/** Clean as You Code column. A built-in gate that nothing uses is neutral: the status says nothing about the instance. */
function gateCayc(g: Gate): string {
  if (g.isBuiltIn && !g.isDefault && Array.isArray(g.projects) && !g.projects.length) return "built-in, unused";
  return or(g.caycStatus, "unknown");
}

const result = (status: unknown): string | undefined => (status === "OK" ? "Passed" : status === "ERROR" ? "Failed" : undefined);

/** Rows for the sortable project, gate and profile tables. */
export function buildTables(d: ReviewData, now: Time): Tables {
  const measures = d.measures ?? {};
  const sample = new Map(list(d.sample).map((s) => [s.key, s]));
  const gates = list(d.gates);
  const fallback = gates.find((g) => g.isDefault)?.name ?? "";
  const gateOf = new Map<string, string>();
  for (const g of gates) if (!g.isDefault) for (const k of list(g.projects)) gateOf.set(k, g.name);
  const projects = list(d.projects).map((p) => {
    const k = p.key;
    const m = obj(measures[k]);
    const age = daysAgo(p.lastAnalysisDate, now);
    return { key: k, name: get(p, "name", k) as string, loc: Math.trunc(Number(or(m.ncloc, 0))), days: age, stale: age === null || age > STALE_DAYS,
      gate: result(m.alert_status) ?? result(obj(sample.get(k)?.gateStatus).status) ?? "Unknown", gateName: gateOf.get(k) ?? fallback };
  }).sort((a, b) => b.loc - a.loc);
  const deltas = d.profile_deltas ?? {};
  return {
    projects,
    gates: gates.map((g) => ({ name: g.name, kind: g.isBuiltIn ? "Built-in" : "Custom", default: truthy(g.isDefault),
      conditions: list(g.conditions).length, projects: (g.projects ?? null) === null ? null : g.projects!.length, cayc: gateCayc(g) })),
    profiles: list(d.profiles).map((p) => ({ name: p.name, language: p.language, kind: p.isBuiltIn ? "Built-in" : "Custom",
      default: truthy(p.isDefault), projects: get(p, "projectCount", 0) as number, inherits: truthy(p.parentKey),
      missing: obj(deltas[p.key]).missing ?? null })),
  };
}
