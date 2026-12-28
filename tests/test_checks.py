import unittest

from fixtures import data, gate, project, sampled

from assess.checks import Review, basics


def answers(d, developers=None, repos=None):
    return {ref: a for ref, (a, _evidence) in Review(d, developers, repos).run().items()}


class UnknownGateProjects(unittest.TestCase):
    def test_gate_usage_questions_are_pending(self):
        d = data(projects=[project("a"), project("b")],
                 gates=[gate("Sonar way", default=True, built_in=True), gate("Team", projects=None)],
                 measures={"a": {"alert_status": "OK"}})
        got = answers(d)
        self.assertEqual([got["3.5"], got["3.7"], got["5.8"]], [None, None, None])


class UnknownLists(unittest.TestCase):
    def test_project_permissions_half_readable_is_pending(self):
        d = data(sample=[sampled(permUsers=0, permGroups=None)])
        self.assertIsNone(answers(d)["5.7"])

    def test_unknown_project_list_scores_nothing(self):
        d = data(projects=None, alm={"github": [{"key": "gh"}]})
        got = answers(d, repos=10)
        self.assertEqual([got["1.3"], got["1.5"], got["2.6"]], [None, None, None])


class OfflineAge(unittest.TestCase):
    def test_ages_are_measured_from_collection_time_not_today(self):
        d = data(projects=[project("a", last="2025-06-28T12:00:00+0000")])
        got = Review(d).run()
        self.assertEqual(got["5.2"], ("Yes", "Most recent analysis 2 day(s) ago; 1 projects analysed in the last 7 days."))
        self.assertEqual(got["5.1"][0], "No")


class Adoption(unittest.TestCase):
    def test_nobody_active_is_not_counted_as_everybody(self):
        users = [{"login": f"u{i}", "lastConnectionDate": "2024-01-01T00:00:00+0000"} for i in range(400)]
        self.assertEqual(answers(data(users=users), developers=400)["1.2"], "No")


def profile(key, built_in=False, parent=None, projects=1, name=None):
    return {"key": key, "name": name or key, "language": "java", "isBuiltIn": built_in,
            "parentKey": parent, "projectCount": projects}


class CopiedProfiles(unittest.TestCase):
    def setUp(self):
        self.profiles = [profile("sway", built_in=True, name="Sonar way"), profile("copy")]

    def got(self, **over):
        return answers(data(profiles=self.profiles, main_langs=["java"], **over))["4.1"]

    def test_copied_profile_without_a_delta_is_pending(self):
        self.assertIsNone(self.got(profile_deltas={}))

    def test_copied_profile_with_an_empty_sonar_way_is_pending(self):
        self.assertIsNone(self.got(profile_deltas={"copy": {"missing": 0, "extra": 3, "sonarWay": 0}}))

    def test_inherited_and_unused_profiles_are_fine(self):
        self.profiles = [profile("sway", built_in=True), profile("child", parent="sway"), profile("idle", projects=0)]
        self.assertEqual(self.got(profile_deltas={}), "Yes")


class MissingDataIsNotGood(unittest.TestCase):
    def test_size_is_pending_without_any_lines_of_code(self):
        self.assertIsNone(answers(data(measures={"a": {"alert_status": "OK"}, "b": {}}))["5.3"])

    def test_unknown_new_code_types_are_left_out_of_the_ratio(self):
        sample = [sampled("a"), sampled("b", ncd={"type": "?"}), sampled("c", ncd=None)]
        sample[0]["analyses"] = [{"date": "2025-06-01T00:00:00+0000", "version": "1"},
                                 {"date": "2025-06-02T00:00:00+0000", "version": "2"}]
        answer, evidence = Review(data(sample=sample)).run()["5.4"]
        self.assertEqual(answer, "Yes")
        self.assertTrue(evidence.startswith("1/1 sampled projects"), evidence)

    def test_new_code_is_pending_when_no_type_is_known(self):
        self.assertIsNone(answers(data(sample=[sampled(ncd={"type": "?"})]))["5.4"])


class UnknownGateStatus(unittest.TestCase):
    def test_custom_gates_with_unknown_cayc_status_are_not_credited(self):
        d = data(gates=[gate("Team", default=True, caycStatus=None), gate("Other", projects=["a"], caycStatus="compliant")])
        got = answers(d)
        self.assertEqual([got["3.1"], got["3.2"]], [None, None])


class UnreadableSources(unittest.TestCase):
    def test_no_pr_analysis_is_only_certain_on_community_server(self):
        sample = lambda: [sampled(prs=None)]
        community = {"System": {"Edition": "Community"}}
        self.assertEqual(answers(data(sample=sample(), sysinfo=community))["1.6"], "No")
        self.assertIsNone(answers(data(sample=sample(), sysinfo={"System": {"Edition": "Enterprise"}}))["1.6"])
        self.assertIsNone(answers(data(sample=sample(), cloud=True, org="o"))["1.6"])

    def test_cloud_organisation_not_readable_is_pending(self):
        got = answers(data(cloud=True, org="o", organization=None))
        self.assertEqual([got["1.5"], got["2.5"]], [None, None])

    def test_server_provisioning_is_pending_when_nothing_is_readable(self):
        self.assertIsNone(answers(data(users=None, groups=None, settings=None))["2.5"])

    def test_portfolio_selection_is_pending_when_not_readable_but_na_on_cloud(self):
        self.assertIsNone(answers(data(views=None))["6.2"])
        self.assertEqual(answers(data(views=None, cloud=True, org="o"))["6.2"], "N/A")


class Basics(unittest.TestCase):
    def test_licence_without_a_line_count_does_not_crash(self):
        facts = dict(basics(data(license={"maxLoc": 1000000}, measures={"a": {"ncloc": "1500"}})))
        self.assertEqual(facts["Lines of code"], "1,500 (sum of main branches)")


class IdeAdoption(unittest.TestCase):
    def test_active_users_are_counted_from_either_sign_in_field(self):
        users = [{"lastConnectionDate": "2025-06-29T00:00:00+0000", "sonarLintLastConnectionDate": "2025-06-29T00:00:00+0000"},
                 {"sonarQubeLastConnectionDate": "2025-06-29T00:00:00+0000", "sonarLintLastConnectionDate": None},
                 {"sonarQubeLastConnectionDate": "2025-06-29T00:00:00+0000", "sonarLintLastConnectionDate": None}]
        answer, evidence = Review(data(users=users)).run()["1.10"]
        self.assertTrue(evidence.startswith("1 of 3 active users"), evidence)


class UnknownGateConditions(unittest.TestCase):
    def test_new_code_focus_is_pending_if_a_possibly_used_gate_lacks_it(self):
        d = data(gates=[gate("Sonar way", default=True, built_in=True), gate("Old", projects=None, conditions=[])])
        self.assertIsNone(answers(d)["3.3"])


class TypicalServer(unittest.TestCase):
    """One healthy instance, so the main rule of each area has a known answer."""

    def test_answers(self):
        analyses = [{"date": f"2025-06-{day}T00:00:00+0000", "version": str(day), "ci": "GitHub Actions"} for day in (27, 28)]
        d = data(
            status={"version": "2025.1"}, sysinfo={"System": {"Edition": "Enterprise", "Force authentication": True}},
            upgrades={"installedVersionActive": True, "upgrades": []}, plugins=[], alm={"github": [{"key": "gh"}]},
            bindings=[1, 2], projects=[project("a"), project("b")], settings={"sonar.scim.enabled": "true"},
            measures={"a": {"ncloc": "600000", "ncloc_language_distribution": "java=600000", "alert_status": "ERROR"}},
            lang_loc={"java": 600000}, templates={"permissionTemplates": [{"name": "Default"}]},
            gates=[gate("Sonar way", default=True, built_in=True)], views=[{"qualifier": "VW", "selectionMode": "REGEXP"}],
            groups=[{"name": "admins", "membersCount": 2}],
            perm_groups=[{"name": "admins", "permissions": ["admin", "gateadmin", "profileadmin"]}], perm_users=[],
            sample=[sampled(analyses=analyses, prs=[{}], branches=[{}, {}], qgWait=True, durations=[20 * 60000])],
        )
        got = answers(d, repos=2)
        expected = {"1.1": "Yes", "1.3": "Yes", "1.4": "Yes", "1.5": "Yes", "1.6": "Yes", "1.7": "Yes", "1.9": "Yes",
                    "1.13": "Yes", "2.1": "Yes", "2.2": "Yes", "2.3": "Yes", "2.4": "Partial", "2.5": "Yes",
                    "2.7": "N/A", "3.1": "Yes", "3.2": "N/A", "3.3": "Yes", "3.5": "Yes", "3.6": "No", "3.7": "No",
                    "3.8": "Yes", "5.1": "No", "5.2": "Yes", "5.3": "Partial", "5.4": "Yes", "5.5": "Yes",
                    "5.6": "Yes", "5.7": "Yes", "5.8": "No", "6.1": "Partial", "6.2": "Yes"}
        self.assertEqual({ref: got[ref] for ref in expected}, expected)
        self.assertEqual([got["1.2"], got["1.8"], got["7.1"]], [None, None, None])


class FailedPerProjectFetches(unittest.TestCase):
    def test_no_score_without_analyses_or_branches(self):
        got = answers(data(sample=[sampled(analyses=None, branches=None)]))
        self.assertEqual([got["1.4"], got["5.5"], got["5.6"], got["5.4"]], [None, None, None, None])

    def test_devops_platform_is_pending_when_settings_are_not_readable(self):
        self.assertIsNone(answers(data(alm=None))["1.5"])
        self.assertEqual(answers(data(alm={"github": []}))["1.5"], "No")


class UnreadableBindings(unittest.TestCase):
    def test_binding_coverage_is_pending_without_bindings_or_onboarding_counts(self):
        d = data(alm={"github": [{"key": "gh"}]}, bindings=None, projects=[project("a")])
        self.assertIsNone(answers(d)["1.5"])

    def test_onboarding_counts_stand_in_for_unreadable_bindings(self):
        d = data(alm={"github": [{"key": "gh"}]}, bindings=None, projects=[project("a")],
                 sysinfo={"Onboarding": {"Bound Projects (GitHub)": 1}})
        self.assertEqual(answers(d)["1.5"], "Yes")


class HugeProjectsWithoutDurations(unittest.TestCase):
    def test_performance_is_pending_only_when_there_is_something_huge_to_judge(self):
        self.assertIsNone(answers(data(measures={"a": {"ncloc": "500000"}}))["5.3"])
        self.assertEqual(answers(data(measures={"a": {"ncloc": "499999"}}))["5.3"], "Yes")


class UnreadableMemberCounts(unittest.TestCase):
    def test_admin_groups_of_unknown_size_are_only_partial(self):
        for groups in (None, []):
            d = data(groups=groups, perm_groups=[{"name": "admins", "permissions": ["admin"]}])
            answer, evidence = Review(d).run()["2.3"]
            self.assertEqual(answer, "Partial")
            self.assertIn("member counts were unreadable", evidence)

    def test_another_problem_still_makes_it_no(self):
        d = data(groups=None, perm_groups=[{"name": "sonar-users", "permissions": ["admin"]}])
        self.assertEqual(answers(d)["2.3"], "No")


class PortfolioEditions(unittest.TestCase):
    def test_editions_without_portfolios_are_not_applicable(self):
        for edition in ("Community", "Developer"):
            d = data(views=None, sysinfo={"System": {"Edition": edition}})
            self.assertEqual(answers(d)["6.2"], "N/A", edition)


def got(d, ref, **kw):
    return Review(d, **kw).run()[ref]


RECENT = "2025-06-20T00:00:00+0000"
OLD = "2024-01-01T00:00:00+0000"


class AdoptionWithoutFlags(unittest.TestCase):
    def test_active_accounts_score_adoption_without_developers(self):
        users = [{"lastConnectionDate": RECENT}] * 7 + [{"lastConnectionDate": OLD}] * 3
        answer, evidence = got(data(users=users), "1.2")
        self.assertEqual(answer, "Yes")
        self.assertIn("7 during the last 90", evidence)

    def test_without_sign_in_dates_it_is_left_out(self):
        self.assertIsNone(got(data(users=[{"login": "a"}]), "1.2")[0])

    def test_coverage_uses_the_share_analysed_in_the_last_30_days_and_says_so(self):
        d = data(projects=[project("a"), project("b", last=OLD)])
        answer, evidence = got(d, "1.3")
        self.assertEqual(answer, "Partial")
        self.assertIn("last 30 days", evidence)
        self.assertEqual(got(d, "1.3", repos=2)[0], "Yes")


class Notifications(unittest.TestCase):
    def test_webhooks_global_or_per_project(self):
        self.assertEqual(got(data(webhooks=[{}]), "1.8")[0], "Yes")
        self.assertEqual(got(data(webhooks=[], sample=[sampled(webhooks=[{}])]), "1.8")[0], "Yes")

    def test_no_webhooks_depends_on_the_devops_binding(self):
        self.assertEqual(got(data(webhooks=[], alm={"github": [{}]}, sample=[sampled()]), "1.8")[0], "Partial")
        self.assertEqual(got(data(webhooks=[], alm={}), "1.8")[0], "No")

    def test_unreadable_webhooks_are_left_out(self):
        self.assertIsNone(got(data(webhooks=None), "1.8")[0])


class IdeSignals(unittest.TestCase):
    def test_token_names_are_a_labelled_proxy(self):
        answer, evidence = got(data(users=[{"login": "a"}], ide_tokens={"checked": 10, "ide": 4}), "1.10")
        self.assertEqual(answer, "Yes")
        self.assertIn("proxy", evidence)

    def test_no_signal_is_honest_about_it(self):
        answer, evidence = got(data(users=[{"login": "a"}]), "1.10")
        self.assertIsNone(answer)
        self.assertIn("no honest signal", evidence)


class ReportingSignals(unittest.TestCase):
    views = [{"qualifier": "VW", "analysisDate": RECENT}]

    def test_portfolios_and_webhooks_both_present(self):
        d = data(views=self.views, webhooks=[{}])
        self.assertEqual(got(d, "1.11")[0], "Yes")
        self.assertEqual(got(d, "6.3")[0], "Yes")
        self.assertEqual(got(d, "6.4")[0], "Yes")

    def test_nothing_in_use_reads_as_no(self):
        self.assertEqual(got(data(views=[], webhooks=[]), "1.11")[0], "No")

    def test_stale_portfolios_are_not_effective_reporting(self):
        self.assertEqual(got(data(views=[{"qualifier": "VW", "analysisDate": OLD}]), "6.4")[0], "No")

    def test_undated_portfolios_and_no_webhooks_are_left_out(self):
        self.assertIsNone(got(data(views=[{"qualifier": "VW"}]), "6.4")[0])
        self.assertIsNone(got(data(webhooks=[]), "6.3")[0])


class OtherToolsAndPlugins(unittest.TestCase):
    plugins = [{"name": "Extra", "key": "extra", "type": "EXTERNAL", "version": "1"}]

    def test_external_issue_imports_and_plugins_count_as_other_tools(self):
        self.assertEqual(got(data(external_issues={"external_eslint": 12}), "1.12")[0], "Yes")
        self.assertEqual(got(data(plugins=self.plugins), "1.12")[0], "Yes")
        self.assertIsNone(got(data(rule_repos=[{"key": "java"}], plugins=[]), "1.12")[0])

    def test_plugin_with_no_active_rules_is_noise(self):
        answer, evidence = got(data(plugins=self.plugins, plugin_rules={"extra": 0}), "2.9")
        self.assertEqual(answer, "No")
        self.assertIn("candidates for removal", evidence)
        self.assertEqual(got(data(plugins=self.plugins, plugin_rules={"extra": 12}), "2.9")[0], "Yes")

    def test_unmatched_plugin_is_left_out_and_who_installed_is_never_answered(self):
        self.assertIsNone(got(data(plugins=self.plugins, plugin_rules={"extra": None}), "2.9")[0])
        answer, evidence = got(data(plugins=self.plugins, plugin_updates=["extra"]), "2.8")
        self.assertIsNone(answer)
        self.assertIn("update available", evidence)


class GateLevels(unittest.TestCase):
    def d(self, strict):
        return data(projects=[project(f"p{i}") for i in range(20)],
                    gates=[gate("Sonar way", default=True, built_in=True), gate("Strict", projects=[f"p{i}" for i in range(strict)])])

    def test_a_deliberate_split_is_a_yes(self):
        self.assertEqual(got(self.d(6), "3.9")[0], "Yes")

    def test_a_single_exception_is_partial(self):
        self.assertEqual(got(self.d(1), "3.9")[0], "Partial")

    def test_one_gate_for_everything_is_a_no(self):
        self.assertEqual(got(self.d(0), "3.9")[0], "No")


class AiAndSca(unittest.TestCase):
    def test_ai_signals(self):
        self.assertEqual(got(data(settings={"sonar.ai.suggestions.enabled": "ENABLED_FOR_ALL_PROJECTS"}), "7.1")[0], "Yes")
        self.assertEqual(got(data(gates=[gate("g", default=True, isAiCodeSupported=True)]), "7.5")[0], "Yes")
        self.assertEqual(got(data(projects=[dict(project("a"), containsAiCode=True)]), "7.1")[0], "Yes")

    def test_no_signal_leaves_awareness_and_usage_unanswered(self):
        d = data(settings={}, gates=[gate("g", default=True)])
        self.assertIsNone(got(d, "7.5")[0])  # features off is not evidence the customer is unaware
        self.assertIsNone(got(d, "7.1")[0])

    def test_community_has_no_ai_features(self):
        self.assertEqual(got(data(sysinfo={"System": {"Edition": "Community"}}), "7.5")[0], "N/A")

    def test_sca_enabled_or_not_detected(self):
        self.assertEqual(got(data(features=["sca"]), "8.1")[0], "Yes")
        self.assertIsNone(got(data(features=[]), "8.1")[0])

    def test_interview_only_questions_never_get_an_answer(self):
        for ref in ("7.2", "7.3", "7.4", "7.6", "8.2", "8.3", "8.4"):
            self.assertIsNone(got(data(), ref)[0], ref)


class GateEnforcement(unittest.TestCase):
    def test_no_wait_flag_is_no_unless_pull_requests_reach_a_bound_platform(self):
        s = [sampled(qgWait=False, prs=[{}])]
        self.assertEqual(got(data(sample=s, alm={}), "1.7")[0], "No")
        self.assertEqual(got(data(sample=s, alm={"github": [{}]}), "1.7")[0], "Partial")


# END

if __name__ == "__main__":
    unittest.main()


class ReadableEvidence(unittest.TestCase):
    def evidence(self, d, ref):
        return Review(d).run()[ref][1]

    def test_who_reads_naturally(self):
        from assess.checks import who
        self.assertEqual(who(["sonar-administrators"], []), "the sonar-administrators group; no individual users")
        self.assertEqual(who([], []), "no groups; no individual users")
        self.assertEqual(who(["a", "b"], ["bob"]), "the groups a, b; the user bob")

    def test_no_python_reprs_in_permission_evidence(self):
        d = data(groups=[{"name": "sonar-administrators", "membersCount": 1}],
                 perm_groups=[{"name": "sonar-administrators", "permissions": ["admin", "gateadmin", "profileadmin"]}], perm_users=[])
        for ref in ("1.9", "2.3", "3.8"):
            ev = self.evidence(d, ref)
            self.assertNotRegex(ev, r"[\[\]{}]", ref)
        self.assertIn("the sonar-administrators group; no individual users", self.evidence(d, "1.9"))
