// The rule that answers each review question from collected data. Pure.
//
// A rule returns [answer, evidence] where answer is "Yes", "Partial", "No", "N/A" or null.
// null means "no honest signal in the API": the question is left out of the score and shown under
// "Still to answer". answers.toml can still override any answer.
import { commas, compare, count, fixed, get, mostCommon, or, round, str, truthy } from "../../compat/python.ts";
import { collectionTime, daysAgo, parseTime } from "../../compat/time.ts";
import type { AlmRef, Condition, Gate, Holder, Measures, NewCode, Plugin, Profile, Project, ReviewData, Sample, User } from "../../model/data.ts";
import type { Choice, Finding, Findings } from "../../model/review.ts";
import type { Question } from "../../scoring/sheet.ts";

const NO_ANALYSIS = "No analysed projects yet.";
const MIN_ACCOUNTS = 3; // below this, "100% of accounts are active" says nothing about adoption
const EVERYONE = new Set(["anyone", "sonar-users", "members"]);

const share = (n: number, total: number) => (total ? n / total : 0);
const pct = (x: number) => `${round(x * 100)}%`;
const grade = (x: number, yes: number, partial: number): Choice => (x >= yes ? "Yes" : x >= partial ? "Partial" : "No");
const lower = (items: string[]) => items.map((x) => x.toLowerCase());
const everyone = (items: string[]) => lower(items).some((x) => EVERYONE.has(x));
const lastSeen = (u: User) => or(get(u, "sonarQubeLastConnectionDate"), get(u, "lastConnectionDate"));
const int = (value: unknown) => Math.trunc(Number(value));
const obj = <T extends object>(value: T | null | undefined): Partial<T> => (or(value, {}) ?? {}) as Partial<T>;
const list = <T>(value: T[] | null | undefined): T[] => (or(value, []) ?? []) as T[];
const distinct = <T>(items: T[]) => [...new Set(items)];

function names(items: Iterable<unknown>, n = 6): string {
  const all = [...items];
  return all.slice(0, n).map(str).join(", ") + (all.length > n ? ` (+${all.length - n} more)` : "");
}

/** Groups and users as readable text: 'the sonar-administrators group; no individual users'. */
export function who(groups: string[], users: string[], n = 6): string {
  const g = groups.length ? (groups.length === 1 ? `the ${names(groups, n)} group` : `the groups ${names(groups, n)}`) : "no groups";
  const u = users.length ? (users.length === 1 ? `the user ${names(users, n)}` : `the users ${names(users, n)}`) : "no individual users";
  return `${g}; ${u}`;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}

/** Python raises on a missing key; keep that, so the rule reports an error instead of scoring NaN. */
function need<T extends object, K extends keyof T>(object: T | null | undefined, key: K): NonNullable<T[K]> {
  if (!object || !(key in object)) {
    const e = new Error(`'${String(key)}'`);
    e.name = "KeyError";
    throw e;
  }
  return object[key] as NonNullable<T[K]>;
}

const newConditions = (g: Partial<Gate>) => list<Condition>(g.conditions).filter((c) => c.metric.startsWith("new_"));

/** Why a condition can never fail, or null. */
function neverFails(c: Condition): string | null {
  const m = c.metric;
  const e = Number(or(get(c, "error", 0), 0));
  if ((m.endsWith("coverage") && c.op === "LT" && e <= 0) || (m.includes("hotspots_reviewed") && e <= 0)) return `${m} < 0% never fails`;
  return m.includes("duplicated_lines_density") && e >= 100 ? `${m} > 100% never fails` : null;
}

/** Placeholder or inconsistent conditions of one custom gate. */
function gateIssues(g: Gate): string[] {
  const by = new Map(list<Condition>(g.conditions).map((c) => [c.metric, c]));
  const issues = [...by.values()].map(neverFails).filter((x) => x !== null).map((x) => `'${g.name}': ${x}`);
  for (const prefix of ["new_", ""]) {
    const sec = by.get(prefix + "security_rating");
    const rel = by.get(prefix + "reliability_rating");
    if (sec && rel && Number(need(sec, "error")) > Number(need(rel, "error"))) issues.push(`'${g.name}': security rating is looser than reliability`);
  }
  return issues;
}

export class Review {
  private questions: Question[];
  private d: ReviewData;
  private developers: number | null | undefined;
  private repos: number | null | undefined;
  private now;
  private sample: Sample[];
  private projects: Project[];
  private projectsUnknown: boolean; // null = the call failed; [] = read fine, nothing there
  private analysed: Project[];
  private noAnalysis: boolean;
  private gates: Gate[];
  private customGates: Gate[];
  private defaultGate: Gate | null;
  private overridden: Set<string>;
  private unknownGates: Gate[];
  private extPlugins: Plugin[];

  /** Note: fills in the default gate's project list in `d`, which the dashboard tables read. */
  constructor(questions: Question[], d: ReviewData, developers?: number | null, repos?: number | null) {
    this.questions = questions;
    this.d = d;
    this.developers = developers;
    this.repos = repos;
    this.now = collectionTime(d.collectedAt);
    this.sample = list(d.sample);
    this.projects = list(d.projects);
    this.projectsUnknown = d.projects === null || d.projects === undefined;
    this.analysed = this.projects.filter((p) => p.lastAnalysisDate);
    this.noAnalysis = !this.projectsUnknown && !this.analysed.length;
    this.gates = list(d.gates);
    this.customGates = this.gates.filter((g) => !g.isBuiltIn);
    this.defaultGate = this.gates.find((g) => g.isDefault) ?? null;
    this.overridden = new Set(this.gates.filter((g) => !g.isDefault).flatMap((g) => list(g.projects)));
    this.unknownGates = this.gates.filter((g) => !g.isDefault && (g.projects === null || g.projects === undefined));
    if (this.defaultGate) this.defaultGate.projects = this.projects.map((p) => p.key).filter((k) => !this.overridden.has(k));
    this.extPlugins = list(d.plugins).filter((p) => p.type === "EXTERNAL");
  }

  private holders(perm: string): [string[], string[]] {
    const has = (x: Holder) => (get(x, "permissions", [] as string[]) as string[]).includes(perm);
    return [list(this.d.perm_groups).filter(has).map((x) => x.name!),
      list(this.d.perm_users).filter(has).map((x) => String(get(x, "login", get(x, "name"))))];
  }

  /** A value of the "System" section of api/system/info. */
  private system(key: string): unknown {
    return (obj(this.d.sysinfo).System ?? {})[key];
  }

  private edition(): string {
    return String(or(this.system("Edition"), "")).toLowerCase();
  }

  private organisation() {
    return list(obj(this.d.organization).organizations)[0] ?? {};
  }

  private almBound(): boolean {
    if (this.d.cloud) return truthy(this.organisation().alm);
    return Object.values(obj(this.d.alm)).some(truthy);
  }

  /** [global webhooks, sampled projects with their own webhook, projects read]; null when nothing could be read. */
  private webhookCounts(): [number, number, number] | null {
    const w = this.d.webhooks ?? null;
    const known = this.sample.filter((s) => (s.webhooks ?? null) !== null);
    if (w === null && !known.length) return null;
    return [list(w).length, known.filter((s) => truthy(s.webhooks)).length, known.length];
  }

  private aiSignals(): string[] {
    const s = obj(this.d.settings);
    const out: string[] = [];
    // Recent versions ship a built-in AI-qualified gate ("Sonar way for Agentic AI"), so an AI gate only counts
    // once a project uses it or someone has made their own.
    const aiGates = this.gates.filter((g) => g.isAiCodeSupported && (truthy(g.projects) || !g.isBuiltIn)).map((g) => g.name);
    if (aiGates.length) out.push(`quality gates qualified for AI Code Assurance (${names(aiGates)})`);
    const flagged = this.projects.filter((p) => truthy(p.containsAiCode));
    if (flagged.length) out.push(`${flagged.length} project(s) labelled as containing AI-generated code`);
    if (str(get(s, "sonar.ai.suggestions.enabled", "")).toUpperCase().startsWith("ENABLED")) out.push("AI CodeFix is enabled");
    const aiProfiles = list(this.d.profiles)
      .filter((p) => p.name.toLowerCase().split(/\s+/).includes("ai") && (truthy(p.projectCount) || p.isDefault)).map((p) => p.name);
    if (aiProfiles.length) out.push(`AI-specific quality profiles in use (${names(distinct(aiProfiles))})`);
    return out;
  }

  run(): Findings {
    const out: Findings = {};
    for (const [ref] of this.questions) {
      const rule = (this as unknown as Record<string, (() => Finding) | undefined>)["q" + ref.replace(".", "_")];
      try {
        out[ref] = rule ? rule.call(this) : [null, ""];
      } catch (thrown) { // one broken rule must not sink the report
        const e = thrown as Error;
        out[ref] = [null, `rule error: ${e.name}: ${e.message}`];
      }
    }
    return out;
  }

  /** Sampled projects for which this list could be fetched (null means the call failed). */
  private with<K extends keyof Sample>(field: K) {
    return this.sample.filter((s) => (s[field] ?? null) !== null) as (Sample & { [P in K]: NonNullable<Sample[P]> })[];
  }

  // ---- 1. Preliminary -------------------------------------------------------------
  q1_1(): Finding {
    const d = this.d;
    if (d.cloud) return ["Yes", "SonarQube Cloud (always current)."];
    const v = get(obj(d.status), "version", "?") as string;
    const edition = get(obj(d.sysinfo).System ?? {}, "Edition", "?");
    const up = obj(d.upgrades);
    const ev = `Version ${str(v)}, ${str(edition)} edition.`;
    if ("installedVersionActive" in up) {
      if (truthy(up.installedVersionActive)) {
        const newer = (get(up, "upgrades") ?? []).map((u) => u.version ?? null);
        return ["Yes", ev + " Still an active version." + (newer.length ? ` Newer available: ${names(newer, 3)}.` : "")];
      }
      return ["No", ev + ` No longer active (latest LTA: ${str(get(up, "latestLTA", get(up, "latestLTS", "?")))}).`];
    }
    const major = int(/^\d+/.exec(v)?.[0] ?? 0);
    if (major && major < 25) return ["No", ev + " Pre-2025 release line."];
    return [null, ev + " Update centre could not confirm whether this is still an active release."];
  }

  q1_2(): Finding {
    const users = list(this.d.users);
    if (!users.length) return [null, "User list not available to this token."];
    if (users.length < MIN_ACCOUNTS && !this.developers) {
      return [null, `Only ${users.length} user account(s): too few to judge adoption. Add the number of developers to compare with headcount.`];
    }
    const dated = users.some((u) => truthy(lastSeen(u)));
    const a30 = users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 30).length;
    const a90 = users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 90).length;
    if (!dated && !this.developers) return [null, `${users.length} user accounts; last sign-in dates are not exposed here.`];
    const ev = `${users.length} user accounts, ${a30} signed in during the last 30 days and ${a90} during the last 90.`;
    if (this.developers) {
      const r = share(dated ? a90 : users.length, this.developers);
      return [grade(r, 0.75, 0.4), ev + ` That is ${pct(r)} of the ${this.developers} developers you gave.`];
    }
    const r = share(a90, users.length);
    return [grade(r, 0.6, 0.3), ev + ` ${pct(r)} of accounts are active. Add the number of developers to judge adoption against headcount.`];
  }

  q1_3(): Finding {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    if (!this.projects.length) return ["No", "No projects analysed yet: the organisation has 0 projects."];
    const analysed = this.analysed;
    const recent = analysed.filter((p) => daysAgo(p.lastAnalysisDate, this.now, 9999) <= 30);
    const ev = `${analysed.length} of ${this.projects.length} projects have been analysed; ${recent.length} in the last 30 days.`;
    if (this.repos) {
      const r = share(analysed.length, this.repos);
      return [grade(r, 0.75, 0.4), ev + ` That is ${pct(r)} of the ${this.repos} repositories you gave.`];
    }
    const bound = list(this.d.bindings).length;
    const note = bound ? ` ${bound} projects are bound to a DevOps repository; binding data only covers repositories already imported, ` +
      "so it cannot show repositories that were never onboarded." : "";
    const r = share(recent.length, this.projects.length);
    return [grade(r, 0.7, 0.4), ev + ` Signal used: share of projects analysed in the last 30 days (${pct(r)}); the repository count is not in the public API (add the number of repositories to compare).${note}`];
  }

  q1_4(): Finding {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("analyses");
    if (!sample.length) return [null, "Analysis history not readable."];
    const cis: string[] = [];
    let auto = 0;
    for (const s of sample) {
      const recent = s.analyses.slice(0, 10).map((a) => a.ci ?? null);
      const good = recent.filter((x): x is string => !!x && !["undetected", "unknown"].includes(x.toLowerCase()));
      if (recent.length && good.length >= recent.length / 2) {
        auto += 1;
        cis.push(...distinct(good));
      }
    }
    const r = share(auto, sample.length);
    const counted = count(cis);
    let ev = `${auto}/${sample.length} sampled projects are analysed from a detected CI` +
      (counted.size ? ` (${names(mostCommon(counted).map(([c]) => c))}).` : ".");
    if (counted.get("Autoscan")) ev += " 'Autoscan' is SonarQube Cloud automatic analysis: automated, but it cannot fail a pipeline or import coverage.";
    return [grade(r, 0.75, 0.25), ev];
  }

  /** Cloud only: neither source of organisation details answered. */
  private orgUnreadable(): boolean {
    return !(truthy(obj(this.d.organization).organizations) || truthy(this.d.nav_org));
  }

  private navAlm() {
    return obj(obj(this.d.nav_org).organization).alm;
  }

  q1_5(): Finding {
    const d = this.d;
    if (d.cloud) {
      if (this.orgUnreadable()) return [null, "Organisation details not readable with this token."];
      const alm = or(obj(this.organisation().alm).key, obj(this.navAlm()).key);
      return alm ? ["Yes", `Organisation is bound to ${str(alm)}.`] : ["No", "Organisation is not bound to a DevOps platform."];
    }
    if ((d.alm ?? null) === null) return [null, "DevOps platform settings not readable with this token."];
    const configured = Object.entries(d.alm!).filter(([, v]) => truthy(v)).map(([k]) => k);
    const onboarding: Record<string, unknown> = obj(d.sysinfo).Onboarding ?? {};
    const bound = list(d.bindings).length || Object.entries(onboarding)
      .filter(([k]) => k.startsWith("Bound Projects")).reduce<number>((n, [, v]) => n + (v as number), 0);
    if (!configured.length) return ["No", "No DevOps platform integration is configured; analysis is token-only."];
    const listed = `Configured: ${names(configured)}.`;
    if (this.projectsUnknown) return [null, `${listed} Project list not readable, so binding coverage is unknown.`];
    if (!this.projects.length) return [null, `${listed} No projects yet, so binding coverage cannot be judged.`];
    if ((d.bindings ?? null) === null && !truthy(onboarding)) return [null, `${listed} Project bindings not readable, so binding coverage is unknown.`];
    const r = share(bound, this.projects.length);
    return [r >= 0.5 ? "Yes" : "Partial", `${listed} ${bound}/${this.projects.length} projects bound (${pct(r)}).`];
  }

  q1_6(): Finding {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const known = this.with("prs");
    if (!known.length) {
      if (!this.d.cloud && this.edition() === "community") {
        return ["No", "Pull request analysis is not available on this instance (edition without PR analysis)."];
      }
      return [null, "Pull request lists not readable with this token."];
    }
    const n = known.filter((s) => truthy(s.prs)).length;
    const r = share(n, known.length);
    return [grade(r, 0.5, 0.01), `${n}/${known.length} sampled projects have analysed pull requests. Decoration inside the PR depends on the DevOps binding (see 1.5).`];
  }

  q1_7(): Finding {
    const known = this.sample.filter((s) => "qgWait" in s);
    if (!known.length) return [null, "Scanner context not readable, so it is unknown whether a failed gate breaks the build."];
    const n = known.filter((s) => truthy(s.qgWait)).length;
    const r = share(n, known.length);
    const ev = `${n}/${known.length} sampled projects scan with sonar.qualitygate.wait=true (pipeline fails on a red gate).`;
    if (r >= 0.5) return ["Yes", ev];
    if (n) return ["Partial", ev];
    if (this.almBound() && this.sample.some((s) => truthy(s.prs))) {
      return ["Partial", ev + " Pull requests are analysed on a bound DevOps platform, so the result can be a required status check; whether it is required is not visible from Sonar."];
    }
    return ["No", ev + " No sign that a red gate stops a pipeline or a merge (branch protection is not visible from Sonar)."];
  }

  q1_8(): Finding {
    const counts = this.webhookCounts();
    if (!counts) return [null, "Webhooks not readable with this token."];
    const [glob, proj, known] = counts;
    const notes = list(this.d.notifications);
    const note = notes.length ? ` The token's own account has ${notes.length} notification subscription(s); other users' subscriptions are not visible.` : "";
    if (glob || proj) return ["Yes", `${glob} global webhook(s); ${proj} of ${known} sampled projects have their own.${note}`];
    if (this.almBound() && !this.d.cloud && Array.isArray(this.d.bindings) && !this.d.bindings.length) {
      return ["No", "No webhooks, and although a DevOps platform is configured no project is bound to it, so results reach neither pull requests nor a team channel." + note];
    }
    if (this.almBound()) {
      if (this.noAnalysis || !this.sample.length) {
        return [null, "No webhooks, and no project has been analysed yet, so there are no results to reach pull requests or a team channel." + note];
      }
      return ["Partial", "No webhooks. Results can reach pull requests through the DevOps binding, but nothing notifies a team channel." + note];
    }
    return ["No", "No webhooks and no DevOps binding: failed gates only reach people who subscribed to email notifications." + note];
  }

  q1_9(): Finding {
    const [gg, gu] = this.holders("gateadmin");
    const [pg, pu] = this.holders("profileadmin");
    if (!(gg.length || gu.length || pg.length || pu.length)) return [null, "Global permissions not readable with this token."];
    const ev = `Quality Gate admin: ${who(gg, gu)}. Quality Profile admin: ${who(pg, pu)}.`;
    if (everyone([...gg, ...pg])) return ["No", ev + " Every user can change gates or profiles."];
    if (distinct([...gg, ...pg]).length <= 3 && distinct([...gu, ...pu]).length <= 5) return ["Yes", ev + " Confirm the teams know who this is."];
    return ["Partial", ev + " Ownership is spread over many holders."];
  }

  q1_10(): Finding {
    const users = list(this.d.users);
    if (users.length && users.some((u) => "sonarLintLastConnectionDate" in u)) {
      const active = or(users.filter((u) => daysAgo(lastSeen(u), this.now, 9999) <= 90), users);
      const ide = users.filter((u) => daysAgo(u.sonarLintLastConnectionDate, this.now, 9999) <= 90);
      if (active.length < MIN_ACCOUNTS) return [null, `Only ${active.length} active user(s): too few to judge IDE adoption.`];
      const r = share(ide.length, active.length);
      return [grade(r, 0.3, 0.001), `${ide.length} of ${active.length} active users connected an IDE (Connected Mode) in the last 90 days (${pct(r)}).`];
    }
    const tokens = this.d.ide_tokens;
    if (tokens && truthy(tokens.checked)) {
      if (tokens.checked < MIN_ACCOUNTS) return [null, `Only ${tokens.checked} active user(s) to check for IDE tokens: too few to judge IDE adoption.`];
      const r = share(tokens.ide, tokens.checked);
      return [grade(r, 0.3, 0.001), `${tokens.ide} of ${tokens.checked} active users hold a user token created by SonarQube for IDE ` +
        `(${pct(r)}). Token names are a proxy for Connected Mode, not a measure of IDE use.`];
    }
    return [null, "Neither IDE connection dates nor user token names are exposed to this token, so there is no honest signal."];
  }

  q1_11(): Finding {
    const vw = this.d.views ?? null;
    const webhooks = this.webhookCounts();
    const fresh = list(vw).filter((v) => daysAgo(v.analysisDate, this.now, 9999) <= 45);
    const hooks = webhooks && (webhooks[0] || webhooks[1]);
    const signals = [...(fresh.length ? [`${fresh.length} portfolio(s)/application(s) refreshed in the last 45 days`] : []),
      ...(hooks ? ["webhooks send results to other systems"] : [])];
    if (signals.length) {
      const text = signals.join("; ");
      return [signals.length > 1 ? "Yes" : "Partial", text[0].toUpperCase() + text.slice(1).toLowerCase() + ". Which non-developer teams read them needs confirming."];
    }
    if (vw !== null && webhooks !== null && (truthy(vw) || !["community", "developer"].includes(this.edition()))) {
      return ["No", "No portfolio or application refreshed recently and no webhooks: reporting is only used inside the Sonar UI."];
    }
    return [null, "No portfolio or webhook signal available on this edition or token."];
  }

  q1_12(): Finding {
    // The external_* rule repositories are built-in importers present on every instance, so their existence
    // proves nothing. Only issues actually imported from them (or a plugin) count.
    const imported = Object.entries(this.d.external_issues ?? {});
    const found: string[] = [];
    if (imported.length) found.push("imported external issues (" + names(imported.sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`)) + ")");
    if (this.extPlugins.length) found.push(`third-party plugins (${names(this.extPlugins.map((p) => p.name))})`);
    if (found.length) return ["Yes", "Other analysis tools feed Sonar: " + found.join("; ") + "."];
    return [null, "No imported external issues or third-party plugins seen. The external_* rule repositories exist on every instance, so they are not evidence. " +
      "Tools that run outside Sonar are not visible."];
  }

  q1_13(): Finding {
    const loc = Object.entries(this.d.lang_loc ?? {});
    if (!loc.length) return [null, this.noAnalysis ? NO_ANALYSIS + " No language distribution available." : "No language distribution available."];
    const total = loc.reduce((n, [, v]) => n + v, 0);
    const top = loc.sort((a, b) => b[1] - a[1]).slice(0, 5);
    return ["Yes", "By lines of code: " + top.map(([l, n]) => `${l} ${pct(n / total)}`).join(", ") + "."];
  }

  // ---- 2. Administration ----------------------------------------------------------
  q2_1(): Finding {
    if (this.d.cloud) return ["N/A", "SonarQube Cloud always requires authentication for private projects."];
    const v = obj(this.d.settings)["sonar.forceAuthentication"] ?? this.system("Force authentication") ?? null;
    if (v === null) return [null, "Setting not readable with this token."];
    const value = str(v).toLowerCase();
    return [value === "true" ? "Yes" : "No", `sonar.forceAuthentication = ${value}.`];
  }

  q2_2(): Finding {
    const g = list(this.d.perm_groups).filter((x) => truthy(x.permissions));
    const u = list(this.d.perm_users).filter((x) => truthy(x.permissions));
    if (!g.length && !u.length) return [null, "Global permissions not readable with this token."];
    const ev = `${g.length} groups and ${u.length} individual users hold global permissions` +
      (u.length ? ` (users: ${names(u.map((x) => get(x, "login", "?")))}).` : ".");
    const answer = u.length <= 1 ? "Yes" : u.length <= Math.max(3, g.length) ? "Partial" : "No";
    return [answer, ev + " The rationale for each assignment needs confirming with the team."];
  }

  q2_3(): Finding {
    if (!(truthy(this.d.perm_groups) || truthy(this.d.perm_users))) return [null, "Global permissions not readable with this token."];
    const parts: string[] = [];
    const problems: string[] = [];
    const labels = [["admin", "Administer System"], ["gateadmin", "Quality Gate admin"], ["profileadmin", "Quality Profile admin"], ["scan", "Execute Analysis"]];
    for (const [perm, label] of labels) {
      const [g, u] = this.holders(perm);
      parts.push(`${label}: ${who(g, u, 4)}`);
      problems.push(...this.permissionProblems(perm, label, g, u));
    }
    let ev = parts.join("; ") + ".";
    const unsized = this.holders("admin")[0].length > 0 && !truthy(this.d.groups);
    if (unsized) ev += " Group member counts were unreadable, so the number of administrators is unknown.";
    if (!problems.length) return [unsized ? "Partial" : "Yes", ev];
    const severe = problems.filter((p) => !p.includes("Execute Analysis is granted to every user"));
    return [severe.length ? "No" : "Partial", ev + " Issues: " + problems.join("; ") + "."];
  }

  /** What is wrong with who holds one global permission (groups g, users u). */
  private permissionProblems(perm: string, label: string, g: string[], u: string[]): string[] {
    const problems: string[] = [];
    if (lower(g).includes("anyone")) problems.push(`${label} is granted to Anyone (unauthenticated)`);
    if (perm !== "scan" && everyone(g)) problems.push(`${label} is granted to every user`);
    if (perm === "admin") {
      const size = new Map<string, number>(list(this.d.groups).map((x) => [x.name, get(x, "membersCount", 0) as number]));
      const n = g.reduce((total, x) => total + (size.get(x) ?? 0), 0) + u.length;
      if (n > 10) problems.push(`${n} people can administer the system`);
    }
    if (perm === "scan" && everyone(g)) problems.push("Execute Analysis is granted to every user rather than CI service accounts");
    return problems;
  }

  q2_4(): Finding {
    const t = obj(this.d.templates).permissionTemplates ?? null;
    if (t === null) return [null, "Permission templates not readable with this token."];
    const patterned = t.filter((x) => truthy(x.projectKeyPattern)).map((x) => x.name);
    const ev = `${t.length} template(s): ${names(t.map((x) => x.name))}.` +
      (patterned.length ? ` Key patterns on: ${names(patterned)}.` : " None uses a project key pattern.");
    if (t.length > 1 || patterned.length) return ["Yes", ev];
    return ["Partial", ev + " Only the default template exists; check it has been tailored."];
  }

  q2_5(): Finding {
    const d = this.d;
    const s = obj(d.settings);
    if (d.cloud) {
      if (this.orgUnreadable()) return [null, "Organisation details not readable with this token."];
      const alm: AlmRef = or(this.organisation().alm, this.navAlm(), {});
      if (truthy(alm.membersSync)) return ["Yes", `Members are synchronised from ${str(alm.key)}.`];
      return truthy(alm.key) ? ["Partial", `Bound to ${str(alm.key)} but member sync is off.`] : ["No", "Organisation is not bound to a DevOps platform."];
    }
    const prov = this.system("External Users and Groups Provisioning");
    const auto = [...list(d.github_cfg), ...list(d.gitlab_cfg)].filter((c) => c.provisioningType === "AUTO_PROVISIONING");
    const managed = list(d.groups).filter((g) => truthy(g.managed));
    const scim = str(get(s, "sonar.scim.enabled", "")).toLowerCase() === "true";
    if (truthy(prov) || auto.length || managed.length || scim) {
      return ["Yes", `Users and groups are provisioned automatically (${str(or(prov, scim ? "SCIM" : "DevOps platform"))}); ${managed.length} managed groups.`];
    }
    if (!(truthy(d.users) || truthy(d.groups) || truthy(d.settings))) return [null, "Users, groups and settings not readable with this token."];
    const providers = count(list(d.users).map((u) => u.externalProvider ?? null).filter((p) => p !== null && p !== "sonarqube"));
    if (providers.size) return ["Partial", `Users sign in through ${names(providers.keys())} (just-in-time), but groups and permissions are not synchronised.`];
    return ["No", "No external provisioning: users and groups are managed by hand in SonarQube."];
  }

  q2_6(): Finding {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    const keys: string[] = this.projects.map((p) => p.key);
    if (keys.length < 5) return ["N/A", keys.length ? `Only ${keys.length} projects: too few to judge a convention.` : "No projects yet: nothing to judge."];
    // the shape of a key: its separator characters, and whether it has upper case
    const shape = (k: string) => JSON.stringify([distinct([...k.replace(/[A-Za-z0-9]/g, "")]).sort(compare).join(""), k !== k.toLowerCase()]);
    const [[common, n]] = mostCommon(count(keys.map(shape)));
    const [seps, upper] = JSON.parse(common);
    const r = share(n, keys.length);
    const odd = keys.filter((k) => shape(k) !== common);
    const ev = `${pct(r)} of keys share one shape (separators '${seps || "none"}', ${upper ? "mixed" : "lower"} case).`;
    return [grade(r, 0.8, 0.5), ev + (odd.length ? ` Outliers: ${names(odd, 5)}.` : "")];
  }

  q2_7(): Finding {
    if (this.d.cloud) return ["N/A", "Plugins do not exist on SonarQube Cloud."];
    if ((this.d.plugins ?? null) === null) return [null, "Plugin list not readable with this token."];
    if (!this.extPlugins.length) return ["N/A", "No third-party plugins installed."];
    return ["Yes", "Installed: " + names(this.extPlugins.map((p) => `${p.name} ${str(get(p, "version", ""))}`.trim()), 12) + "."];
  }

  private noPlugins(): boolean {
    return truthy(this.d.cloud) || ((this.d.plugins ?? null) !== null && !this.extPlugins.length);
  }

  q2_8(): Finding {
    if (this.noPlugins()) return ["N/A", "No third-party plugins."];
    if (!this.extPlugins.length) return [null, "Plugin list not readable with this token."];
    const behind = new Set(list(this.d.plugin_updates));
    const listed = this.extPlugins.map((p) => `${p.name} ${str(get(p, "version", ""))}`.trim() +
      (behind.has(or(p.key, p.name)) ? " (update available)" : ""));
    return [null, "Installed: " + names(listed, 12) + ". The API does not record who installed a plugin or why."];
  }

  q2_9(): Finding {
    if (this.noPlugins()) return ["N/A", "No third-party plugins."];
    const rules = this.d.plugin_rules ?? null;
    if (!this.extPlugins.length || rules === null) return [null, "Could not tell which plugin rules are active in a quality profile."];
    const entries = Object.entries(rules);
    const idle = entries.filter(([, v]) => v === 0).map(([k]) => k);
    const unmatched = entries.filter(([, v]) => v === null).map(([k]) => k);
    const used = entries.filter(([, v]) => truthy(v)).length;
    const ev = `${used} plugin(s) have rules active in a profile in use` + (idle.length ? `; no active rules for ${names(idle)}` : "") +
      (unmatched.length ? `; rule repository not found for ${names(unmatched)}` : "") + ".";
    if (idle.length) return [used ? "Partial" : "No", ev + " Plugins with no active rules are candidates for removal."];
    if (unmatched.length) return used ? ["Partial", ev] : [null, ev];
    return ["Yes", ev + " Whether each is still needed is a question for the team."];
  }

  // ---- 3. Quality Gates -----------------------------------------------------------
  q3_1(): Finding {
    const g = this.defaultGate;
    if (!g) return [null, "Quality gates not readable."];
    if (truthy(g.isBuiltIn)) return ["Yes", `Default gate is the built-in '${g.name}'.`];
    const cayc = g.caycStatus ?? null;
    if (cayc === null) return [null, `Default gate is custom: '${g.name}', but its Clean as You Code status is not readable.`];
    return [cayc === "non-compliant" ? "No" : "Yes", `Default gate is custom: '${g.name}' (Clean as You Code status: ${cayc}).`];
  }

  q3_2(): Finding {
    const cg = this.customGates;
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!cg.length) return ["N/A", "No custom gates."];
    const unknown = cg.filter((g) => (g.caycStatus ?? null) === null).map((g) => g.name);
    if (unknown.length) return [null, `Clean as You Code status not readable for: ${names(unknown)}.`];
    const bad = cg.filter((g) => g.caycStatus === "non-compliant").map((g) => g.name);
    const ev = `${cg.length - bad.length}/${cg.length} custom gates keep the Sonar way conditions.` + (bad.length ? ` Not extending it: ${names(bad)}.` : "");
    return [!bad.length ? "Yes" : bad.length < cg.length ? "Partial" : "No", ev];
  }

  private used(): Gate[] {
    return this.gates.filter((g) => truthy(g.projects));
  }

  q3_3(): Finding {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (this.noAnalysis) {
      const n = newConditions(obj(this.defaultGate)).length;
      return [null, `No project is analysed yet, so no gate is in use. The default gate has ${n} New Code condition(s).`];
    }
    const used = or(this.used(), this.defaultGate ? [this.defaultGate] : []);
    if (!used.length) return [null, "Quality gates not readable."];
    const none: string[] = [];
    const heavy: string[] = [];
    for (const g of used) {
      const fresh = newConditions(g).length;
      if (!fresh) none.push(g.name);
      else if (list(g.conditions).length - fresh > fresh) heavy.push(g.name);
    }
    if (none.length) return ["No", `Gates in use without any New Code condition: ${names(none)}.`];
    for (const g of this.unknownGates) { // may or may not be in use
      const fresh = newConditions(g).length;
      if (!fresh || list(g.conditions).length - fresh > fresh) return this.unknownUsage();
    }
    if (heavy.length) return ["Partial", `Gates dominated by overall-code conditions: ${names(heavy)}.`];
    return ["Yes", `All ${used.length} gate(s) in use focus on New Code.`];
  }

  q3_4(): Finding {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!this.customGates.length) return ["N/A", "No custom gates."];
    const issues = this.customGates.flatMap(gateIssues);
    if (issues.length) {
      const affected = distinct(issues.map((i) => i.split(":")[0])).length;
      return [affected >= this.customGates.length / 2 ? "No" : "Partial", "Placeholder or inconsistent conditions: " + names(issues, 8) + "."];
    }
    return ["Yes", `No placeholder conditions found in ${this.customGates.length} custom gate(s).`];
  }

  private unknownUsage(): Finding {
    return [null, `Project list not readable for gate(s): ${names(this.unknownGates.map((g) => g.name))}.`];
  }

  q3_5(): Finding {
    if (this.unknownGates.length) return this.unknownUsage();
    if (this.noAnalysis) return [null, NO_ANALYSIS];
    const m = obj(this.d.measures);
    const rows: string[] = [];
    let total = 0;
    let fail = 0;
    for (const g of this.gates) {
      const st = (get(g, "projects") ?? []).map((k) => obj(m[k]).alert_status).filter(truthy);
      if (st.length) {
        const f = st.filter((s) => s === "ERROR").length;
        total += st.length;
        fail += f;
        rows.push(`'${g.name}' ${f}/${st.length} failing`);
      }
    }
    if (!total) { // no alert_status measure (SonarQube Cloud): fall back to the sampled projects
      const st = this.sample.map((s) => obj(s.gateStatus).status).filter((x) => truthy(x) && x !== "NONE");
      if (!st.length) return [null, "No gate status available."];
      total = st.length;
      fail = st.filter((x) => x === "ERROR").length;
      rows.push(`${fail}/${total} sampled projects failing`);
    }
    const causes = count(this.sample.flatMap((s) => list(obj(s.gateStatus).conditions).filter((c) => c.status === "ERROR").map((c) => need(c, "metricKey"))));
    const r = share(fail, total);
    const ev = `${pct(r)} of projects fail their gate (${rows.join("; ")}).` +
      (causes.size ? ` Most common failing conditions: ${names(mostCommon(causes).slice(0, 4).map(([k]) => k))}.` : "");
    return [r > 0.5 ? "Yes" : r > 0.25 ? "Partial" : "No", ev];
  }

  q3_6(): Finding {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    const n = this.customGates.length;
    if (!n && this.noAnalysis) return ["N/A", "No custom gates, and no project is analysed yet: nothing to clean up."];
    return [n > 5 ? "Yes" : n > 3 ? "Partial" : "No", n ? `${n} custom gate(s): ${names(this.customGates.map((g) => g.name))}.` : "No custom gates."];
  }

  q3_7(): Finding {
    if (!this.gates.length) return [null, "Quality gates not readable."];
    if (!this.customGates.length) {
      if (this.noAnalysis) return ["N/A", "No custom gates, and no project is analysed yet: nothing to judge."];
      return ["No", "No custom gates, so none can be unused."];
    }
    if (this.unknownGates.length) return this.unknownUsage();
    const unused = this.customGates.filter((g) => !g.isDefault && !truthy(g.projects)).map((g) => g.name);
    return unused.length ? ["Yes", `Custom gates with no project: ${names(unused)}.`] : ["No", "Every custom gate is used by at least one project."];
  }

  q3_8(): Finding {
    const [g, u] = this.holders("gateadmin");
    if (!(g.length || u.length)) return [null, "Global permissions not readable with this token."];
    const deleg = this.customGates.filter((x) => truthy(x.delegUsers) || truthy(x.delegGroups)).map((x) => x.name);
    const ev = `Gates can be edited by ${who(g, u)}.` + (deleg.length ? ` Per-gate delegation on: ${names(deleg)}.` : "");
    if (everyone(g)) return ["No", ev + " That includes every user."];
    return [g.length <= 2 && u.length <= 3 ? "Yes" : "Partial", ev + " Whether changes are reviewed needs confirming with the team."];
  }

  q3_9(): Finding {
    if (!this.gates.length || this.unknownGates.length || this.projectsUnknown) return [null, "Gate assignment is not readable."];
    if (!this.projects.length) return [null, "No projects yet, so no gate is assigned to anything."];
    const sizes = new Map<string, number>(this.gates.map((g) => [g.name, list(g.projects).length]));
    const used = [...sizes].filter(([, c]) => c);
    if (used.length < 2) return ["No", `Every project uses one gate (${names(used.map(([n]) => n)) || "none"}), so there are no levels of conditions.`];
    const small = Math.min(...used.map(([, c]) => c));
    const ev = `${used.length} gates are in use: ` + [...used].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(", ") + " projects.";
    if (small >= Math.max(2, 0.05 * this.projects.length)) return ["Yes", ev + " The split looks deliberate; confirm the levels are documented."];
    return ["Partial", ev + " At least one gate covers only a handful of projects, which looks more like an exception than a level."];
  }

  // ---- 4. Quality Profiles --------------------------------------------------------
  private langProfiles(): [string[], Profile[]] {
    const main = list(this.d.main_langs);
    return [main, list(this.d.profiles).filter((p) => !main.length || main.includes(p.language))];
  }

  /** In-use custom profiles whose top-most parent is not built-in. */
  private copied(profiles: Profile[]): Profile[] {
    const byKey = new Map(list(this.d.profiles).map((p) => [p.key, p]));
    const root = (p: Profile) => {
      while (byKey.has(p.parentKey!)) p = byKey.get(p.parentKey!)!;
      return p;
    };
    return profiles.filter((p) => !p.isBuiltIn && (p.isDefault || truthy(p.projectCount)) && !root(p).isBuiltIn);
  }

  q4_1(): Finding {
    const [main, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const deltas = obj(this.d.profile_deltas);
    const copied = this.copied(ps);
    if (!copied.length && this.noAnalysis) return [null, "No copied profiles, and no project is analysed yet, so profile governance cannot be judged."];
    if (!copied.length) return ["Yes", `Profiles in use for ${names(main) || "all languages"} are built-in or inherit from Sonar way.`];
    const unknown = copied.filter((p) => !truthy(obj(deltas[p.key]).sonarWay)).map((p) => p.name);
    if (unknown.length) return [null, `Copied (non-inherited) profiles in use, but they could not be compared with Sonar way: ${names(unknown)}.`];
    const notes: string[] = [];
    let worst: Choice = "Partial";
    for (const p of copied) {
      const dl = deltas[p.key]!;
      const age = daysAgo(or(p.userUpdatedAt, p.rulesUpdatedAt), this.now);
      const miss = share(dl.missing, dl.sonarWay);
      notes.push(`'${p.name}' (${p.language}) misses ${dl.missing} of ${dl.sonarWay} Sonar way rules, adds ${dl.extra}, last edited ${age ?? "?"} days ago`);
      if (miss > 0.1 || (age ?? 0) > 365) worst = "No";
    }
    return [worst, "Copied (non-inherited) profiles in use: " + notes.join("; ") + "."];
  }

  q4_2(): Finding {
    const [main, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const custom = ps.filter((p) => !p.isBuiltIn);
    const unused = custom.filter((p) => !p.isDefault && !truthy(p.projectCount)).map((p) => `${p.name} (${p.language})`);
    const perLang = count(custom.map((p) => p.language));
    const ev = `${custom.length} custom profile(s) across ${names(main) || "all languages"}.`;
    if (unused.length) return ["No", ev + ` Unused: ${names(unused)}.`];
    if (this.noAnalysis) return [null, ev + " No project is analysed yet, so profile use cannot be judged."];
    if (!custom.length) return ["Yes", ev + " Every project uses the built-in profiles."];
    const many = [...perLang].filter(([, n]) => n > 3).map(([l]) => l);
    return many.length ? ["Partial", ev + ` More than three for: ${names(many)}.`] : ["Yes", ev + " All are in use."];
  }

  q4_3(): Finding {
    const [, ps] = this.langProfiles();
    if (!ps.length) return [null, "Quality profiles not readable."];
    const custom = ps.filter((p) => !p.isBuiltIn);
    const multi = [...count(custom.map((p) => p.language))].filter(([, n]) => n > 1).map(([l]) => l);
    if (!multi.length) return ["N/A", "No language has more than one custom profile."];
    const rel = custom.filter((p) => multi.includes(p.language));
    const inherited = rel.filter((p) => truthy(p.parentKey));
    return [grade(share(inherited.length, rel.length), 0.99, 0.01), `${inherited.length}/${rel.length} custom profiles for ${names(multi)} inherit from a parent.`];
  }

  // ---- 5. Projects ----------------------------------------------------------------
  q5_1(): Finding {
    if (this.projectsUnknown) return [null, "Project list not readable."];
    if (!this.projects.length) return [null, NO_ANALYSIS];
    const stale = this.projects.filter((p) => daysAgo(p.lastAnalysisDate, this.now, 99999) > 28);
    const never = stale.filter((p) => !p.lastAnalysisDate);
    const r = share(stale.length, this.projects.length);
    const oldest = stale.filter((p) => p.lastAnalysisDate).sort((a, b) => compare(a.lastAnalysisDate!, b.lastAnalysisDate!));
    const ev = `${stale.length}/${this.projects.length} projects (${pct(r)}) not analysed in the last 4 weeks, ${never.length} never analysed.` +
      (oldest.length ? ` Oldest: ${names(oldest.map((p) => p.key), 5)}.` : "");
    return [!stale.length ? "No" : r <= 0.2 ? "Partial" : "Yes", ev];
  }

  q5_2(): Finding {
    const ages = this.projects.map((p) => daysAgo(p.lastAnalysisDate, this.now)).filter((a) => a !== null);
    if (!ages.length) {
      if (this.projectsUnknown) return [null, "Project list not readable."];
      return ["No", this.projects.length ? "No project has ever been analysed." : "No project has ever been analysed: the organisation has 0 projects."];
    }
    const week = ages.filter((a) => a <= 7).length;
    const latest = ages.reduce((a, b) => Math.min(a, b), Infinity);
    return [latest <= 3 ? "Yes" : latest <= 14 ? "Partial" : "No", `Most recent analysis ${latest} day(s) ago; ${week} projects analysed in the last 7 days.`];
  }

  q5_3(): Finding {
    const m = Object.entries(this.d.measures ?? {});
    if (!m.some(([, v]) => truthy(v.ncloc))) return [null, this.noAnalysis ? NO_ANALYSIS : "No size data."];
    // largest first; equal sizes by key, descending
    const byValue = (a: [number, string], b: [number, string]) => b[0] - a[0] || compare(b[1], a[1]);
    const sizes = m.map(([k, v]): [number, string] => [int(or(v.ncloc, 0)), k]).sort(byValue);
    const huge = sizes.filter(([n]) => n >= 500_000);
    const dur = this.longestAnalyses();
    const slow = [...dur].map(([k, v]): [number, string] => [v / 60000, k]).sort(byValue).slice(0, 3);
    let ev = huge.length ? `${huge.length} project(s) over 500k LOC (${names(huge.map(([n, k]) => `${k} ${commas(n)}`), 4)}).`
      : `No project over 500k LOC (largest: ${sizes[0][1]} ${commas(sizes[0][0])}).`;
    if (slow.length) ev += " Slowest server-side processing: " + slow.map(([mn, k]) => `${k} ${fixed(mn, 1)} min`).join(", ") + ".";
    ev += " Scanner-side duration is only visible in CI logs.";
    if (huge.length && !dur.size) return [null, ev + " No analysis durations were readable, so performance cannot be judged."];
    const worst = slow.length ? slow[0][0] : 0;
    return [worst > 30 ? "No" : worst > 15 ? "Partial" : "Yes", ev];
  }

  /** The longest server-side processing of each project, in milliseconds. */
  private longestAnalyses(): Map<string, number> {
    const dur = new Map<string, number>();
    const longest = (key: string, ms: number) => dur.set(key, Math.max(dur.get(key) ?? 0, ms));
    for (const t of list(this.d.ce)) if (truthy(t.executionTimeMs) && truthy(t.componentKey)) longest(t.componentKey!, t.executionTimeMs!);
    for (const s of this.sample) if (truthy(s.durations)) longest(s.key, s.durations!.reduce((a, b) => Math.max(a, b), -Infinity));
    return dur;
  }

  q5_4(): Finding {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const m = obj(this.d.measures);
    const known = this.sample.map((s): [Sample, NewCode] => [s, or(s.ncd, this.d.ncd, {})])
      .filter(([s, ncd]) => (ncd.type ?? null) !== null && ncd.type !== "?"
        // versions unknown, or one analysis: "the version never changes" cannot be told yet
        && !(ncd.type === "PREVIOUS_VERSION" && list(s.analyses).length < 2));
    if (!known.length) return [null, "New Code definition not readable, or every sampled project has too few analyses to judge it."];
    const notes: string[] = [];
    let ok = 0;
    for (const [s, ncd] of known) {
      const t = ncd.type;
      const val = ncd.value ?? null;
      const versions = new Set(list(s.analyses).map((a) => a.version ?? null).filter((v) => v !== null && v !== "not provided"));
      const measured = obj(m[s.key]);
      const fresh = int(or(measured.new_lines, 0));
      let bad: string | null = null;
      if (t === "PREVIOUS_VERSION" && versions.size < 2) bad = "Previous version, but the version never changes";
      else if (t === "NUMBER_OF_DAYS" && int(or(val, 0)) > 90) bad = `${val}-day window`;
      else if (t === "SPECIFIC_ANALYSIS") bad = "pinned to a specific analysis";
      else if (fresh > 10000 && fresh > 0.3 * int(or(measured.ncloc, 1))) bad = "New Code covers a large share of the project";
      notes.push(bad ?? `${t} (fine)`);
      if (!bad) ok += 1;
    }
    const r = share(ok, known.length);
    return [grade(r, 0.8, 0.5), `${ok}/${known.length} sampled projects have a sensible New Code definition. Breakdown: ` +
      mostCommon(count(notes)).map(([k, v]) => `${k}: ${v}`).join("; ") + "."];
  }

  q5_5(): Finding {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("branches");
    if (!sample.length) return [null, "Branch lists not readable."];
    const n = sample.filter((s) => s.branches.length > 1).length;
    return [grade(share(n, sample.length), 0.5, 0.01), `${n}/${sample.length} sampled projects analyse branches other than main.`];
  }

  q5_6(): Finding {
    if (!this.sample.length) return [null, NO_ANALYSIS];
    const sample = this.with("analyses");
    if (!sample.length) return [null, "Analysis history not readable."];
    const gaps: number[] = [];
    let versioned = 0;
    for (const s of sample) {
      const times = s.analyses.map((a) => {
        const t = parseTime(need(a, "date"));
        if (!t) {
          const e = new Error(`time data '${a.date}' does not match format '%Y-%m-%dT%H:%M:%S%z'`);
          e.name = "ValueError";
          throw e;
        }
        return t.ms;
      }).sort((a, b) => a - b);
      if (times.length > 1) gaps.push(median(times.slice(1).map((b, i) => (b - times[i]) / 1000 / 86400)));
      if (new Set(s.analyses.map((a) => a.version ?? null).filter((v) => v !== null && v !== "not provided")).size >= 2) versioned += 1;
    }
    const med = gaps.length ? median(gaps) : null;
    const regular = med !== null && med <= 7;
    const vr = share(versioned, sample.length);
    const ev = (med !== null ? `Median gap between main-branch analyses: ${fixed(med, 1)} days. ` : "Too few analyses to measure cadence. ") +
      `${versioned}/${sample.length} sampled projects change their version between analyses.`;
    return [regular && vr >= 0.5 ? "Yes" : regular || vr >= 0.5 ? "Partial" : "No", ev];
  }

  q5_7(): Finding {
    const s = this.sample.filter((x) => (x.permUsers ?? null) !== null && (x.permGroups ?? null) !== null);
    if (this.noAnalysis) return [null, NO_ANALYSIS];
    if (!s.length || !s.some((x) => x.permUsers || x.permGroups)) return [null, "Project permissions not readable with this token."];
    const good = s.filter((x) => x.permUsers! <= 1 && x.permGroups! >= 1).length;
    return [grade(share(good, s.length), 0.8, 0.5), `${good}/${s.length} sampled projects are permissioned through groups (at most one individual user grant). Whether the groups map to team ownership needs confirming.`];
  }

  q5_8(): Finding {
    if (!this.gates.length || this.projectsUnknown) return [null, "Quality gates or project list not readable."];
    if (!this.projects.length) return [null, "No projects yet, so there is nothing to override."];
    if (this.unknownGates.length) return this.unknownUsage();
    const r = share(this.overridden.size, this.projects.length);
    const by = this.gates.filter((g) => !g.isDefault && truthy(g.projects)).map((g) => `'${g.name}' ${g.projects!.length}`);
    if (!this.overridden.size) return ["No", "Every project uses the default gate."];
    return [r <= 0.1 ? "Partial" : "Yes", `${this.overridden.size} project(s) (${pct(r)}) use a non-default gate: ${names(by)}.`];
  }

  // ---- 6. Reporting ---------------------------------------------------------------
  q6_1(): Finding {
    if (this.d.cloud) return [null, "Portfolios on SonarQube Cloud are an Enterprise feature on the new API: not collected yet."];
    const v = this.d.views ?? null;
    const unavailable = this.noPortfolios();
    if (unavailable) return unavailable;
    if (v === null) return [null, "Portfolio list not readable."];
    if (!v.length) return ["No", "No portfolios or applications exist."];
    const kinds = count(v.map((x) => x.qualifier));
    return ["Partial", `${kinds.get("VW") ?? 0} portfolios and ${kinds.get("APP") ?? 0} applications exist. Who maintains them and the reporting need must be confirmed, then set to Yes.`];
  }

  private noPortfolios(): Finding | null {
    const edition = this.edition();
    if (!["community", "developer"].includes(edition) || truthy(this.d.views)) return null;
    return ["N/A", `Portfolios are not available in ${edition[0].toUpperCase() + edition.slice(1)} edition.`];
  }

  q6_2(): Finding {
    if (this.d.cloud) return ["N/A", "SonarQube Server only."];
    const unavailable = this.noPortfolios();
    if (unavailable) return unavailable;
    if ((this.d.views ?? null) === null) return [null, "Portfolio list not readable."];
    const vw = list(this.d.views).filter((x) => x.qualifier === "VW");
    if (!vw.length) return ["N/A", "No portfolios."];
    const modes = count(vw.map((x) => or(x.selectionMode, "?")));
    const auto = [...modes].filter(([k]) => ["REGEXP", "TAGS", "REST"].includes(k)).reduce((n, [, c]) => n + c, 0);
    return [grade(share(auto, vw.length), 0.6, 0.01), "Selection modes: " + mostCommon(modes).map(([k, n]) => `${k} ${n}`).join(", ") + "."];
  }

  q6_3(): Finding {
    const counts = this.webhookCounts();
    if (counts && (counts[0] || counts[1])) return ["Yes", `${counts[0]} global webhook(s) and ${counts[1]} project webhook(s) send results to other systems.`];
    return [null, "No webhooks seen. Reporting through the Web API leaves no trace on the Sonar side."];
  }

  q6_4(): Finding {
    const vw = list(this.d.views).filter((v) => v.qualifier === "VW" || v.qualifier === "APP");
    if (!vw.length) return [null, "No portfolios or applications to judge."];
    const dated = vw.filter((v) => v.analysisDate);
    if (!dated.length) return [null, `${vw.length} portfolio(s)/application(s), but their refresh dates are not exposed.`];
    const fresh = dated.filter((v) => daysAgo(v.analysisDate, this.now, 9999) <= 45);
    return [grade(share(fresh.length, dated.length), 0.6, 0.01), `${fresh.length} of ${dated.length} portfolios/applications were refreshed in the last 45 days.`];
  }

  // ---- 7/8: AI and SCA ------------------------------------------------------------
  q7_1(): Finding {
    const signals = this.aiSignals();
    if (signals.length) return ["Yes", "Signs of AI-assisted development: " + signals.join("; ") + "."];
    return [null, "Nothing in the configuration shows whether AI assistants are used."];
  }

  q7_5(): Finding {
    if (this.edition() === "community") return ["N/A", "Sonar AI features are not part of the Community Build."];
    const signals = this.aiSignals();
    if (signals.length) return ["Yes", "Sonar AI features are in use: " + signals.join("; ") + "."];
    // Features switched on prove awareness; none switched on does not prove the opposite, so ask.
    return [null, "No Sonar AI feature is switched on (AI CodeFix, AI Code Assurance gates or labels), which says nothing about awareness."];
  }

  q8_1(): Finding {
    const f = this.d.features;
    if (Array.isArray(f) && f.some((x) => str(x).toLowerCase().includes("sca"))) {
      return ["Yes", "The SCA feature is enabled on this instance. Dependency findings themselves are not read: no documented endpoint exposes them."];
    }
    return [null, "SCA is " + (Array.isArray(f) ? "not enabled" : "not detectable") + " on this instance."];
  }
}
