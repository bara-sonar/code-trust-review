"""Small collected-data dicts for the tests. Every call returns a fresh one (Review mutates gates)."""

COLLECTED_AT = "2025-06-30T12:00:00+0000"


def data(**over):
    d = {"cloud": False, "url": "https://sonar.example.test", "org": None, "collectedAt": COLLECTED_AT}
    d.update(over)
    return d


def gate(name, default=False, built_in=False, **over):
    g = {"name": name, "isDefault": default, "isBuiltIn": built_in,
         "conditions": [{"metric": "new_coverage", "op": "LT", "error": "80"}]}
    if not default:
        g["projects"] = []
    g.update(over)
    return g


def project(key, last="2025-06-29T12:00:00+0000"):
    return {"key": key, "lastAnalysisDate": last}


def sampled(key="p1", **over):
    s = {"key": key, "name": key, "branches": [], "prs": [], "analyses": [], "gateStatus": None,
         "settings": {}, "permUsers": 0, "permGroups": 1, "ncd": {"type": "PREVIOUS_VERSION"}, "durations": []}
    s.update(over)
    return s


def acme():
    """An invented, mid-sized Server instance: enough variety to exercise every dashboard section."""
    projects = [{"key": f"acme_svc{i:02d}", "name": f"Service {i:02d}",
                 "lastAnalysisDate": f"2025-06-{29 - i % 5:02d}T10:00:00+0000" if i % 6 else "2025-02-01T10:00:00+0000"} for i in range(24)]
    measures = {p["key"]: {"ncloc": str(8000 + 9000 * (i % 7)), "ncloc_language_distribution": f"java={8000 + 9000 * (i % 7)}",
                           "alert_status": "ERROR" if i % 4 == 0 else "OK", "new_lines": "300"} for i, p in enumerate(projects)}
    analyses = [{"date": f"2025-06-{day:02d}T00:00:00+0000", "version": str(day), "ci": "GitHub Actions"} for day in (20, 24, 28)]
    sample = [sampled(p["key"], analyses=analyses, prs=[{}], branches=[{}, {}], qgWait=i % 3 == 0, webhooks=[],
                      gateStatus={"status": measures[p["key"]]["alert_status"]}, durations=[120000])
              for i, p in enumerate(projects[:10])]
    users = [{"login": f"user{i}", "lastConnectionDate": "2025-06-20T00:00:00+0000" if i % 3 else "2024-01-01T00:00:00+0000"} for i in range(60)]
    return data(
        status={"version": "2025.1"}, sysinfo={"System": {"Edition": "Enterprise"}}, upgrades={"installedVersionActive": True, "upgrades": []},
        alm={"github": [{"key": "gh"}]}, bindings=[1] * 20, projects=projects, measures=measures, lang_loc={"java": 400000}, main_langs=["java"],
        plugins=[], settings={"sonar.forceAuthentication": "true"}, users=users, webhooks=[],
        templates={"permissionTemplates": [{"name": "Default"}, {"name": "Teams", "projectKeyPattern": "acme_.*"}]},
        gates=[gate("Sonar way", default=True, built_in=True, caycStatus="compliant"),
               gate("Strict", projects=[p["key"] for p in projects[:5]], caycStatus="compliant")],
        profiles=[{"key": "j", "name": "Sonar way", "language": "java", "isBuiltIn": True, "isDefault": True, "projectCount": 24}],
        views=[{"key": "pf", "qualifier": "VW", "selectionMode": "MANUAL", "analysisDate": "2025-06-25T00:00:00+0000"}],
        groups=[{"name": "admins", "membersCount": 3}],
        perm_groups=[{"name": "admins", "permissions": ["admin", "gateadmin", "profileadmin"]}], perm_users=[],
        sample=sample, features=[], collectedAt=COLLECTED_AT, api_usage=[])


def empty_org():
    """A brand-new SonarQube Cloud organisation (mirrors out/cloud-test): GitHub-bound, 1 user, default gate and profiles, 0 projects."""
    repos = [{"key": k, "name": k, "language": k} for k in ("java", "python", "external_actionlint", "external_android-lint", "external_bandit")]
    return data(
        cloud=True, url="https://sonarqube.us", org="empty", collectedAt=COLLECTED_AT,
        organization={"organizations": [{"key": "empty", "alm": {"key": "github", "personal": True, "membersSync": False}}]},
        users=[{"login": "owner@github", "lastConnectionDate": "2025-06-30T11:00:00.000Z", "sonarQubeLastConnectionDate": "2025-06-30T11:00:00+0000"}],
        features=[], settings={"sonar.forceAuthentication": "false"}, webhooks=[], notifications=[], rule_repos=repos, external_issues={},
        groups=[{"name": "Members", "membersCount": 1}, {"name": "Owners", "membersCount": 1}],
        perm_groups=[{"name": "Anyone", "permissions": []}, {"name": "Owners", "permissions": ["admin", "gateadmin", "profileadmin", "scan"]}],
        perm_users=[{"login": "owner@github", "permissions": []}],
        templates={"permissionTemplates": [{"name": "Default template"}]},
        projects=[], measures={}, lang_loc={}, main_langs=[], profile_deltas={}, views=None, sample=[],
        gates=[gate("Sonar way", default=True, built_in=True, caycStatus="compliant",
                    conditions=[{"metric": "new_security_rating", "op": "GT", "error": "1"}])],
        profiles=[{"key": "j", "name": "Sonar way", "language": "java", "isBuiltIn": True, "isDefault": True, "projectCount": 0},
                  {"key": "p", "name": "Sonar way", "language": "py", "isBuiltIn": True, "isDefault": True, "projectCount": 0}])
