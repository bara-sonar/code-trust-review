"""collect() driven by a real Client against a local fake server."""
import os
import unittest

from test_client import FakeSonar

from assess.client import Client
from assess.collect import collect


def ok(body):
    return 200, body


def page(key, items):
    """A successful one-page answer, in the classic and the v2 paging shapes at once."""
    return ok({key: items, "paging": {"total": len(items)}, "page": {"total": len(items)}})


PROJECT = {"key": "a", "name": "Alpha", "lastAnalysisDate": "2026-01-03T00:00:00+0000"}
RULES = {"sway": ["r1", "r2", "r3"], "copy": ["r1", "r4"]}


def shared_routes():
    """Endpoints that answer alike on Server and Cloud."""
    def permissions(key, items):
        return lambda q: page(key, items[:1] if "projectKey" in q else items)

    return {
        "api/projects/search": page("components", [PROJECT]),
        "api/measures/component": ok({"component": {"measures": [
            {"metric": "ncloc", "value": "900"},
            {"metric": "ncloc_language_distribution", "value": "java=900;py=10"},
            {"metric": "new_lines", "period": {"value": "5"}}]}}),
        "api/qualitygates/list": ok({"qualitygates": [
            {"name": "Sonar way", "isDefault": True, "isBuiltIn": True},
            {"name": "Team", "isDefault": False, "isBuiltIn": False}]}),
        "api/qualitygates/show": lambda q: ok({"conditions": [{"metric": "new_coverage", "op": "LT", "error": "80"}],
                                               "caycStatus": "compliant"}),
        "api/qualitygates/search": page("results", [{"key": "a"}]),
        "api/qualitygates/search_users": ok({"users": [{}, {}]}),
        "api/qualitygates/search_groups": ok({"groups": [{}]}),
        "api/qualityprofiles/search": ok({"profiles": [
            {"key": "sway", "name": "Sonar way", "language": "java", "isBuiltIn": True, "isDefault": True},
            {"key": "copy", "name": "Copy", "language": "java", "isBuiltIn": False, "projectCount": 1}]}),
        "api/rules/search": lambda q: page("rules", [{"key": k} for k in RULES[q["qprofile"]]]),
        "api/user_groups/search": page("groups", [{"name": "admins", "membersCount": 2}]),
        "api/permissions/groups": permissions("groups", [{"name": "admins", "permissions": ["admin"]},
                                                         {"name": "idle", "permissions": []}]),
        "api/permissions/users": permissions("users", [{"login": "root", "permissions": ["admin"]}]),
        "api/permissions/search_templates": ok({"permissionTemplates": [{"name": "Default"}]}),
        "api/webhooks/list": ok({"webhooks": [{"name": "chat"}]}),
        "api/project_branches/list": ok({"branches": [{"name": "main"}]}),
        "api/project_pull_requests/list": ok({"pullRequests": [{"key": "7"}]}),
        "api/project_analyses/search": ok({"analyses": [
            {"date": "2026-01-03T00:00:00+0000", "projectVersion": "1.2"}]}),
        "api/qualitygates/project_status": ok({"projectStatus": {"status": "OK"}}),
        "api/ce/activity": ok({"tasks": [{"id": "t1", "executionTimeMs": 4200, "componentKey": "a"}]}),
        "api/ce/task": ok({"task": {"scannerContext": "x\nsonar.qualitygate.wait=true\ny"}}),
    }


def server_routes():
    def settings(q):
        if "component" not in q:
            return ok({"settings": [{"key": "sonar.forceAuthentication", "value": "true"}]})
        return ok({"settings": [{"key": "sonar.exclusions", "values": ["gen/**"]},
                                {"key": "sonar.inclusions", "value": "src/**", "inherited": True}]})

    routes = shared_routes()
    routes.update({
        "api/webservices/list": ok({"webServices": [{"path": "api/system", "actions": [{"key": "status"}]}]}),
        "api/system/status": ok({"version": "2025.1"}),
        "api/system/upgrades": ok({"upgrades": []}),
        "api/system/info": ok({"System": {"Edition": "Enterprise"}}),
        "api/plugins/installed": ok({"plugins": [{"name": "Extra", "type": "EXTERNAL"}]}),
        "api/alm_settings/list_definitions": ok({"github": [{"key": "gh"}]}),
        "api/v2/dop-translation/project-bindings": page("projectBindings", [{"id": "b1"}]),
        "api/v2/dop-translation/github-configurations": ok({"githubConfigurations": []}),
        "api/v2/dop-translation/gitlab-configurations": ok({"gitlabConfigurations": []}),
        "api/editions/show_license": ok({"loc": 900, "maxLoc": 1000}),
        "api/features/list": ok(["sca"]),
        "api/v2/users-management/users": page("users", [{"login": "v2user"}]),
        "api/users/search": page("users", [{"login": "v1user"}]),
        "api/settings/values": settings,
        "api/components/search": page("components", [{"key": "pf", "qualifier": "VW"},
                                                     {"key": "app", "qualifier": "APP"}]),
        "api/views/show": ok({"selectionMode": "REGEXP"}),
        "api/components/show": ok({"component": {"analysisDate": "2026-01-02T00:00:00+0000"}}),
        "api/new_code_periods/show": lambda q: ok({"type": "NUMBER_OF_DAYS", "value": "30"} if "project" in q
                                                  else {"type": "PREVIOUS_VERSION"}),
    })
    return routes


def cloud_routes():
    def settings(q):
        if q.get("keys", "").startswith("sonar.leak"):
            return ok({"settings": [{"key": "sonar.leak.period", "value": "30"},
                                    {"key": "sonar.leak.period.type", "value": "days"}]})
        return ok({"settings": []})

    routes = shared_routes()
    routes.update({
        "api/organizations/search": ok({"organizations": [{"key": "acme"}]}),
        "organizations/organizations": ok([{"id": "legacy", "uuidV4": "uuid-1"}]),
        "users/users": page("users", [{"login": "u", "lastConnectionDate": "2026-01-02T03:04:05.123Z"},
                                      {"login": "never"}]),
        "users/groups": page("groups", [{"id": "g1"}, {"id": "g2"}]),
        "users/roles": ok({"roles": []}),
        "sca/feature-enabled": ok({"enabled": True}),
        "api/settings/values": settings,
        "api/navigation/component": ok({"ciName": "GitHub Actions", "autoscanEnabled": False}),
    })
    return routes


class CollectCase(unittest.TestCase):
    def setUp(self):
        os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1"
        self.fake = FakeSonar()
        self.addCleanup(self.fake.close)

    def collect(self, routes, org=None, sample_size=30):
        self.fake.routes = routes
        client = Client(self.fake.url, "tok", org=org, api_url=self.fake.url)
        return collect(client, sample_size, log=lambda message: None)

    def queries(self, path):
        return [query for p, query, _headers in self.fake.requests if p == path]


class ServerRun(CollectCase):
    def test_instance_projects_gates_profiles_and_permissions(self):
        d = self.collect(server_routes())
        self.assertEqual((d["cloud"], d["org"]), (False, None))
        self.assertEqual(d["status"], {"version": "2025.1"})
        self.assertEqual(d["bindings"], [{"id": "b1"}])
        self.assertEqual(d["settings"], {"sonar.forceAuthentication": "true"})
        self.assertEqual(d["users"], [{"login": "v2user"}])
        self.assertEqual(d["projects"], [PROJECT])
        self.assertEqual(d["measures"], {"a": {"ncloc": "900", "ncloc_language_distribution": "java=900;py=10",
                                               "new_lines": "5"}})
        self.assertEqual(d["lang_loc"], {"java": 900, "py": 10})
        self.assertEqual(d["main_langs"], ["java"])
        default, team = d["gates"]
        self.assertNotIn("projects", default)
        self.assertEqual(team, {"name": "Team", "isDefault": False, "isBuiltIn": False, "projects": ["a"],
                                "conditions": [{"metric": "new_coverage", "op": "LT", "error": "80"}],
                                "caycStatus": "compliant", "delegUsers": 2, "delegGroups": 1})
        self.assertEqual(d["profile_deltas"], {"copy": {"missing": 2, "extra": 1, "sonarWay": 3}})
        self.assertEqual([g["name"] for g in d["perm_groups"]], ["admins", "idle"])
        self.assertEqual([u["login"] for u in d["perm_users"]], ["root"])
        self.assertEqual(d["views"], [{"key": "pf", "qualifier": "VW", "selectionMode": "REGEXP", "analysisDate": "2026-01-02T00:00:00+0000"},
                                      {"key": "app", "qualifier": "APP", "analysisDate": "2026-01-02T00:00:00+0000"}])
        self.assertEqual(d["ncd"], {"type": "PREVIOUS_VERSION"})

    def test_sampled_project_deep_dive(self):
        sample = self.collect(server_routes())["sample"]
        self.assertEqual(sample, [{
            "key": "a", "name": "Alpha", "branches": [{"name": "main"}], "prs": [{"key": "7"}],
            "analyses": [{"date": "2026-01-03T00:00:00+0000", "version": "1.2", "ci": None}],
            "gateStatus": {"status": "OK"}, "settings": {"sonar.exclusions": ["gen/**"]},
            "permUsers": 1, "permGroups": 1, "ncd": {"type": "NUMBER_OF_DAYS", "value": "30"},
            "durations": [4200], "qgWait": True, "webhooks": [{"name": "chat"}]}])

    def test_every_endpoint_is_recorded(self):
        usage = {u["path"]: u for u in self.collect(server_routes())["api_usage"]}
        self.assertEqual(usage["api/system/status"],
                         {"path": "api/system/status", "kind": "public", "ok": 1, "fail": {}, "refs": ["1.1"]})
        self.assertEqual(usage["api/rules/search"]["ok"], 2)

    def test_users_fall_back_to_the_v1_list(self):
        routes = server_routes()
        del routes["api/v2/users-management/users"]
        self.assertEqual(self.collect(routes)["users"], [{"login": "v1user"}])


class CloudRun(CollectCase):
    def test_organization_is_sent_on_org_scoped_calls(self):
        self.collect(cloud_routes(), org="acme")
        for path in ("api/projects/search", "api/qualitygates/list", "api/qualityprofiles/search",
                     "api/permissions/groups", "api/user_groups/search", "api/rules/search"):
            self.assertEqual({q.get("organization") for q in self.queries(path)}, {"acme"}, path)
        self.assertEqual(self.queries("api/webservices/list"), [])

    def test_users_new_code_ci_and_sca(self):
        d = self.collect(cloud_routes(), org="acme")
        self.assertEqual(d["org_v2"], {"id": "uuid-1", "uuidV4": "uuid-1"})
        self.assertEqual(self.queries("users/users")[0]["organizationIds"], "uuid-1")
        self.assertEqual(self.queries("users/roles")[0]["principalIds"], "g1,g2")
        self.assertEqual([u["sonarQubeLastConnectionDate"] for u in d["users"]], ["2026-01-02T03:04:05+0000", None])
        sample = d["sample"][0]
        self.assertEqual(sample["ncd"], {"type": "NUMBER_OF_DAYS", "value": "30"})
        self.assertEqual(sample["analyses"][0]["ci"], "GitHub Actions")
        self.assertIs(sample["autoscan"], False)
        self.assertEqual(d["features"], ["sca"])

    def test_members_fall_back_to_the_v1_search(self):
        routes = cloud_routes()
        del routes["users/users"]
        routes["api/organizations/search_members"] = page("users", [{"login": "member"}])
        self.assertEqual(self.collect(routes, org="acme")["users"], [{"login": "member"}])


class ManyProjects(CollectCase):
    def test_over_300_projects_use_the_batch_measures_endpoint(self):
        keys = [f"p{i}" for i in range(301)]
        routes = server_routes()
        routes["api/projects/search"] = page("components", [{"key": k} for k in keys])
        routes["api/measures/search"] = lambda q: ok({"measures": [
            {"component": k, "metric": "ncloc", "value": "10"} for k in q["projectKeys"].split(",")]})
        d = self.collect(routes, sample_size=0)
        self.assertEqual(len(d["measures"]), 301)
        self.assertEqual(d["measures"]["p300"], {"ncloc": "10"})
        self.assertEqual(sorted(len(q["projectKeys"].split(",")) for q in self.queries("api/measures/search")),
                         [1, 100, 100, 100])
        self.assertEqual(self.queries("api/measures/component"), [])


class ProjectFallback(CollectCase):
    def test_projects_page_endpoint_is_used_when_search_is_forbidden(self):
        routes = server_routes()
        routes["api/projects/search"] = (403, {})
        routes["api/components/search_projects"] = page("components", [{"key": "a", "analysisDate": "2026-01-03T00:00:00+0000"}])
        d = self.collect(routes, sample_size=0)
        self.assertEqual(d["projects"][0]["lastAnalysisDate"], "2026-01-03T00:00:00+0000")


class Failures(CollectCase):
    def test_server_with_everything_refused_reads_as_unknown(self):
        d = self.collect({"api/system/info": (403, {})})
        for key in ("status", "upgrades", "sysinfo", "plugins", "alm", "bindings", "github_cfg", "gitlab_cfg",
                    "license", "features", "users", "settings", "webhooks", "groups", "perm_groups", "perm_users",
                    "templates", "projects", "gates", "profiles", "views", "ncd", "ce"):
            self.assertIsNone(d[key], key)
        self.assertEqual((d["measures"], d["sample"]), ({}, []))

    def test_cloud_with_everything_refused_reads_as_unknown(self):
        d = self.collect({}, org="acme")
        for key in ("organization", "org_v2", "users", "features", "settings", "gates", "profiles", "projects"):
            self.assertIsNone(d[key], key)

    def test_refused_per_project_and_per_gate_calls_read_as_unknown(self):
        for routes, org in ((server_routes(), None), (cloud_routes(), "acme")):
            for path in ("api/project_branches/list", "api/project_pull_requests/list", "api/project_analyses/search",
                         "api/qualitygates/project_status", "api/settings/values", "api/permissions/users",
                         "api/permissions/groups", "api/new_code_periods/show", "api/ce/activity",
                         "api/qualitygates/search", "api/qualitygates/search_users",
                         "api/qualitygates/search_groups", "api/rules/search", "api/webhooks/list"):
                routes[path] = (403, {})
            d = self.collect(routes, org=org)
            sample = d["sample"][0]
            for key in ("branches", "prs", "analyses", "gateStatus", "settings", "permUsers", "permGroups",
                        "ncd", "durations", "webhooks"):
                self.assertIsNone(sample[key], f"{org} {key}")
            team = d["gates"][1]
            self.assertEqual([team["projects"], team["delegUsers"], team["delegGroups"]], [None, None, None])
            self.assertEqual(d["profile_deltas"], {})


class NewSignals(CollectCase):
    """Endpoints added for the zero-input review. All are public on Server (classified from api/webservices/list)."""

    def routes(self):
        routes = server_routes()
        routes["api/webservices/list"] = ok({"webServices": [
            {"path": "api/rules", "actions": [{"key": "repositories"}, {"key": "search"}]},
            {"path": "api/issues", "actions": [{"key": "search"}]},
            {"path": "api/plugins", "actions": [{"key": "updates"}]},
            {"path": "api/user_tokens", "actions": [{"key": "search"}]},
            {"path": "api/notifications", "actions": [{"key": "list"}]}]})
        routes["api/plugins/installed"] = ok({"plugins": [{"key": "extra", "name": "Extra", "type": "EXTERNAL"}]})
        routes["api/plugins/updates"] = ok({"plugins": [{"key": "extra", "updates": [{"status": "COMPATIBLE"}]}, {"key": "x"}]})
        routes["api/rules/repositories"] = ok({"repositories": [{"key": "extra"}, {"key": "external_eslint"}, {"key": "java"}]})
        routes["api/notifications/list"] = ok({"notifications": [{"type": "NewAlerts"}]})
        routes["api/v2/users-management/users"] = page("users", [{"login": "dev", "lastConnectionDate": "2099-01-01T00:00:00+0000"}])
        routes["api/user_tokens/search"] = ok({"userTokens": [{"name": "SonarLint on laptop"}]})
        routes["api/rules/search"] = lambda q: ok({"rules": [], "facets": [{"property": "repositories", "values": [{"val": "extra", "count": 5}]}]}) \
            if q.get("facets") else page("rules", [{"key": k} for k in RULES[q["qprofile"]]])
        return routes

    def test_plugin_rules_updates_ide_tokens_and_repositories(self):
        d = self.collect(self.routes())
        self.assertEqual(d["plugin_updates"], ["extra"])
        self.assertEqual(d["plugin_rules"], {"extra": 10})  # two profiles in use, 5 active rules each
        self.assertEqual(d["ide_tokens"], {"checked": 1, "ide": 1})
        self.assertEqual([r["key"] for r in d["rule_repos"]], ["extra", "external_eslint", "java"])
        self.assertEqual(d["notifications"], [{"type": "NewAlerts"}])
        self.assertEqual(self.queries("api/user_tokens/search")[0]["login"], "dev")
        usage = {u["path"]: u["kind"] for u in d["api_usage"]}
        self.assertEqual([usage[k] for k in ("api/rules/repositories", "api/plugins/updates", "api/user_tokens/search", "api/notifications/list")], ["public"] * 4)

    def test_external_issues_are_counted_from_the_rules_facet_not_from_repositories(self):
        routes = self.routes()
        facet = {"property": "rules", "values": [{"val": "external_eslint:no-undef", "count": 3}, {"val": "external_eslint:semi", "count": 2},
                                                  {"val": "java:S100", "count": 9}]}
        routes["api/issues/search"] = ok({"issues": [], "facets": [facet]})
        d = self.collect(routes)
        self.assertEqual(d["external_issues"], {"external_eslint": 5})
        self.assertEqual(self.queries("api/issues/search")[0]["facets"], "rules")
        usage = {u["path"]: u["kind"] for u in d["api_usage"]}
        self.assertEqual(usage["api/issues/search"], "public")
        routes["api/issues/search"] = ok({"issues": [], "facets": [{"property": "rules", "values": []}]})
        self.assertEqual(self.collect(routes)["external_issues"], {})

    def test_unreadable_issue_search_leaves_external_issues_unknown(self):
        self.assertIsNone(self.collect(self.routes())["external_issues"])

    def test_plugin_without_a_matching_rule_repository_is_unmatched(self):
        routes = self.routes()
        routes["api/rules/repositories"] = ok({"repositories": [{"key": "java"}]})
        self.assertEqual(self.collect(routes)["plugin_rules"], {"extra": None})

    def test_unreadable_new_endpoints_read_as_unknown(self):
        routes = server_routes()
        d = self.collect(routes)
        for key in ("plugin_updates", "rule_repos", "notifications", "plugin_rules", "ide_tokens"):
            self.assertIsNone(d[key], key)

    def test_cloud_skips_server_only_calls(self):
        d = self.collect(cloud_routes(), org="acme")
        self.assertNotIn("plugin_rules", d)
        self.assertEqual(self.queries("api/plugins/updates"), [])


if __name__ == "__main__":
    unittest.main()


class MainBranchScannerContext(CollectCase):
    """Found on a real Server: the newest task was a feature branch without the wait flag; the main branch had it."""

    def test_gate_wait_is_read_from_the_main_branch_task(self):
        routes = server_routes()
        routes["api/project_branches/list"] = ok({"branches": [{"name": "main", "isMain": True}, {"name": "feature/x"}]})
        routes["api/ce/activity"] = ok({"tasks": [
            {"id": "feat", "executionTimeMs": 100, "branch": "feature/x", "branchType": "BRANCH"},
            {"id": "main", "executionTimeMs": 100, "branch": "main", "branchType": "BRANCH"}]})
        routes["api/ce/task"] = lambda q: ok({"task": {"scannerContext": "sonar.qualitygate.wait=true" if q["id"] == "main" else "x"}})
        self.assertTrue(self.collect(routes)["sample"][0]["qgWait"])
