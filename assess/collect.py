"""Pull everything the review needs from a SonarQube Server or Cloud instance into one dict."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

SETTING_KEYS = [
    "sonar.forceAuthentication", "sonar.exclusions", "sonar.global.exclusions", "sonar.test.exclusions",
    "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions", "sonar.issue.ignore.multicriteria",
    "sonar.scim.enabled", "provisioning.github.enabled", "provisioning.gitlab.enabled",
    "sonar.auth.github.enabled", "sonar.auth.gitlab.enabled", "sonar.auth.saml.enabled",
    "sonar.auth.bitbucket.enabled", "sonar.qualitygate.ignoreSmallChanges", "sonar.ai.suggestions.enabled",
]
PROJECT_SETTING_KEYS = ["sonar.exclusions", "sonar.coverage.exclusions", "sonar.cpd.exclusions", "sonar.inclusions"]


def collect(c, sample_size=30, log=print):
    """c is a assess.client.Client. Internal endpoints are only used where no public one exists."""
    cloud = bool(c.org)
    d = {"cloud": cloud, "url": c.url, "org": c.org,
         "collectedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S%z")}
    c.load_catalog()

    log("instance…")
    if not cloud:
        d["status"] = c.get("api/system/status", "1.1")
        d["upgrades"] = c.get("api/system/upgrades", "1.1")
        d["sysinfo"] = c.get("api/system/info", "1.1,1.5,2.1,2.5")
        d["plugins"] = (c.get("api/plugins/installed", "2.7,2.8,2.9,1.12") or {}).get("plugins")
        d["alm"] = c.get("api/alm_settings/list_definitions", "1.5")
        d["bindings"] = c.paged_v2("api/v2/dop-translation/project-bindings", "projectBindings", "1.5")
        d["github_cfg"] = (c.get("api/v2/dop-translation/github-configurations", "2.5") or {}).get("githubConfigurations")
        d["gitlab_cfg"] = (c.get("api/v2/dop-translation/gitlab-configurations", "2.5") or {}).get("gitlabConfigurations")
        d["license"] = c.get("api/editions/show_license", "license")
        d["features"] = c.get("api/features/list", "8.1")
        users = c.paged_v2("api/v2/users-management/users", "users", "1.2,1.10,2.5")
        if not users:
            users = c.paged("api/users/search", "users", "1.2,1.10,2.5")
        d["users"] = users
    else:
        # Documented v2 API first; the DevOps binding is only exposed by the undocumented v1 call.
        d["organization"] = c.get("api/organizations/search", "1.5,2.5", organizations=c.org, member="true")
        org2 = (c.get("@organizations/organizations", "1.2", organizationKey=c.org) or [{}])[0]
        org2 = dict(org2, id=org2.get("uuidV4") or org2.get("id"))  # v2 calls take the UUID
        d["org_v2"] = org2
        users = c.paged_v2("@users/users", "users", "1.2", organizationIds=org2.get("id")) if org2.get("id") else []
        for u in users:
            last = u.get("lastConnectionDate")
            u["sonarQubeLastConnectionDate"] = last[:19] + "+0000" if last else None
        d["users"] = users or c.paged("api/organizations/search_members", "users", "1.2")
        if org2.get("id"):  # documented, but only enabled on some plans; recorded so the report shows whether it worked
            groups2 = c.paged_v2("@users/groups", "groups", "1.9,2.2,2.3", organizationIds=org2["id"])
            d["roles_v2"] = c.get("@users/roles", "1.9,2.2,2.3,3.8,5.7", resourceType="organization", resourceId=org2["id"],
                                  principalType="group", principalIds=",".join(g["id"] for g in groups2)) if groups2 else None
        sca = c.get("@sca/feature-enabled", "8.1", organization=c.org)
        d["features"] = ["sca"] if (sca or {}).get("enabled") else ([] if sca else None)
    d["settings"] = {s["key"]: s.get("value", s.get("values", s.get("fieldValues")))
                     for s in (c.get("api/settings/values", "2.1,2.5,misc", keys=",".join(SETTING_KEYS)) or {}).get("settings", [])}
    d["webhooks"] = (c.get("api/webhooks/list", "6.3") or {}).get("webhooks")

    log("permissions…")
    d["groups"] = c.paged("api/user_groups/search", "groups", "1.9,2.3,2.5")
    d["perm_groups"] = c.paged("api/permissions/groups", "groups", "1.9,2.2,2.3,3.8", ps=100)
    d["perm_users"] = c.paged("api/permissions/users", "users", "1.9,2.2,2.3,3.8", ps=100)
    d["templates"] = c.get("api/permissions/search_templates", "2.4")

    log("projects…")
    projects = c.paged("api/projects/search", "components", "1.3,2.6,5.1,5.2")
    if not projects:  # non-admin token: fall back to the internal endpoint the Projects page uses
        projects = [dict(p, lastAnalysisDate=p.get("analysisDate"))
                    for p in c.paged("api/components/search_projects", "components", "1.3,2.6,5.1,5.2", f="analysisDate")]
    d["projects"] = projects
    keys = [p["key"] for p in projects]
    metrics = "ncloc,ncloc_language_distribution,alert_status,new_lines"
    measures = {}

    def add(comp_key, ms):
        measures.setdefault(comp_key, {})
        for m in ms:
            v = m.get("value")
            if v is None:
                v = (m.get("period") or {}).get("value") or (m.get("periods") or [{}])[0].get("value")
            measures[comp_key][m["metric"]] = v

    with ThreadPoolExecutor(8) as ex:
        if len(keys) <= 300:  # public endpoint, one call per project
            for k, r in zip(keys, ex.map(lambda k: c.get("api/measures/component", "1.13,3.5,5.3,5.4", component=k, metricKeys=metrics), keys)):
                add(k, ((r or {}).get("component") or {}).get("measures", []))
        else:  # big instance: internal batch endpoint (100 projects per call)
            chunks = [keys[i:i + 100] for i in range(0, len(keys), 100)]
            for r in ex.map(lambda ch: c.get("api/measures/search", "1.13,3.5,5.3,5.4", projectKeys=",".join(ch), metricKeys=metrics), chunks):
                for m in (r or {}).get("measures", []):
                    add(m["component"], [m])
    d["measures"] = measures

    log("quality gates…")
    gates = (c.get("api/qualitygates/list", "3.1,3.2,3.6") or {}).get("qualitygates", [])
    for g in gates:
        shown = c.get("api/qualitygates/show", "3.2,3.3,3.4", name=g["name"]) or {}
        g["conditions"] = shown.get("conditions", g.get("conditions", []))
        g["caycStatus"] = shown.get("caycStatus", g.get("caycStatus"))
        if not g.get("isDefault"):
            g["projects"] = [p["key"] for p in c.paged("api/qualitygates/search", "results", "3.5,3.7,5.8", ps=500, gateName=g["name"], selected="selected")]
        if not g.get("isBuiltIn"):
            g["delegUsers"] = len((c.get("api/qualitygates/search_users", "3.8", gateName=g["name"], selected="selected") or {}).get("users", []))
            g["delegGroups"] = len((c.get("api/qualitygates/search_groups", "3.8", gateName=g["name"], selected="selected") or {}).get("groups", []))
    d["gates"] = gates

    log("quality profiles…")
    profiles = (c.get("api/qualityprofiles/search", "4.1,4.2,4.3") or {}).get("profiles", [])
    d["profiles"] = profiles
    lang_loc = {}
    for m in measures.values():
        for part in (m.get("ncloc_language_distribution") or "").split(";"):
            if "=" in part:
                lang, n = part.split("=")
                lang_loc[lang] = lang_loc.get(lang, 0) + int(n)
    d["lang_loc"] = lang_loc
    total = sum(lang_loc.values()) or 1
    main = [l for l, n in sorted(lang_loc.items(), key=lambda x: -x[1]) if n / total >= 0.05][:5]
    d["main_langs"] = main

    def rule_keys(pkey):
        return {r["key"] for r in c.paged("api/rules/search", "rules", "4.1", cap=10000, qprofile=pkey, activation="true", f="name")}

    deltas, by_key = {}, {p["key"]: p for p in profiles}
    for lang in main:
        lp = [p for p in profiles if p["language"] == lang]
        builtin = sorted((p for p in lp if p.get("isBuiltIn") and p["name"].lower().startswith("sonar way")), key=lambda p: len(p["name"]))
        sway = next((p for p in builtin if p["name"].lower() in ("sonar way", "sonar way core")), builtin[0] if builtin else None)
        for p in lp:
            used = p.get("isDefault") or p.get("projectCount", 0) > 0
            root = p
            while root.get("parentKey") in by_key:
                root = by_key[root["parentKey"]]
            if p.get("isBuiltIn") or not used or root.get("isBuiltIn") or not sway:
                continue
            base = rule_keys(sway["key"])
            mine = rule_keys(p["key"])
            deltas[p["key"]] = {"missing": len(base - mine), "extra": len(mine - base), "sonarWay": len(base)}
    d["profile_deltas"] = deltas

    log("portfolios & applications…")
    d["views"] = None
    if not cloud:
        vw = c.paged("api/components/search", "components", "6.1,6.2", qualifiers="VW,APP")
        if "api/components/search" in c.calls and c.calls["api/components/search"]["ok"]:
            d["views"] = vw
            for v in vw:
                if v.get("qualifier") == "VW":
                    v["selectionMode"] = (c.get("api/views/show", "6.2", key=v["key"]) or {}).get("selectionMode")
        d["ncd"] = c.get("api/new_code_periods/show", "5.4")
        d["ce"] = (c.get("api/ce/activity", "5.3,misc", ps=500, status="SUCCESS,FAILED", type="REPORT") or {}).get("tasks")

    log(f"deep-dive on the {sample_size} most recently analysed projects…")
    analysed = sorted((p for p in projects if p.get("lastAnalysisDate")), key=lambda p: p["lastAnalysisDate"], reverse=True)

    def deep(p):
        k = p["key"]
        s = {"key": k, "name": p.get("name", k)}
        s["branches"] = (c.get("api/project_branches/list", "5.5", project=k) or {}).get("branches")
        s["prs"] = (c.get("api/project_pull_requests/list", "1.6", project=k) or {}).get("pullRequests")
        an = (c.get("api/project_analyses/search", "1.4,5.4,5.6", project=k, ps=100) or {}).get("analyses") or []
        s["analyses"] = [{"date": a["date"], "version": a.get("projectVersion"), "ci": a.get("detectedCI")} for a in an]
        s["gateStatus"] = (c.get("api/qualitygates/project_status", "3.5", projectKey=k) or {}).get("projectStatus")
        s["settings"] = {x["key"]: x.get("values", x.get("value")) for x in
                         (c.get("api/settings/values", "misc", component=k, keys=",".join(PROJECT_SETTING_KEYS)) or {}).get("settings", [])
                         if not x.get("inherited")}
        s["permUsers"] = sum(1 for x in c.paged("api/permissions/users", "users", "5.7", ps=100, projectKey=k) if x.get("permissions"))
        s["permGroups"] = sum(1 for x in c.paged("api/permissions/groups", "groups", "5.7", ps=100, projectKey=k) if x.get("permissions"))
        if cloud:
            leak = {x["key"]: x.get("value") for x in (c.get("api/settings/values", "5.4", component=k, keys="sonar.leak.period,sonar.leak.period.type") or {}).get("settings", [])}
            kind = {"previous_version": "PREVIOUS_VERSION", "days": "NUMBER_OF_DAYS", "date": "SPECIFIC_DATE", "version": "SPECIFIC_VERSION"}.get(leak.get("sonar.leak.period.type"), (leak.get("sonar.leak.period.type") or "?").upper())
            s["ncd"] = {"type": kind, "value": leak.get("sonar.leak.period")}
            nav = c.get("api/navigation/component", "1.4", component=k) or {}
            s["autoscan"] = nav.get("autoscanEnabled")
            for a in s["analyses"]:
                a["ci"] = a["ci"] or nav.get("ciName")
        else:
            s["ncd"] = c.get("api/new_code_periods/show", "5.4", project=k)
        if True:
            tasks = (c.get("api/ce/activity", "1.7,5.3", component=k, ps=20, type="REPORT") or {}).get("tasks") or []
            s["durations"] = [t["executionTimeMs"] for t in tasks if t.get("executionTimeMs")]
            if tasks:
                ctx = ((c.get("api/ce/task", "1.7", id=tasks[0]["id"], additionalFields="scannerContext") or {}).get("task") or {}).get("scannerContext") or ""
                s["qgWait"] = "sonar.qualitygate.wait=true" in ctx
        return s

    with ThreadPoolExecutor(6) as ex:
        d["sample"] = list(ex.map(deep, analysed[:sample_size]))
    d["api_usage"] = c.usage()
    return d
