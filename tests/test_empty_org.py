"""A brand-new organisation with no analysed project must not read as a healthy one."""
import unittest

from fixtures import data, empty_org, gate, project, sampled

from assess.checks import Review, facts
from assess.report import build_rows, meaning, summarise
from assess.render import render


def run(d):
    return Review(d).run()


class EmptyOrg(unittest.TestCase):
    def setUp(self):
        self.got = run(empty_org())

    def test_other_tools_not_proven_by_builtin_external_repositories(self):  # fix 1
        answer, evidence = self.got["1.12"]
        self.assertIsNone(answer)
        self.assertIn("not evidence", evidence)

    def test_other_tools_need_imported_issues_or_plugins(self):
        self.assertEqual(run(empty_org() | {"external_issues": {"external_bandit": 4}})["1.12"][0], "Yes")
        plugin = [{"name": "Extra", "key": "extra", "type": "EXTERNAL"}]
        self.assertEqual(run(empty_org() | {"plugins": plugin})["1.12"][0], "Yes")
        self.assertIsNone(run(empty_org() | {"external_issues": None})["1.12"][0])

    def test_empty_project_list_is_not_unreadable(self):  # fix 2
        self.assertEqual(self.got["1.3"], ("No", "No projects analysed yet: the organisation has 0 projects."))
        self.assertEqual(self.got["5.2"][0], "No")
        for ref in ("1.3", "5.1", "5.2", "1.13", "2.6", "5.8", "3.9"):
            self.assertNotIn("not readable", self.got[ref][1], ref)

    def test_unreadable_project_list_stays_unknown(self):
        got = run(empty_org() | {"projects": None})
        for ref in ("1.3", "5.1", "5.2"):
            self.assertEqual(got[ref], (None, "Project list not readable."), ref)

    def test_per_project_questions_stay_out_of_the_score(self):
        for ref in ("1.4", "1.6", "1.13", "3.5", "5.1", "5.3", "5.4", "5.5", "5.6", "5.7"):
            answer, evidence = self.got[ref]
            self.assertIsNone(answer, ref)
            self.assertIn("No analysed projects yet", evidence, ref)

    def test_no_usage_overclaims(self):  # fix 3
        self.assertIsNone(self.got["1.8"][0])
        self.assertNotIn("reach pull requests", self.got["1.8"][1].replace("no results to reach", ""))
        self.assertIsNone(self.got["4.2"][0])
        self.assertNotIn("All are in use", self.got["4.2"][1])
        self.assertEqual(self.got["3.7"][0], "N/A")
        self.assertNotIn("Every custom gate", self.got["3.7"][1])
        self.assertIsNone(self.got["3.3"][0])
        self.assertNotIn("in use focus", self.got["3.3"][1])
        self.assertEqual(self.got["3.1"][0], "Yes")  # the default gate being Sonar way is fine

    def test_other_defaults_are_not_a_positive(self):  # fix 5
        self.assertIsNone(self.got["4.1"][0])
        self.assertEqual(self.got["3.6"][0], "N/A")
        self.assertIsNone(self.got["1.2"][0])  # one account that just created the organisation

    def test_server_binding_with_no_projects_is_unknown(self):
        d = data(projects=[], alm={"github": [{"key": "gh"}]}, bindings=[])
        self.assertIsNone(run(d)["1.5"][0])

    def test_no_custom_gates_with_real_projects_is_still_a_good_sign(self):
        d = empty_org() | {"projects": [project("a")], "sample": [sampled("a")]}
        got = run(d)
        self.assertEqual(got["3.7"][0], "No")
        self.assertEqual(got["3.6"][0], "No")


class Headline(unittest.TestCase):
    def rows(self, d):
        return build_rows(Review(d).run(), {}, {})

    def test_empty_org_is_provisional_and_says_analysis_has_not_started(self):  # fix 4
        d = empty_org()
        s = summarise(self.rows(d), facts(d)["analysed"])
        self.assertTrue(s["provisional"])
        self.assertEqual(s["rating"], "Provisional")
        lines = meaning(s)
        self.assertIn("Analysis has not started", lines[0])
        self.assertIn("Provisional Code Trust Score", lines[1])
        self.assertNotIn("strong", " ".join(lines).lower().replace("strongest", ""))
        page = render(self.rows(d), s, [], "Empty", facts=facts(d))
        self.assertIn("provisional", page)
        self.assertLess(page.index("Analysis has not started"), page.index("Maturity level"))

    def test_level_logic_is_unchanged(self):
        d = empty_org()
        self.assertEqual(summarise(self.rows(d), 0)["level"], summarise(self.rows(d))["level"])

    def test_thin_analysis_is_flagged_and_enough_is_not(self):
        rows = self.rows(empty_org())
        self.assertIn("too thin", meaning(summarise(rows, 2))[0])
        s = summarise(rows, 3)
        self.assertFalse(s["provisional"])
        self.assertNotIn("Provisional", meaning(s)[0])
        self.assertFalse(summarise(rows, None)["provisional"])  # unknown project list: no claim either way


if __name__ == "__main__":
    unittest.main()


class FreshServerDefaults(unittest.TestCase):
    """Found on a real, fresh SonarQube Server 2026.5: defaults that ship with the product are not usage."""

    def test_builtin_ai_gate_is_not_ai_usage(self):
        builtin = {"name": "Sonar way for Agentic AI", "isBuiltIn": True, "isAiCodeSupported": True, "isDefault": False, "projects": []}
        got = run(empty_org() | {"gates": [gate("Sonar way", default=True), builtin]})
        self.assertNotIn("AI Code Assurance", got["7.1"][1])
        self.assertNotEqual(got["7.5"][0], "Yes")

    def test_used_or_custom_ai_gate_still_counts(self):
        used = {"name": "Sonar way for Agentic AI", "isBuiltIn": True, "isAiCodeSupported": True, "isDefault": False, "projects": ["p1"]}
        custom = {"name": "Our AI gate", "isBuiltIn": False, "isAiCodeSupported": True, "isDefault": False, "projects": []}
        for g in (used, custom):
            self.assertIn("AI Code Assurance", run(empty_org() | {"gates": [gate("Sonar way", default=True), g]})["7.1"][1])

    def test_ide_adoption_not_judged_from_one_account(self):
        self.assertIsNone(run(empty_org())["1.10"][0])


class FirstAnalysesOnServer(unittest.TestCase):
    """Found on a real Server with three freshly scanned projects."""

    def test_configured_but_unbound_devops_platform_does_not_reach_pull_requests(self):
        d = data(alm={"github": [{"key": "gh"}]}, bindings=[], webhooks=[], projects=[project("p1")], sample=[sampled("p1")])
        answer, evidence = Review(d).run()["1.8"]
        self.assertEqual(answer, "No")
        self.assertIn("no project is bound", evidence)

    def test_one_analysis_cannot_show_that_the_version_never_changes(self):
        one = sampled("p1", analyses=[{"date": "2025-06-29T10:00:00+0000", "version": "1.0"}])
        answer, evidence = Review(data(projects=[project("p1")], sample=[one])).run()["5.4"]
        self.assertIsNone(answer)
        self.assertNotIn("never changes", evidence)
