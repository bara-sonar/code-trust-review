"""The review questions and the rule that answers each one from collected data.

A rule returns (answer, evidence) where answer is "Yes", "Partial", "No", "N/A" or None.
None means "no honest signal in the API": the question is left out of the score and shown under
"Worth discussing". answers.toml can still override any answer.
"""
import re
from collections import Counter
from datetime import datetime, timezone
from statistics import median

# (ref, domain, sub-area, question, flags)
# flags: R = reverse-scored, G3/G4/G5 = maturity gate, H = heuristic, D = no API signal exists (always "Worth discussing"
#        unless the person answers it), T = answered in free text, which is shown but never scored
QUESTIONS = [
    ("1.1", "Preliminary Questions", "Adoption", "What version of SonarQube is installed?", ""),
    ("1.2", "Preliminary Questions", "Adoption", "Who is using the tool, and how many developers/teams?", "H"),
    ("1.3", "Preliminary Questions", "Adoption", "Are many/all projects in the organisation being analysed?", "H"),
    ("1.4", "Preliminary Questions", "DevOps integration", "Is analysis automated as part of CI pipeline execution?", "G3 H"),
    ("1.5", "Preliminary Questions", "DevOps integration", "What DevOps platform(s) are you using (e.g., GitHub)?", ""),
    ("1.6", "Preliminary Questions", "DevOps integration", "Are you analysing Pull Requests and seeing the results in your DevOps platform?", "H"),
    ("1.7", "Preliminary Questions", "Enforcement & ownership", "Are Quality Gates failing pipelines or blocking merges?", "G4 H"),
    ("1.8", "Preliminary Questions", "Enforcement & ownership", "Who gets notified when a Quality Gate fails?", "H"),
    ("1.9", "Preliminary Questions", "Enforcement & ownership", "Who administers Quality Gates and Quality Profiles?", "G5 H"),
    ("1.10", "Preliminary Questions", "Tooling & reach", "Do developers use the SonarQube IDE extension, and are they connecting the IDE to the server?", "H"),
    ("1.11", "Preliminary Questions", "Tooling & reach", "Outside of developers and teams, who is using Sonar reporting?", "H"),
    ("1.12", "Preliminary Questions", "Tooling & reach", "Are you using any security or analysis tools?", "H"),
    ("1.13", "Preliminary Questions", "Tooling & reach", "What is the primary language across most of your projects?", ""),
    ("2.1", "Administration", "Authentication & permissions", "Is forced user authentication enabled (Admin > Configuration > Security)?", ""),
    ("2.2", "Administration", "Authentication & permissions", "Global permissions: users vs groups, and what is the rationale for assignments?", "H"),
    ("2.3", "Administration", "Authentication & permissions", "Who has Execute Analysis, Quality Gate/Profile admin, and Administer System permissions?", "H"),
    ("2.4", "Administration", "Templates & conventions", "Are permission templates in use?", "H"),
    ("2.5", "Administration", "Templates & conventions", "Are they integrated with GitHub for syncing?", ""),
    ("2.6", "Administration", "Templates & conventions", "Is the project key convention appropriate and consistent?", "H"),
    ("2.7", "Administration", "Marketplace", "Are any 3rd party plugins in use?", ""),
    ("2.8", "Administration", "Marketplace", "Who installed them, and why?", "D T"),
    ("2.9", "Administration", "Marketplace", "Are they truly needed, or creating noise?", "H"),
    ("3.1", "Quality Gates", "Gate foundations", "Is the default Quality Gate Sonar Way?", ""),
    ("3.2", "Quality Gates", "Gate foundations", "Do custom gates extend Sonar Way?", ""),
    ("3.3", "Quality Gates", "Gate foundations", "Are there conditions on New Code?", ""),
    ("3.4", "Quality Gates", "Condition quality", "Are the additional criteria meaningful?", "H"),
    ("3.5", "Quality Gates", "Condition quality", "Are gates too strict (do projects fail because of the conditions)?", "R H"),
    ("3.6", "Quality Gates", "Condition quality", "Is there a large number of custom gates (consider clean-up)?", "R"),
    ("3.7", "Quality Gates", "Condition quality", "Are any gates not used at all?", "R"),
    ("3.8", "Quality Gates", "Condition quality", "Are gate definitions well controlled?", "H"),
    ("3.9", "Quality Gates", "Condition quality", "Is there a hierarchy or levels of conditions?", "H"),
    ("4.1", "Quality Profiles", "Profile governance", "If copied/non-inherited profiles exist, how are rules selected, and is there a periodic review?", "H"),
    ("4.2", "Quality Profiles", "Profile governance", "Are there too many profiles, and are they all actively used (consider clean-up)?", ""),
    ("4.3", "Quality Profiles", "Profile governance", "If multiple profiles exist, how are rules organised (hierarchy)?", ""),
    ("5.1", "Projects", "Activity & freshness", "Are any projects scanned more than 4 weeks ago, and why?", "R"),
    ("5.2", "Projects", "Activity & freshness", "How recent is the most recent scan?", ""),
    ("5.3", "Projects", "Activity & freshness", "Are there any huge projects, and is analysis performance acceptable?", "H"),
    ("5.4", "Projects", "Analysis setup", "Does the New Code period/definition make sense (on a representative active project)?", "H"),
    ("5.5", "Projects", "Analysis setup", "Are branches present?", ""),
    ("5.6", "Projects", "Analysis setup", "What is the frequency of analysis and the versioning approach (Activity tab)?", "H"),
    ("5.7", "Projects", "Permissions & overrides", "Are project permissions based on users or groups, and are they meaningful?", "H"),
    ("5.8", "Projects", "Permissions & overrides", "Are there any project-level Quality Gate overrides?", "R"),
    ("6.1", "Reporting (Leaders)", "Portfolios & Applications", "Are Portfolios/Applications used, who creates and maintains them, and what is the selection method and reporting need?", "H"),
    ("6.2", "Reporting (Leaders)", "Portfolios & Applications", "If using Portfolios, is pattern matching on project keys/names used (SQS only)?", ""),
    ("6.3", "Reporting (Leaders)", "Reporting use", "Are there other reporting mechanisms (e.g., custom reporting via the web API)?", "H"),
    ("6.4", "Reporting (Leaders)", "Reporting use", "Are report capabilities utilised effectively?", "H"),
    ("7.1", "AI usage", "Current AI usage", "Do they use AI in their process?", "H"),
    ("7.2", "AI usage", "Current AI usage", "If so, what AI?", "D T"),
    ("7.3", "AI usage", "Current AI usage", "How is it used?", "D T"),
    ("7.4", "AI usage", "AI roadmap", "Do they have any initiatives for implementing/expanding AI?", "D"),
    ("7.5", "AI usage", "AI roadmap", "Is the team aware of SonarQube's AI features?", "H"),
    ("7.6", "AI usage", "AI roadmap", "Would a walkthrough of those features be useful?", "D"),
    ("8.1", "Advanced Security", "SCA awareness & plans", "Is the team aware of SonarQube's SCA features?", "H"),
    ("8.2", "Advanced Security", "SCA awareness & plans", "Are there any initiatives for implementing open source security in the dev workflow?", "D"),
    ("8.3", "Advanced Security", "Security ownership", "Which team is responsible for security decisions?", "D T"),
    ("8.4", "Advanced Security", "Security ownership", "Would a walkthrough of SCA be useful?", "D"),
    ("8.5", "Advanced Security", "Current SCA tooling", "What tools do they currently use for SCA?", "D T"),
    ("8.6", "Advanced Security", "Current SCA tooling", "How do they use these tools?", "D T"),
]

# Offered under "Additional details" on the setup screen: what the API can never answer.
NO_SIGNAL = [q for q in QUESTIONS if "D" in q[4].split()]

NO_ANALYSIS = "No analysed projects yet."
MIN_ACCOUNTS = 3  # below this, "100% of accounts are active" says nothing about adoption
EVERYONE = {"anyone", "sonar-users", "members"}
TIME_FORMAT = "%Y-%m-%dT%H:%M:%S%z"


def days_ago(ts, now, default=None):
    if not ts:
        return default
    try:
        return (now - datetime.strptime(ts, TIME_FORMAT)).days
    except ValueError:
        return default


def collection_time(ts):
    """When the data was collected, so re-scoring old data gives the same ages."""
    try:
        return datetime.strptime(ts or "", TIME_FORMAT)
    except ValueError:
        return datetime.now(timezone.utc)


def share(n, total):
    return n / total if total else 0.0


def pct(x):
    return f"{round(x * 100)}%"


def grade(x, yes, partial):
    return "Yes" if x >= yes else "Partial" if x >= partial else "No"


def names(items, n=6):
    items = list(items)
    return ", ".join(map(str, items[:n])) + (f" (+{len(items) - n} more)" if len(items) > n else "")


def who(groups, users, n=6):
    """Groups and users as readable text: 'the sonar-administrators group; no individual users'."""
    groups, users = list(groups), list(users)
    g = (f"the {names(groups, n)} group" if len(groups) == 1 else f"the groups {names(groups, n)}") if groups else "no groups"
    u = (f"the user {names(users, n)}" if len(users) == 1 else f"the users {names(users, n)}") if users else "no individual users"
    return f"{g}; {u}"


class Review:
    def __init__(self, d, developers=None, repos=None):
        self.d, self.developers, self.repos = d, developers, repos
        self.now = collection_time(d.get("collectedAt"))
        self.sample = d.get("sample") or []
        self.projects = d.get("projects") or []
        self.projects_unknown = d.get("projects") is None  # None = the call failed; [] = read fine, nothing there
        self.analysed = [p for p in self.projects if p.get("lastAnalysisDate")]
        self.no_analysis = not self.projects_unknown and not self.analysed
        self.gates = d.get("gates") or []
        self.custom_gates = [g for g in self.gates if not g.get("isBuiltIn")]
        self.default_gate = next((g for g in self.gates if g.get("isDefault")), None)
        overridden = {k for g in self.gates if not g.get("isDefault") for k in g.get("projects") or []}
        self.overridden = overridden
        self.unknown_gates = [g for g in self.gates if not g.get("isDefault") and g.get("projects") is None]
        if self.default_gate is not None:
            self.default_gate["projects"] = [p["key"] for p in self.projects if p["key"] not in overridden]
        self.ext_plugins = [p for p in (d.get("plugins") or []) if p.get("type") == "EXTERNAL"]

    def holders(self, perm):
        g = [x["name"] for x in self.d.get("perm_groups") or [] if perm in x.get("permissions", [])]
        u = [x.get("login", x.get("name")) for x in self.d.get("perm_users") or [] if perm in x.get("permissions", [])]
        return g, u

    def edition(self):
        return (((self.d.get("sysinfo") or {}).get("System") or {}).get("Edition") or "").lower()

    def alm_bound(self):
        d = self.d
        if d["cloud"]:
            org = ((d.get("organization") or {}).get("organizations") or [{}])[0]
            return bool(org.get("alm"))
        return any((d.get("alm") or {}).values())

    def webhook_counts(self):
        """(global webhooks, sampled projects with their own webhook); None when nothing could be read."""
        w = self.d.get("webhooks")
        known = [s for s in self.sample if s.get("webhooks") is not None]
        if w is None and not known:
            return None
        return len(w or []), sum(1 for s in known if s["webhooks"]), len(known)

    def ai_signals(self):
        s = self.d.get("settings") or {}
        out = []
        # Recent versions ship a built-in AI-qualified gate ("Sonar way for Agentic AI"), so an AI gate only counts
        # once a project uses it or someone has made their own.
        ai_gates = [g["name"] for g in self.gates if g.get("isAiCodeSupported") and (g.get("projects") or not g.get("isBuiltIn"))]
        if ai_gates:
            out.append(f"quality gates qualified for AI Code Assurance ({names(ai_gates)})")
        flagged = [p["key"] for p in self.projects if p.get("containsAiCode")]
        if flagged:
            out.append(f"{len(flagged)} project(s) labelled as containing AI-generated code")
        if str(s.get("sonar.ai.suggestions.enabled", "")).upper().startswith("ENABLED"):
            out.append("AI CodeFix is enabled")
        ai_prof = [p["name"] for p in self.d.get("profiles") or [] if "ai" in p["name"].lower().split() and (p.get("projectCount") or p.get("isDefault"))]
        if ai_prof:
            out.append(f"AI-specific quality profiles in use ({names(set(ai_prof))})")
        return out

    def run(self):
        out = {}
        for ref, *_ in QUESTIONS:
            fn = getattr(self, "q" + ref.replace(".", "_"), None)
            try:
                out[ref] = fn() if fn else (None, "")
            except Exception as e:  # one broken rule must not sink the report
                out[ref] = (None, f"rule error: {type(e).__name__}: {e}")
        return out

    def _with(self, field):
        """Sampled projects for which this list could be fetched (None means the call failed)."""
        return [s for s in self.sample if s.get(field) is not None]

    # ---- 1. Preliminary -------------------------------------------------------------
    def q1_1(self):
        d = self.d
        if d["cloud"]:
            return "Yes", "SonarQube Cloud (always current)."
        v = (d.get("status") or {}).get("version", "?")
        edition = ((d.get("sysinfo") or {}).get("System") or {}).get("Edition", "?")
        up = d.get("upgrades") or {}
        ev = f"Version {v}, {edition} edition."
        if "installedVersionActive" in up:
            if up["installedVersionActive"]:
                newer = [u.get("version") for u in up.get("upgrades", [])]
                return "Yes", ev + " Still an active version." + (f" Newer available: {names(newer, 3)}." if newer else "")
            return "No", ev + f" No longer active (latest LTA: {up.get('latestLTA', up.get('latestLTS', '?'))})."
        major = int(re.match(r"\d+", v).group()) if re.match(r"\d+", v) else 0
        if major and major < 25:
            return "No", ev + " Pre-2025 release line."
        return None, ev + " Update centre could not confirm whether this is still an active release."

    def q1_2(self):
        users = self.d.get("users") or []
        if not users:
            return None, "User list not available to this token."
        if len(users) < MIN_ACCOUNTS and not self.developers:
            return None, f"Only {len(users)} user account(s): too few to judge adoption. Add the number of developers to compare with headcount."
        last = lambda u: u.get("sonarQubeLastConnectionDate") or u.get("lastConnectionDate")
        dated = any(last(u) for u in users)
        a30 = sum(1 for u in users if days_ago(last(u), self.now, 9999) <= 30)
        a90 = sum(1 for u in users if days_ago(last(u), self.now, 9999) <= 90)
        if not dated and not self.developers:
            return None, f"{len(users)} user accounts; last sign-in dates are not exposed here."
        ev = f"{len(users)} user accounts, {a30} signed in during the last 30 days and {a90} during the last 90."
        if self.developers:
            r = share(a90 if dated else len(users), self.developers)
            return grade(r, 0.75, 0.4), ev + f" That is {pct(r)} of the {self.developers} developers you gave."
        r = share(a90, len(users))
        return grade(r, 0.6, 0.3), ev + f" {pct(r)} of accounts are active. Add the number of developers to judge adoption against headcount."

    def q1_3(self):
        if self.projects_unknown:
            return None, "Project list not readable."
        if not self.projects:
            return "No", "No projects analysed yet: the organisation has 0 projects."
        analysed = self.analysed
        recent = [p for p in analysed if days_ago(p["lastAnalysisDate"], self.now, 9999) <= 30]
        ev = f"{len(analysed)} of {len(self.projects)} projects have been analysed; {len(recent)} in the last 30 days."
        if self.repos:
            r = share(len(analysed), self.repos)
            return grade(r, 0.75, 0.4), ev + f" That is {pct(r)} of the {self.repos} repositories you gave."
        bound = len(self.d.get("bindings") or [])
        note = (f" {bound} projects are bound to a DevOps repository; binding data only covers repositories already imported, "
                "so it cannot show repositories that were never onboarded.") if bound else ""
        r = share(len(recent), len(self.projects))
        return grade(r, 0.7, 0.4), ev + f" Signal used: share of projects analysed in the last 30 days ({pct(r)}); the repository count is not in the public API (add the number of repositories to compare).{note}"

    def q1_4(self):
        if not self.sample:
            return None, NO_ANALYSIS
        sample = self._with("analyses")
        if not sample:
            return None, "Analysis history not readable."
        cis, auto = Counter(), 0
        for s in sample:
            recent = [a.get("ci") for a in s["analyses"][:10]]
            good = [x for x in recent if x and x.lower() not in ("undetected", "unknown")]
            if recent and len(good) >= len(recent) / 2:
                auto += 1
                cis.update(set(good))
        r = share(auto, len(sample))
        ev = f"{auto}/{len(sample)} sampled projects are analysed from a detected CI" + (f" ({names(c for c, _ in cis.most_common())})." if cis else ".")
        if cis.get("Autoscan"):
            ev += " 'Autoscan' is SonarQube Cloud automatic analysis: automated, but it cannot fail a pipeline or import coverage."
        return grade(r, 0.75, 0.25), ev

    def _org_unreadable(self):
        """Cloud only: neither source of organisation details answered."""
        return not ((self.d.get("organization") or {}).get("organizations") or self.d.get("nav_org"))

    def q1_5(self):
        d = self.d
        if d["cloud"]:
            if self._org_unreadable():
                return None, "Organisation details not readable with this token."
            org = ((d.get("organization") or {}).get("organizations") or [{}])[0]
            alm = (org.get("alm") or {}).get("key") or (((d.get("nav_org") or {}).get("organization") or {}).get("alm") or {}).get("key")
            return ("Yes", f"Organisation is bound to {alm}.") if alm else ("No", "Organisation is not bound to a DevOps platform.")
        if d.get("alm") is None:
            return None, "DevOps platform settings not readable with this token."
        configured = [k for k, v in d["alm"].items() if v]
        onboarding = (d.get("sysinfo") or {}).get("Onboarding") or {}
        bound = len(d.get("bindings") or []) or sum(v for k, v in onboarding.items() if k.startswith("Bound Projects"))
        if not configured:
            return "No", "No DevOps platform integration is configured; analysis is token-only."
        if self.projects_unknown:
            return None, f"Configured: {names(configured)}. Project list not readable, so binding coverage is unknown."
        if not self.projects:
            return None, f"Configured: {names(configured)}. No projects yet, so binding coverage cannot be judged."
        if d.get("bindings") is None and not onboarding:
            return None, f"Configured: {names(configured)}. Project bindings not readable, so binding coverage is unknown."
        r =share(bound, len(self.projects))
        return ("Yes" if r >= 0.5 else "Partial"), f"Configured: {names(configured)}. {bound}/{len(self.projects)} projects bound ({pct(r)})."

    def q1_6(self):
        if not self.sample:
            return None, NO_ANALYSIS
        known = [s for s in self.sample if s.get("prs") is not None]
        if not known:
            edition = ((self.d.get("sysinfo") or {}).get("System") or {}).get("Edition") or ""
            if not self.d["cloud"] and edition.lower() == "community":
                return "No", "Pull request analysis is not available on this instance (edition without PR analysis)."
            return None, "Pull request lists not readable with this token."
        n = sum(1 for s in known if s["prs"])
        r = share(n, len(known))
        return grade(r, 0.5, 0.01), f"{n}/{len(known)} sampled projects have analysed pull requests. Decoration inside the PR depends on the DevOps binding (see 1.5)."

    def q1_7(self):
        known = [s for s in self.sample if "qgWait" in s]
        if not known:
            return None, "Scanner context not readable, so it is unknown whether a failed gate breaks the build."
        n = sum(1 for s in known if s["qgWait"])
        r = share(n, len(known))
        ev = f"{n}/{len(known)} sampled projects scan with sonar.qualitygate.wait=true (pipeline fails on a red gate)."
        if r >= 0.5:
            return "Yes", ev
        if n:
            return "Partial", ev
        if self.alm_bound() and any(s.get("prs") for s in self.sample):
            return "Partial", ev + " Pull requests are analysed on a bound DevOps platform, so the result can be a required status check; whether it is required is not visible from Sonar."
        return "No", ev + " No sign that a red gate stops a pipeline or a merge (branch protection is not visible from Sonar)."

    def q1_9(self):
        gg, gu = self.holders("gateadmin")
        pg, pu = self.holders("profileadmin")
        if not (gg or gu or pg or pu):
            return None, "Global permissions not readable with this token."
        ev = f"Quality Gate admin: {who(gg, gu)}. Quality Profile admin: {who(pg, pu)}."
        if {x.lower() for x in gg + pg} & EVERYONE:
            return "No", ev + " Every user can change gates or profiles."
        if len(set(gg + pg)) <= 3 and len(set(gu + pu)) <= 5:
            return "Yes", ev + " Confirm the teams know who this is."
        return "Partial", ev + " Ownership is spread over many holders."

    def q1_8(self):
        counts = self.webhook_counts()
        if counts is None:
            return None, "Webhooks not readable with this token."
        glob, proj, known = counts
        notes = self.d.get("notifications")
        note = f" The token's own account has {len(notes)} notification subscription(s); other users' subscriptions are not visible." if notes else ""
        if glob or proj:
            return "Yes", f"{glob} global webhook(s); {proj} of {known} sampled projects have their own.{note}"
        if self.alm_bound() and not self.d["cloud"] and self.d.get("bindings") == []:
            return "No", "No webhooks, and although a DevOps platform is configured no project is bound to it, so results reach neither pull requests nor a team channel." + note
        if self.alm_bound():
            if self.no_analysis or not self.sample:
                return None, "No webhooks, and no project has been analysed yet, so there are no results to reach pull requests or a team channel." + note
            return "Partial", "No webhooks. Results can reach pull requests through the DevOps binding, but nothing notifies a team channel." + note
        return "No", "No webhooks and no DevOps binding: failed gates only reach people who subscribed to email notifications." + note

    def q1_10(self):
        users = self.d.get("users") or []
        if users and any("sonarLintLastConnectionDate" in u for u in users):
            active = [u for u in users if days_ago(u.get("sonarQubeLastConnectionDate") or u.get("lastConnectionDate"), self.now, 9999) <= 90] or users
            ide = [u for u in users if days_ago(u.get("sonarLintLastConnectionDate"), self.now, 9999) <= 90]
            if len(active) < MIN_ACCOUNTS:
                return None, f"Only {len(active)} active user(s): too few to judge IDE adoption."
            r = share(len(ide), len(active))
            return grade(r, 0.3, 0.001), f"{len(ide)} of {len(active)} active users connected an IDE (Connected Mode) in the last 90 days ({pct(r)})."
        tokens = self.d.get("ide_tokens")
        if tokens and tokens.get("checked"):
            if tokens["checked"] < MIN_ACCOUNTS:
                return None, f"Only {tokens['checked']} active user(s) to check for IDE tokens: too few to judge IDE adoption."
            r = share(tokens["ide"], tokens["checked"])
            return grade(r, 0.3, 0.001), (f"{tokens['ide']} of {tokens['checked']} active users hold a user token created by SonarQube for IDE "
                                          f"({pct(r)}). Token names are a proxy for Connected Mode, not a measure of IDE use.")
        return None, "Neither IDE connection dates nor user token names are exposed to this token, so there is no honest signal."

    def q1_11(self):
        vw, webhooks = self.d.get("views"), self.webhook_counts()
        fresh = [v for v in vw or [] if days_ago(v.get("analysisDate"), self.now, 9999) <= 45]
        hooks = webhooks and (webhooks[0] or webhooks[1])
        signals = ([f"{len(fresh)} portfolio(s)/application(s) refreshed in the last 45 days"] if fresh else []) + (
            ["webhooks send results to other systems"] if hooks else [])
        if signals:
            return ("Yes" if len(signals) > 1 else "Partial"), "; ".join(signals).capitalize() + ". Which non-developer teams read them needs confirming."
        if vw is not None and webhooks is not None and (vw or self.edition() not in ("community", "developer")):
            return "No", "No portfolio or application refreshed recently and no webhooks: reporting is only used inside the Sonar UI."
        return None, "No portfolio or webhook signal available on this edition or token."

    def q1_12(self):
        # The external_* rule repositories are built-in importers present on every instance, so their existence
        # proves nothing. Only issues actually imported from them (or a plugin) count.
        imported = self.d.get("external_issues") or {}
        found = []
        if imported:
            found.append("imported external issues (" + names(f"{k} {v}" for k, v in sorted(imported.items(), key=lambda x: -x[1])) + ")")
        if self.ext_plugins:
            found.append(f"third-party plugins ({names(p['name'] for p in self.ext_plugins)})")
        if found:
            return "Yes", "Other analysis tools feed Sonar: " + "; ".join(found) + "."
        return None, ("No imported external issues or third-party plugins seen. The external_* rule repositories exist on every instance, so they are not evidence. "
                      "Tools that run outside Sonar are not visible.")

    def q1_13(self):
        loc = self.d.get("lang_loc") or {}
        if not loc:
            return None, NO_ANALYSIS + " No language distribution available." if self.no_analysis else "No language distribution available."
        total = sum(loc.values())
        top = sorted(loc.items(), key=lambda x: -x[1])[:5]
        return "Yes", "By lines of code: " + ", ".join(f"{l} {pct(n / total)}" for l, n in top) + "."

    # ---- 2. Administration ----------------------------------------------------------
    def q2_1(self):
        d = self.d
        if d["cloud"]:
            return "N/A", "SonarQube Cloud always requires authentication for private projects."
        v = (d.get("settings") or {}).get("sonar.forceAuthentication")
        if v is None:
            v = ((d.get("sysinfo") or {}).get("System") or {}).get("Force authentication")
        if v is None:
            return None, "Setting not readable with this token."
        on = str(v).lower() == "true"
        return ("Yes" if on else "No"), f"sonar.forceAuthentication = {str(v).lower()}."

    def q2_2(self):
        pg, pu = self.d.get("perm_groups") or [], self.d.get("perm_users") or []
        g = [x for x in pg if x.get("permissions")]
        u = [x for x in pu if x.get("permissions")]
        if not g and not u:
            return None, "Global permissions not readable with this token."
        ev = f"{len(g)} groups and {len(u)} individual users hold global permissions" + (f" (users: {names(x.get('login', '?') for x in u)})." if u else ".")
        ans = "Yes" if len(u) <= 1 else "Partial" if len(u) <= max(3, len(g)) else "No"
        return ans, ev + " The rationale for each assignment needs confirming with the team."

    def q2_3(self):
        if not (self.d.get("perm_groups") or self.d.get("perm_users")):
            return None, "Global permissions not readable with this token."
        size = {g["name"]: g.get("membersCount", 0) for g in self.d.get("groups") or []}
        parts, problems = [], []
        for perm, label in (("admin", "Administer System"), ("gateadmin", "Quality Gate admin"), ("profileadmin", "Quality Profile admin"), ("scan", "Execute Analysis")):
            g, u = self.holders(perm)
            parts.append(f"{label}: {who(g, u, 4)}")
            if "anyone" in {x.lower() for x in g}:
                problems.append(f"{label} is granted to Anyone (unauthenticated)")
            if perm != "scan" and {x.lower() for x in g} & EVERYONE:
                problems.append(f"{label} is granted to every user")
            if perm == "admin":
                n = sum(size.get(x, 0) for x in g) + len(u)
                if n > 10:
                    problems.append(f"{n} people can administer the system")
            if perm == "scan" and {x.lower() for x in g} & EVERYONE:
                problems.append("Execute Analysis is granted to every user rather than CI service accounts")
        ev = "; ".join(parts) + "."
        unsized = bool(self.holders("admin")[0]) and not self.d.get("groups")
        if unsized:
            ev += " Group member counts were unreadable, so the number of administrators is unknown."
        if not problems:
            return ("Partial" if unsized else "Yes"), ev
        severe = [p for p in problems if "Execute Analysis is granted to every user" not in p]
        return ("No" if severe else "Partial"), ev + " Issues: " + "; ".join(problems) + "."

    def q2_4(self):
        t = (self.d.get("templates") or {}).get("permissionTemplates")
        if t is None:
            return None, "Permission templates not readable with this token."
        patterned = [x["name"] for x in t if x.get("projectKeyPattern")]
        ev = f"{len(t)} template(s): {names(x['name'] for x in t)}." + (f" Key patterns on: {names(patterned)}." if patterned else " None uses a project key pattern.")
        if len(t) > 1 or patterned:
            return "Yes", ev
        return "Partial", ev + " Only the default template exists; check it has been tailored."

    def q2_5(self):
        d, s = self.d, self.d.get("settings") or {}
        if d["cloud"]:
            if self._org_unreadable():
                return None, "Organisation details not readable with this token."
            org = ((d.get("organization") or {}).get("organizations") or [{}])[0]
            alm = org.get("alm") or((d.get("nav_org") or {}).get("organization") or {}).get("alm") or {}
            if alm.get("membersSync"):
                return "Yes", f"Members are synchronised from {alm.get('key')}."
            return ("Partial", f"Bound to {alm.get('key')} but member sync is off.") if alm.get("key") else ("No", "Organisation is not bound to a DevOps platform.")
        prov = ((d.get("sysinfo") or {}).get("System") or {}).get("External Users and Groups Provisioning")
        auto = [c for c in (d.get("github_cfg") or []) + (d.get("gitlab_cfg") or []) if c.get("provisioningType") == "AUTO_PROVISIONING"]
        managed = [g for g in d.get("groups") or [] if g.get("managed")]
        scim = str(s.get("sonar.scim.enabled", "")).lower() == "true"
        if prov or auto or managed or scim:
            return "Yes", f"Users and groups are provisioned automatically ({prov or ('SCIM' if scim else 'DevOps platform')}); {len(managed)} managed groups."
        if not (d.get("users") or d.get("groups") or d.get("settings")):
            return None, "Users, groups and settings not readable with this token."
        providers = Counter(u.get("externalProvider") for u in d.get("users") or [] if u.get("externalProvider") not in (None, "sonarqube"))
        if providers:
            return "Partial", f"Users sign in through {names(providers)} (just-in-time), but groups and permissions are not synchronised."
        return "No", "No external provisioning: users and groups are managed by hand in SonarQube."

    def q2_6(self):
        if self.projects_unknown:
            return None, "Project list not readable."
        keys = [p["key"] for p in self.projects]
        if len(keys) < 5:
            return "N/A", f"Only {len(keys)} projects: too few to judge a convention." if keys else "No projects yet: nothing to judge."
        shapes = Counter(("".join(sorted(set(re.sub(r"[A-Za-z0-9]", "", k)))), k != k.lower()) for k in keys)
        (seps, upper), n = shapes.most_common(1)[0]
        r = share(n, len(keys))
        odd = [k for k in keys if ("".join(sorted(set(re.sub(r"[A-Za-z0-9]", "", k)))), k != k.lower()) != (seps, upper)]
        ev = f"{pct(r)} of keys share one shape (separators '{seps or 'none'}', {'mixed' if upper else 'lower'} case)."
        return grade(r, 0.8, 0.5), ev + (f" Outliers: {names(odd, 5)}." if odd else "")

    def q2_7(self):
        if self.d["cloud"]:
            return "N/A", "Plugins do not exist on SonarQube Cloud."
        if self.d.get("plugins") is None:
            return None, "Plugin list not readable with this token."
        if not self.ext_plugins:
            return "N/A", "No third-party plugins installed."
        return "Yes", "Installed: " + names((f"{p['name']} {p.get('version', '')}".strip() for p in self.ext_plugins), 12) + "."

    def _plugin_key(self, p):
        return p.get("key") or p["name"]

    def q2_8(self):
        if self.d["cloud"] or (self.d.get("plugins") is not None and not self.ext_plugins):
            return "N/A", "No third-party plugins."
        if not self.ext_plugins:
            return None, "Plugin list not readable with this token."
        behind = set(self.d.get("plugin_updates") or [])
        listed = [f"{p['name']} {p.get('version', '')}".strip() + (" (update available)" if self._plugin_key(p) in behind else "") for p in self.ext_plugins]
        return None, "Installed: " + names(listed, 12) + ". The API does not record who installed a plugin or why."

    def q2_9(self):
        if self.d["cloud"] or (self.d.get("plugins") is not None and not self.ext_plugins):
            return "N/A", "No third-party plugins."
        rules = self.d.get("plugin_rules")
        if not self.ext_plugins or rules is None:
            return None, "Could not tell which plugin rules are active in a quality profile."
        idle = [k for k, v in rules.items() if v == 0]
        unmatched = [k for k, v in rules.items() if v is None]
        used = [k for k, v in rules.items() if v]
        ev = f"{len(used)} plugin(s) have rules active in a profile in use" + (f"; no active rules for {names(idle)}" if idle else "") + (f"; rule repository not found for {names(unmatched)}" if unmatched else "") + "."
        if idle:
            return ("No" if not used else "Partial"), ev + " Plugins with no active rules are candidates for removal."
        if unmatched:
            return (None, ev) if not used else ("Partial", ev)
        return "Yes", ev + " Whether each is still needed is a question for the team."

    # ---- 3. Quality Gates -----------------------------------------------------------
    def q3_1(self):
        g = self.default_gate
        if not g:
            return None, "Quality gates not readable."
        if g.get("isBuiltIn"):
            return "Yes", f"Default gate is the built-in '{g['name']}'."
        cayc = g.get("caycStatus")
        if cayc is None:
            return None, f"Default gate is custom: '{g['name']}', but its Clean as You Code status is not readable."
        ev =f"Default gate is custom: '{g['name']}' (Clean as You Code status: {cayc})."
        return ("No" if cayc == "non-compliant" else "Yes"), ev

    def q3_2(self):
        cg = self.custom_gates
        if not self.gates:
            return None, "Quality gates not readable."
        if not cg:
            return "N/A", "No custom gates."
        unknown = [g["name"] for g in cg if g.get("caycStatus") is None]
        if unknown:
            return None, f"Clean as You Code status not readable for: {names(unknown)}."
        bad =[g["name"] for g in cg if g.get("caycStatus") == "non-compliant"]
        ev = f"{len(cg) - len(bad)}/{len(cg)} custom gates keep the Sonar way conditions." + (f" Not extending it: {names(bad)}." if bad else "")
        return ("Yes" if not bad else "Partial" if len(bad) < len(cg) else "No"), ev

    def _used(self):
        return [g for g in self.gates if g.get("projects")]

    def q3_3(self):
        if not self.gates:
            return None, "Quality gates not readable."
        if self.no_analysis:
            new = sum(1 for c in (self.default_gate or {}).get("conditions", []) if c["metric"].startswith("new_"))
            return None, f"No project is analysed yet, so no gate is in use. The default gate has {new} New Code condition(s)."
        used = self._used() or ([self.default_gate] if self.default_gate else [])
        if not used:
            return None, "Quality gates not readable."
        none, heavy = [], []
        for g in used:
            new = [c for c in g.get("conditions", []) if c["metric"].startswith("new_")]
            overall = [c for c in g.get("conditions", []) if not c["metric"].startswith("new_")]
            if not new:
                none.append(g["name"])
            elif len(overall) > len(new):
                heavy.append(g["name"])
        if none:
            return "No", f"Gates in use without any New Code condition: {names(none)}."
        for g in self.unknown_gates:  # may or may not be in use
            conditions = g.get("conditions", [])
            new = sum(1 for c in conditions if c["metric"].startswith("new_"))
            if not new or len(conditions) - new > new:
                return self._unknown_usage()
        if heavy:
            return "Partial", f"Gates dominated by overall-code conditions: {names(heavy)}."
        return "Yes", f"All {len(used)} gate(s) in use focus on New Code."

    def q3_4(self):
        if not self.gates:
            return None, "Quality gates not readable."
        if not self.custom_gates:
            return "N/A", "No custom gates."
        issues = []
        for g in self.custom_gates:
            by = {c["metric"]: c for c in g.get("conditions", [])}
            for c in by.values():
                m, e = c["metric"], float(c.get("error", 0) or 0)
                if m.endswith("coverage") and c.get("op") == "LT" and e <= 0:
                    issues.append(f"'{g['name']}': {m} < 0% never fails")
                if "hotspots_reviewed" in m and e <= 0:
                    issues.append(f"'{g['name']}': {m} < 0% never fails")
                if "duplicated_lines_density" in m and e >= 100:
                    issues.append(f"'{g['name']}': {m} > 100% never fails")
            for pre in ("new_", ""):
                sec, rel = by.get(pre + "security_rating"), by.get(pre + "reliability_rating")
                if sec and rel and float(sec["error"]) > float(rel["error"]):
                    issues.append(f"'{g['name']}': security rating is looser than reliability")
        if issues:
            return ("No" if len({i.split(':')[0] for i in issues}) >= len(self.custom_gates) / 2 else "Partial"), "Placeholder or inconsistent conditions: " + names(issues, 8) + "."
        return "Yes", f"No placeholder conditions found in {len(self.custom_gates)} custom gate(s)."

    def _unknown_usage(self):
        return None, f"Project list not readable for gate(s): {names(g['name'] for g in self.unknown_gates)}."

    def q3_5(self):
        if self.unknown_gates:
            return self._unknown_usage()
        if self.no_analysis:
            return None, NO_ANALYSIS
        m =self.d.get("measures") or {}
        rows, tot, fail = [], 0, 0
        for g in self.gates:
            st = [m.get(k, {}).get("alert_status") for k in g.get("projects", [])]
            st = [s for s in st if s]
            if st:
                f = sum(1 for s in st if s == "ERROR")
                tot, fail = tot + len(st), fail + f
                rows.append(f"'{g['name']}' {f}/{len(st)} failing")
        if not tot:  # no alert_status measure (SonarQube Cloud): fall back to the sampled projects
            st = [(s.get("gateStatus") or {}).get("status") for s in self.sample]
            st = [x for x in st if x and x != "NONE"]
            if not st:
                return None, "No gate status available." if not self.no_analysis else NO_ANALYSIS
            tot, fail = len(st), sum(1 for x in st if x == "ERROR")
            rows.append(f"{fail}/{tot} sampled projects failing")
        causes = Counter(c["metricKey"] for s in self.sample for c in ((s.get("gateStatus") or {}).get("conditions") or []) if c.get("status") == "ERROR")
        r = share(fail, tot)
        ev = f"{pct(r)} of projects fail their gate ({'; '.join(rows)})." + (f" Most common failing conditions: {names(k for k, _ in causes.most_common(4))}." if causes else "")
        return ("Yes" if r > 0.5 else "Partial" if r > 0.25 else "No"), ev

    def q3_6(self):
        if not self.gates:
            return None, "Quality gates not readable."
        n = len(self.custom_gates)
        if not n and self.no_analysis:
            return "N/A", "No custom gates, and no project is analysed yet: nothing to clean up."
        return ("Yes" if n > 5 else "Partial" if n > 3 else "No"), f"{n} custom gate(s): {names(g['name'] for g in self.custom_gates)}." if n else "No custom gates."

    def q3_7(self):
        if not self.gates:
            return None, "Quality gates not readable."
        if not self.custom_gates:
            if self.no_analysis:
                return "N/A", "No custom gates, and no project is analysed yet: nothing to judge."
            return "No", "No custom gates, so none can be unused."
        if self.unknown_gates:
            return self._unknown_usage()
        unused =[g["name"] for g in self.custom_gates if not g.get("isDefault") and not g.get("projects")]
        return ("Yes", f"Custom gates with no project: {names(unused)}.") if unused else ("No", "Every custom gate is used by at least one project.")

    def q3_8(self):
        g, u = self.holders("gateadmin")
        if not (g or u):
            return None, "Global permissions not readable with this token."
        deleg = [x["name"] for x in self.custom_gates if x.get("delegUsers") or x.get("delegGroups")]
        ev = f"Gates can be edited by {who(g, u)}." + (f" Per-gate delegation on: {names(deleg)}." if deleg else "")
        if {x.lower() for x in g} & EVERYONE:
            return "No", ev + " That includes every user."
        return ("Yes" if len(g) <= 2 and len(u) <= 3 else "Partial"), ev + " Whether changes are reviewed needs confirming with the team."

    def q3_9(self):
        if not self.gates or self.unknown_gates or self.projects_unknown:
            return None, "Gate assignment is not readable."
        if not self.projects:
            return None, "No projects yet, so no gate is assigned to anything."
        sizes = {g["name"]: len(g.get("projects") or []) for g in self.gates}
        used = {n: c for n, c in sizes.items() if c}
        if len(used) < 2:
            return "No", f"Every project uses one gate ({names(used) or 'none'}), so there are no levels of conditions."
        small = min(used.values())
        ev = f"{len(used)} gates are in use: " + ", ".join(f"{n} {c}" for n, c in sorted(used.items(), key=lambda x: -x[1])) + " projects."
        if small >= max(2, 0.05 * len(self.projects)):
            return "Yes", ev + " The split looks deliberate; confirm the levels are documented."
        return "Partial", ev + " At least one gate covers only a handful of projects, which looks more like an exception than a level."

    # ---- 4. Quality Profiles --------------------------------------------------------
    def _lang_profiles(self):
        main = self.d.get("main_langs") or []
        ps = [p for p in self.d.get("profiles") or [] if not main or p["language"] in main]
        return main, ps

    def _copied(self, ps):
        """In-use custom profiles whose top-most parent is not built-in."""
        by_key = {p["key"]: p for p in self.d.get("profiles") or []}

        def root(p):
            while p.get("parentKey") in by_key:
                p = by_key[p["parentKey"]]
            return p

        return [p for p in ps if not p.get("isBuiltIn") and (p.get("isDefault") or p.get("projectCount"))
                and not root(p).get("isBuiltIn")]

    def q4_1(self):
        main, ps = self._lang_profiles()
        if not ps:
            return None, "Quality profiles not readable."
        deltas = self.d.get("profile_deltas") or {}
        copied = self._copied(ps)
        if not copied and self.no_analysis:
            return None, "No copied profiles, and no project is analysed yet, so profile governance cannot be judged."
        if not copied:
            return "Yes", f"Profiles in use for {names(main) or 'all languages'} are built-in or inherit from Sonar way."
        unknown = [p["name"] for p in copied if not (deltas.get(p["key"]) or {}).get("sonarWay")]
        if unknown:
            return None, f"Copied (non-inherited) profiles in use, but they could not be compared with Sonar way: {names(unknown)}."
        notes, worst = [], "Partial"
        for p in copied:
            dl = deltas[p["key"]]
            age = days_ago(p.get("userUpdatedAt") or p.get("rulesUpdatedAt"), self.now)
            miss = share(dl["missing"], dl["sonarWay"])
            notes.append(f"'{p['name']}' ({p['language']}) misses {dl['missing']} of {dl['sonarWay']} Sonar way rules, adds {dl['extra']}, last edited {age if age is not None else '?'} days ago")
            if miss > 0.1 or (age or 0) > 365:
                worst = "No"
        return worst, "Copied (non-inherited) profiles in use: " + "; ".join(notes) + "."

    def q4_2(self):
        main, ps = self._lang_profiles()
        if not ps:
            return None, "Quality profiles not readable."
        custom = [p for p in ps if not p.get("isBuiltIn")]
        unused = [f"{p['name']} ({p['language']})" for p in custom if not p.get("isDefault") and not p.get("projectCount")]
        per_lang = Counter(p["language"] for p in custom)
        ev = f"{len(custom)} custom profile(s) across {names(main) or 'all languages'}."
        if unused:
            return "No", ev + f" Unused: {names(unused)}."
        if self.no_analysis:
            return None, ev + " No project is analysed yet, so profile use cannot be judged."
        if not custom:
            return "Yes", ev + " Every project uses the built-in profiles."
        many = [l for l, n in per_lang.items() if n > 3]
        return ("Partial", ev + f" More than three for: {names(many)}.") if many else ("Yes", ev + " All are in use.")

    def q4_3(self):
        main, ps = self._lang_profiles()
        if not ps:
            return None, "Quality profiles not readable."
        custom = [p for p in ps if not p.get("isBuiltIn")]
        multi = [l for l, n in Counter(p["language"] for p in custom).items() if n > 1]
        if not multi:
            return "N/A", "No language has more than one custom profile."
        rel = [p for p in custom if p["language"] in multi]
        inh = [p for p in rel if p.get("parentKey")]
        r = share(len(inh), len(rel))
        return grade(r, 0.99, 0.01), f"{len(inh)}/{len(rel)} custom profiles for {names(multi)} inherit from a parent."

    # ---- 5. Projects ----------------------------------------------------------------
    def q5_1(self):
        if self.projects_unknown:
            return None, "Project list not readable."
        if not self.projects:
            return None, NO_ANALYSIS
        stale = [p for p in self.projects if days_ago(p.get("lastAnalysisDate"), self.now, 99999) > 28]
        never = [p for p in stale if not p.get("lastAnalysisDate")]
        r = share(len(stale), len(self.projects))
        oldest = sorted((p for p in stale if p.get("lastAnalysisDate")), key=lambda p: p["lastAnalysisDate"])
        ev = f"{len(stale)}/{len(self.projects)} projects ({pct(r)}) not analysed in the last 4 weeks, {len(never)} never analysed." + (f" Oldest: {names((p['key'] for p in oldest), 5)}." if oldest else "")
        return ("No" if not stale else "Partial" if r <= 0.2 else "Yes"), ev

    def q5_2(self):
        ages = [a for a in (days_ago(p.get("lastAnalysisDate"), self.now) for p in self.projects) if a is not None]
        if not ages:
            if self.projects_unknown:
                return None, "Project list not readable."
            return "No", "No project has ever been analysed." if self.projects else "No project has ever been analysed: the organisation has 0 projects."
        week = sum(1 for a in ages if a <= 7)
        return ("Yes" if min(ages) <= 3 else "Partial" if min(ages) <= 14 else "No"), f"Most recent analysis {min(ages)} day(s) ago; {week} projects analysed in the last 7 days."

    def q5_3(self):
        m = self.d.get("measures") or {}
        if not any(v.get("ncloc") for v in m.values()):
            return None, NO_ANALYSIS if self.no_analysis else "No size data."
        sizes = sorted(((int(float(v.get("ncloc") or 0)), k) for k, v in m.items()), reverse=True)
        huge = [(n, k) for n, k in sizes if n >= 500_000]
        dur = {}
        for t in self.d.get("ce") or []:
            if t.get("executionTimeMs") and t.get("componentKey"):
                dur[t["componentKey"]] = max(dur.get(t["componentKey"], 0), t["executionTimeMs"])
        for s in self.sample:
            if s.get("durations"):
                dur[s["key"]] = max(dur.get(s["key"], 0), max(s["durations"]))
        slow = sorted(((v / 60000, k) for k, v in dur.items()), reverse=True)[:3]
        ev = (f"{len(huge)} project(s) over 500k LOC ({names((f'{k} {n:,}' for n, k in huge), 4)})." if huge else f"No project over 500k LOC (largest: {sizes[0][1]} {sizes[0][0]:,}).")
        if slow:
            ev += " Slowest server-side processing: " + ", ".join(f"{k} {mn:.1f} min" for mn, k in slow) + "."
        ev += " Scanner-side duration is only visible in CI logs."
        if huge and not dur:
            return None, ev + " No analysis durations were readable, so performance cannot be judged."
        worst = slow[0][0] if slow else 0
        return ("No" if worst > 30 else "Partial" if worst > 15 else "Yes"), ev

    def q5_4(self):
        if not self.sample:
            return None, NO_ANALYSIS
        m, ok, notes = self.d.get("measures") or {}, 0, Counter()
        known = [(s, ncd) for s, ncd in ((s, s.get("ncd") or self.d.get("ncd") or {}) for s in self.sample)
                 if ncd.get("type") not in (None, "?")
                 # versions unknown, or one analysis: "the version never changes" cannot be told yet
                 and not (ncd["type"] == "PREVIOUS_VERSION" and len(s["analyses"] or []) < 2)]
        if not known:
            return None, "New Code definition not readable, or every sampled project has too few analyses to judge it."
        for s, ncd in known:
            t, val = ncd["type"], ncd.get("value")
            versions = {a.get("version") for a in s["analyses"] or []} - {None, "not provided"}
            new_lines = int(float(m.get(s["key"], {}).get("new_lines") or 0))
            bad = None
            if t == "PREVIOUS_VERSION" and len(versions) < 2:
                bad = "Previous version, but the version never changes"
            elif t == "NUMBER_OF_DAYS" and int(val or 0) > 90:
                bad = f"{val}-day window"
            elif t == "SPECIFIC_ANALYSIS":
                bad = "pinned to a specific analysis"
            elif new_lines > 10000 and new_lines > 0.3 * int(float(m.get(s["key"], {}).get("ncloc") or 1)):
                bad = "New Code covers a large share of the project"
            notes[bad or f"{t} (fine)"] += 1
            ok += not bad
        r = share(ok, len(known))
        return grade(r, 0.8, 0.5), f"{ok}/{len(known)} sampled projects have a sensible New Code definition. Breakdown: " + "; ".join(f"{k}: {v}" for k, v in notes.most_common()) + "."

    def q5_5(self):
        if not self.sample:
            return None, NO_ANALYSIS
        sample = self._with("branches")
        if not sample:
            return None, "Branch lists not readable."
        n = sum(1 for s in sample if len(s["branches"]) > 1)
        r = share(n, len(sample))
        return grade(r, 0.5, 0.01), f"{n}/{len(sample)} sampled projects analyse branches other than main."

    def q5_6(self):
        if not self.sample:
            return None, NO_ANALYSIS
        sample = self._with("analyses")
        if not sample:
            return None, "Analysis history not readable."
        gaps, versioned = [], 0
        for s in sample:
            ds = sorted(datetime.strptime(a["date"], "%Y-%m-%dT%H:%M:%S%z") for a in s["analyses"])
            if len(ds) > 1:
                gaps.append(median((b - a).total_seconds() / 86400 for a, b in zip(ds, ds[1:])))
            versioned += len({a.get("version") for a in s["analyses"]} - {None, "not provided"}) >= 2
        med = median(gaps) if gaps else None
        regular = med is not None and med <= 7
        vr = share(versioned, len(sample))
        ev = (f"Median gap between main-branch analyses: {med:.1f} days. " if med is not None else "Too few analyses to measure cadence. ") + f"{versioned}/{len(sample)} sampled projects change their version between analyses."
        return ("Yes" if regular and vr >= 0.5 else "Partial" if regular or vr >= 0.5 else "No"), ev

    def q5_7(self):
        s = [x for x in self.sample if x.get("permUsers") is not None and x.get("permGroups") is not None]
        if self.no_analysis:
            return None, NO_ANALYSIS
        if not s or not any(x["permUsers"] or x["permGroups"] for x in s):
            return None, "Project permissions not readable with this token."
        good = sum(1 for x in s if x["permUsers"] <= 1 and x["permGroups"] >= 1)
        r = share(good, len(s))
        return grade(r, 0.8, 0.5), f"{good}/{len(s)} sampled projects are permissioned through groups (at most one individual user grant). Whether the groups map to team ownership needs confirming."

    def q5_8(self):
        if not self.gates or self.projects_unknown:
            return None, "Quality gates or project list not readable."
        if not self.projects:
            return None, "No projects yet, so there is nothing to override."
        if self.unknown_gates:
            return self._unknown_usage()
        r = share(len(self.overridden), len(self.projects))
        by = [f"'{g['name']}' {len(g['projects'])}" for g in self.gates if not g.get("isDefault") and g.get("projects")]
        if not self.overridden:
            return "No", "Every project uses the default gate."
        return ("Partial" if r <= 0.1 else "Yes"), f"{len(self.overridden)} project(s) ({pct(r)}) use a non-default gate: {names(by)}."

    # ---- 6. Reporting ---------------------------------------------------------------
    def q6_1(self):
        if self.d["cloud"]:
            return None, "Portfolios on SonarQube Cloud are an Enterprise feature on the new API: not collected yet."
        v = self.d.get("views")
        edition = (((self.d.get("sysinfo") or {}).get("System") or {}).get("Edition") or "").lower()
        if edition in ("community", "developer") and not v:
            return "N/A", f"Portfolios are not available in {edition.title()} edition."
        if v is None:
            return None, "Portfolio list not readable."
        if not v:
            return "No", "No portfolios or applications exist."
        kinds = Counter(x.get("qualifier") for x in v)
        return "Partial", f"{kinds.get('VW', 0)} portfolios and {kinds.get('APP', 0)} applications exist. Who maintains them and the reporting need must be confirmed, then set to Yes."

    def q6_2(self):
        if self.d["cloud"]:
            return "N/A", "SonarQube Server only."
        edition = (((self.d.get("sysinfo") or {}).get("System") or {}).get("Edition") or "").lower()
        if edition in ("community", "developer") and not self.d.get("views"):
            return "N/A", f"Portfolios are not available in {edition.title()} edition."
        if self.d.get("views") is None:
            return None, "Portfolio list not readable."
        vw =[x for x in self.d.get("views") or [] if x.get("qualifier") == "VW"]
        if not vw:
            return "N/A", "No portfolios."
        modes = Counter(x.get("selectionMode") or "?" for x in vw)
        auto = sum(n for k, n in modes.items() if k in ("REGEXP", "TAGS", "REST"))
        return grade(share(auto, len(vw)), 0.6, 0.01), "Selection modes: " + ", ".join(f"{k} {n}" for k, n in modes.most_common()) + "."

    def q6_3(self):
        counts = self.webhook_counts()
        if counts and (counts[0] or counts[1]):
            return "Yes", f"{counts[0]} global webhook(s) and {counts[1]} project webhook(s) send results to other systems."
        return None, "No webhooks seen. Reporting through the Web API leaves no trace on the Sonar side."

    def q6_4(self):
        vw = [v for v in self.d.get("views") or [] if v.get("qualifier") in ("VW", "APP")]
        if not vw:
            return None, "No portfolios or applications to judge."
        dated = [v for v in vw if v.get("analysisDate")]
        if not dated:
            return None, f"{len(vw)} portfolio(s)/application(s), but their refresh dates are not exposed."
        fresh = [v for v in dated if days_ago(v["analysisDate"], self.now, 9999) <= 45]
        r = share(len(fresh), len(dated))
        return grade(r, 0.6, 0.01), f"{len(fresh)} of {len(dated)} portfolios/applications were refreshed in the last 45 days."

    # ---- 7/8: AI and SCA ------------------------------------------------------------
    def q7_1(self):
        signals = self.ai_signals()
        if signals:
            return "Yes", "Signs of AI-assisted development: " + "; ".join(signals) + "."
        return None, "Nothing in the configuration shows whether AI assistants are used."

    def q7_5(self):
        if self.edition() == "community":
            return "N/A", "Sonar AI features are not part of the Community Build."
        signals = self.ai_signals()
        if signals:
            return "Yes", "Sonar AI features are in use: " + "; ".join(signals) + "."
        if self.d.get("settings") is None and not self.gates:
            return None, "Settings and gates not readable, so AI feature use is unknown."
        return "No", "No sign of Sonar AI features switched on (AI CodeFix, AI Code Assurance gates or labels)."

    def q8_1(self):
        f = self.d.get("features")
        if isinstance(f, list) and any("sca" in str(x).lower() for x in f):
            return "Yes", "The SCA feature is enabled on this instance. Dependency findings themselves are not read: no documented endpoint exposes them."
        return None, "SCA is " + ("not enabled" if isinstance(f, list) else "not detectable") + " on this instance."


def basics(d):
    """Facts for the 'Basics' panel of the review document."""
    sysi = (d.get("sysinfo") or {}).get("System") or {}
    m = d.get("measures") or {}
    loc = sum(int(float(v.get("ncloc") or 0)) for v in m.values())
    lic = d.get("license") or {}
    alm = [k for k, v in (d.get("alm") or {}).items() if v]
    if d["cloud"]:
        org = ((d.get("organization") or {}).get("organizations") or [{}])[0]
        alm = [(org.get("alm") or {}).get("key")] if org.get("alm") else []
    s = d.get("settings") or {}
    excl = {k: v for k, v in s.items() if "clusion" in k and v}
    proj_excl = sum(1 for x in d.get("sample") or [] if x.get("settings"))
    out = [
        ("Instance", d["url"] + (f" (organisation {d['org']})" if d.get("org") else "")),
        ("Installed version", "SonarQube Cloud" if d["cloud"] else f"{(d.get('status') or {}).get('version', '?')} {sysi.get('Edition', '')}".strip()),
        ("Lines of code", f"{loc:,} (sum of main branches)" + (f"; licence: {lic['loc']:,} of {lic['maxLoc']:,}"
                                                             if all(isinstance(lic.get(k), (int, float)) for k in ("loc", "maxLoc")) else "")),
        ("Total projects", str(len(d.get("projects") or []))),
        ("DevOps platform(s)", ", ".join(a for a in alm if a) or "none configured"),
        ("User accounts", str(len(d.get("users") or [])) if d.get("users") else "not readable"),
        ("Third-party plugins", ", ".join(p["name"] for p in d.get("plugins") or [] if p.get("type") == "EXTERNAL") or "none"),
        ("Global exclusions", "; ".join(f"{k}={v}" for k, v in excl.items()) or "none"),
        ("Project-level exclusions", f"{proj_excl} of {len(d.get('sample') or [])} sampled projects override exclusion settings"),
        ("Collected", d.get("collectedAt", "")),
    ]
    return out


def platform_notes(d):
    """Things worth knowing that no review question covers: shown on the overview, never scored."""
    notes = []
    t = d.get("transport") or {}
    if t.get("scheme") == "http":
        tried = " An https connection was tried first and failed." if t.get("tried_https") else ""
        notes.append({"title": "SonarQube is reached over plain http",
                      "text": "Tokens, passwords and source code travel unencrypted between SonarQube, scanners and browsers." + tried
                              + " Put SonarQube behind TLS, for example with a reverse proxy that serves https.",
                      "link": "https://docs.sonarsource.com/sonarqube-server/server-installation/network-security/securing-behind-proxy"})
    return notes


def facts(d):
    """Headline numbers for the dashboard overview."""
    sysi = (d.get("sysinfo") or {}).get("System") or {}
    m = d.get("measures") or {}
    users = d.get("users")
    return {"product": "SonarQube Cloud" if d["cloud"] else "SonarQube Server",
            "edition": "" if d["cloud"] else sysi.get("Edition", ""),
            "version": "" if d["cloud"] else (d.get("status") or {}).get("version", ""),
            "loc": sum(int(float(v.get("ncloc") or 0)) for v in m.values()),
            "projects": len(d.get("projects") or []),
            "analysed": None if d.get("projects") is None else sum(1 for x in d["projects"] if x.get("lastAnalysisDate")),
            "users": len(users) if users else None}
