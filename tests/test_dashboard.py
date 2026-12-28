import json
import os
import re
import unittest

from fixtures import acme, data, project

from assess.checks import Review, basics, facts
from assess.render import render
from assess.report import action_plan, build_rows, build_tables, load_titles, load_why, meaning, summarise
from assess.checks import collection_time


def rows_for(d, manual=None, advice=None):
    return build_rows(Review(d).run(), manual or {}, advice or {})


def by_ref(rows):
    return {r["ref"]: r for r in rows}


class DiscussionQuestions(unittest.TestCase):
    def test_unanswerable_questions_are_not_pending_and_not_scored(self):
        rows = by_ref(build_rows({"1.1": ("Yes", "")}, {}, {}, {"7.2": "Why it matters."}))
        self.assertEqual((rows["7.2"]["status"], rows["7.2"]["score"], rows["7.2"]["source"]), ("unanswered", None, "not visible"))
        self.assertEqual(rows["7.2"]["why"], "Why it matters.")

    def test_score_and_domain_scores_ignore_them(self):
        s = summarise(build_rows({"1.1": ("Yes", ""), "1.2": ("No", "")}, {}, {}))
        self.assertEqual((s["score"], s["applicable"]), (0.5, 2))
        self.assertEqual(s["domains"]["1. Preliminary Questions"]["n"], 2)

    def test_a_domain_with_nothing_scorable_is_not_assessed_rather_than_zero(self):
        s = summarise(build_rows({"1.1": ("Yes", "")}, {}, {}))
        ai = s["domains"]["7. AI Usage"]
        self.assertIsNone(ai["score"])
        self.assertIsNone(ai["rating"])
        self.assertEqual((ai["n"], ai["total"]), (0, 6))
        page = render(build_rows({"1.1": ("Yes", "")}, {}, {}), s, [], "Acme")
        self.assertIn("Not scored", page)
        self.assertIn("0 of 6 questions scored", page)

    def test_an_override_moves_a_discussion_question_into_the_score(self):
        rows = by_ref(build_rows({}, {"7.2": {"answer": "Yes", "notes": "Copilot"}}, {}))
        self.assertEqual((rows["7.2"]["status"], rows["7.2"]["source"], rows["7.2"]["score"]), ("scored", "override", 1.0))


class Levels(unittest.TestCase):
    def summary(self, **gates):
        auto = {k.replace("q", "").replace("_", "."): (a, "ev") for k, a in gates.items()}
        return summarise(build_rows(auto, {}, {"1.7": "Fail the build."}))

    def test_level_next_level_and_blocker(self):
        s = self.summary(q1_4="Yes", q1_7="No")
        self.assertEqual((s["level"], s["level_name"], s["next_level"], s["blocked"]["ref"]), (3, "Automated", 4, "1.7"))

    def test_a_later_gate_cannot_be_skipped(self):
        s = self.summary(q1_7="Yes", q1_9="Yes")
        self.assertEqual((s["level"], s["blocked"]["ref"]), (2, "1.4"))

    def test_an_unassessed_gate_blocks_and_says_so(self):
        s = self.summary(q1_4="Yes")
        self.assertEqual((s["level"], s["blocked"]["ref"], s["blocked"]["status"]), (3, "1.7", "unanswered"))

    def test_all_gates_passed(self):
        s = self.summary(q1_4="Yes", q1_7="Yes", q1_9="Yes")
        self.assertEqual((s["level"], s["next_level"], s["blocked"]), (5, None, None))

    def test_dashboard_names_the_blocker_with_evidence_and_the_fix(self):
        rows = build_rows({"1.4": ("Yes", ""), "1.7": ("No", "0/3 projects wait for the gate")}, {}, {"1.7": "Fail the build."})
        page = render(rows, summarise(rows), [], "Acme")
        for expected in ("Maturity level 3", "To reach level 4", "0/3 projects wait for the gate", "Fail the build."):
            self.assertIn(expected, page)


class ActionPlan(unittest.TestCase):
    def test_gate_blockers_come_first_then_weak_domains_then_gap(self):
        auto = {"1.4": ("Partial", ""), "1.7": ("No", ""), "3.1": ("Partial", ""), "5.2": ("No", ""), "5.4": ("No", ""), "2.1": ("Partial", "")}
        rows = build_rows(auto, {}, {})
        plan = action_plan(rows, summarise(rows))
        self.assertEqual([a["ref"] for a in plan][:2], ["1.4", "1.7"])
        refs = [a["ref"] for a in plan]
        self.assertLess(refs.index("5.2"), refs.index("2.1"))  # weak domain before a developing one
        self.assertEqual(plan[0]["reason"], "Needed for level 3 (Automated)")

    def test_limited_and_carries_evidence_advice_and_docs_link(self):
        auto = {f"3.{i}": ("No", f"ev{i}") for i in range(1, 5)} | {f"5.{i}": ("No", "") for i in range(1, 8)}
        rows = build_rows(auto, {}, {"3.1": "Do it.\n\nSee: [Gates](https://docs.sonarsource.com/x)"})
        plan = action_plan(rows, summarise(rows))
        self.assertEqual(len(plan), 8)
        first = next(a for a in plan if a["ref"] == "3.1")
        self.assertEqual((first["evidence"], first["link"]), ("ev1", "https://docs.sonarsource.com/x"))

    def test_meaning_has_three_lines(self):
        rows = build_rows({"1.1": ("Yes", ""), "2.1": ("No", ""), "1.4": ("Yes", "")}, {}, {})
        lines = meaning(summarise(rows))
        self.assertEqual(len(lines), 3)
        self.assertIn("level 3", lines[2])


class Tables(unittest.TestCase):
    def test_projects_gates_and_profiles(self):
        d = acme()
        t = build_tables(d, collection_time(d["collectedAt"]))
        self.assertEqual(len(t["projects"]), 24)
        self.assertTrue(any(p["stale"] for p in t["projects"]))
        self.assertEqual(t["projects"][0]["loc"], max(p["loc"] for p in t["projects"]))
        self.assertEqual({g["name"] for g in t["gates"]}, {"Sonar way", "Strict"})
        self.assertIn("Failed", {p["gate"] for p in t["projects"]})
        self.assertEqual(t["profiles"][0]["language"], "java")


class RenderSmoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        d = acme()
        cls.rows = rows_for(d, advice={"1.7": "Fail the build.\n\nSee: [Quality gates](https://docs.sonarsource.com/sonarqube-server/q)"})
        cls.summary = summarise(cls.rows)
        t = build_tables(d, collection_time(d["collectedAt"]))
        cls.page = render(cls.rows, cls.summary, basics(d), "Acme", tables=t, facts=facts(d), generated="2025-06-30")

    def test_key_sections_are_present(self):
        for anchor in ("overview", "maturity", "domains", "plan", "findings", "discuss", "tables", "basics"):
            self.assertIn(f"id='{anchor}'", self.page, anchor)
        for text in ("Still to answer", "Action plan", "Maturity level", "Needs attention", "Download findings (CSV)", "Download full results (JSON)", "@media print"):
            self.assertIn(text, self.page, text)
        for text in ("<title>Code Trust Review – Acme</title>", "<h1>Code Trust Review</h1>", "Code Trust Score"):
            self.assertIn(text, self.page, text)
        for text in ("Worth discussing", "API usage", "id='api'", "Platform Assessment", "Platform notes"):
            self.assertNotIn(text, self.page, text)

    def test_results_are_embedded_as_json(self):
        m = re.search(r"<script type='application/json' id='results'>(.*?)</script>", self.page, re.S)
        embedded = json.loads(m.group(1))
        self.assertEqual(embedded["customer"], "Acme")
        self.assertEqual(len(embedded["findings"]), len(self.rows))
        self.assertEqual(embedded["summary"]["level"], self.summary["level"])
        self.assertTrue(embedded["actionPlan"])

    def test_no_external_resources_and_only_docs_links(self):
        self.assertNotRegex(self.page, r"<script[^>]+src=|<link[^>]+href=|<img|@import|url\(http")
        for url in re.findall(r"""\s(?:href|src)=['"]([^'"]+)""", self.page):
            self.assertTrue(url.startswith(("#", "https://docs.sonarsource.com")), url)

    def test_findings_are_grouped_by_domain_and_filterable(self):
        self.assertEqual(self.page.count("<details class='dom'"), 8)
        for f in ("all", "attn", "pass"):
            self.assertIn(f"data-f='{f}'", self.page)
        self.assertRegex(self.page, r"data-s='(attn|pass)'")

    def test_tables_are_sortable(self):
        self.assertEqual(self.page.count("class='sortable'"), 5)

    def test_every_table_has_one_typed_filter_per_column(self):
        tables = re.findall(r"<table.*?</table>", self.page, re.S)
        self.assertEqual(len(tables), self.page.count("<table"))
        self.assertEqual(len(tables), 5)  # domain and sub-area scores, projects, gates, profiles
        for t in tables:
            heads = re.findall(r"<th\b([^>]*)>", t)
            row = re.search(r"<tr class='colfilters'>(.*?)</tr>", t, re.S).group(1)
            cells = re.findall(r"<td>(.*?)</td>", row, re.S)
            self.assertEqual(len(cells), len(heads))
            for head, cell in zip(heads, cells):
                kind = re.search(r"data-type='(text|choice|num)'", head).group(1)
                self.assertEqual(len(re.findall(r"<(?:input|select)\b", cell)), 1)
                self.assertEqual(cell.startswith("<select"), kind == "choice")
                self.assertRegex(cell, r"aria-label='Filter [^']+ by [^']+'")
        self.assertEqual(self.page.count("Clear filters</button>"), 5)
        self.assertIn("24 of 24 rows", self.page)

    def test_choice_filters_list_the_values_present(self):
        select = self.page.split("aria-label='Filter Projects by Gate result'")[1].split("</select>")[0]
        self.assertEqual(re.findall(r"<option value='([^']*)'>", select), ["", "Failed", "Passed"])

    def test_filter_row_is_hidden_in_print(self):
        printed = self.page.split("@media print{")[1].split("</style>")[0]
        self.assertRegex(printed, r"\.colfilters\{display:none!important\}")

    def test_discussion_items_show_question_evidence_and_why(self):
        self.assertIn("Question to raise", self.page)
        self.assertIn("Why it matters", self.page)

    def test_old_calls_without_extras_still_render(self):
        page = render(build_rows({}, {}, {}), summarise(build_rows({}, {}, {})), [], "Plain")
        self.assertIn("Plain", page)


if __name__ == "__main__":
    unittest.main()


ADVICE_MD = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "advice.md")


class DisplayFixes(unittest.TestCase):
    def test_no_stray_control_characters_in_css_content(self):
        """'\\25B8' in a non-raw string became chr(21)+'B8', shown as a 'BE'/'B8' badge before domain names."""
        page = render(build_rows({}, {}, {}), summarise(build_rows({}, {}, {})), [], "Plain")
        self.assertIn('content:"\\25B8"', page)
        self.assertIn('content:"\\25BE"', page)
        self.assertFalse([c for c in page if ord(c) < 32 and c not in "\n\r\t"])
        self.assertNotIn(">BE<", page)

    def test_every_question_has_a_neutral_why_and_title(self):
        from assess.checks import QUESTIONS
        why, titles = load_why(ADVICE_MD), load_titles(ADVICE_MD)
        for ref, *_rest in QUESTIONS:
            self.assertTrue(why.get(ref), f"{ref} has no why: line")
            self.assertTrue(titles.get(ref), f"{ref} has no title")
        self.assertNotIn("Many accounts have not signed in", why["1.2"])

    def test_discuss_card_uses_neutral_why_and_ref_title_heading(self):
        why, titles = load_why(ADVICE_MD), load_titles(ADVICE_MD)
        advice = {"1.2": "Many accounts have not signed in recently."}
        rows = build_rows({"1.2": (None, "too few accounts to judge")}, {}, advice, why, titles)
        r = by_ref(rows)["1.2"]
        self.assertEqual((r["status"], r["advice"], r["title"]), ("unanswered", "", "Adoption by developers"))
        page = render(rows, summarise(rows), [], "Plain")
        card = page[page.index("id='discuss'"):]
        self.assertIn("<span class='ref'>1.2</span> Adoption by developers <span class='src'>1. Preliminary Questions</span>", card)
        self.assertNotIn("have not signed in recently", card.split("Adoption by developers")[1].split("</div>")[0])
        self.assertIn(why["1.2"], card)

    def test_builtin_unused_gate_is_neutral_but_used_or_custom_keep_status(self):
        from fixtures import gate
        d = acme()
        d["gates"] = [dict(gate("Sonar way", default=True, built_in=True), caycStatus="compliant", projects=None),
                      dict(gate("Sonar way for Agentic AI", built_in=True), caycStatus="non-compliant", projects=[]),
                      dict(gate("Used built-in", built_in=True), caycStatus="non-compliant", projects=["a"]),
                      dict(gate("Mine"), caycStatus="non-compliant", projects=[])]
        t = {g["name"]: g["cayc"] for g in build_tables(d, collection_time(d["collectedAt"]))["gates"]}
        self.assertEqual(t, {"Sonar way": "compliant", "Sonar way for Agentic AI": "built-in, unused",
                             "Used built-in": "non-compliant", "Mine": "non-compliant"})
