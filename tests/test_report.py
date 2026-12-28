import csv
import os
import tempfile
import unittest
from pathlib import Path

from assess.checks import QUESTIONS
from assess.pipeline import write_answers
from assess.render import render
from assess.report import band, build_rows, focus, headline, load_advice, md, meaning, rating, summarise


def by_ref(rows):
    return {r["ref"]: r for r in rows}


class ManualAnswers(unittest.TestCase):
    def test_accepted_spellings(self):
        manual = {"1.1": {"answer": "YES"}, "1.2": {"answer": " partial "}, "1.3": {"answer": "na"},
                  "1.4": {"answer": True}, "1.5": {"answer": False}, "1.6": {"answer": "n/A"}}
        rows = by_ref(build_rows({}, manual, {}))
        self.assertEqual([rows[f"1.{i}"]["answer"] for i in range(1, 7)], ["Yes", "Partial", "N/A", "Yes", "No", "N/A"])

    def test_anything_else_is_rejected_by_name(self):
        with self.assertRaises(ValueError) as caught:
            build_rows({}, {"2.6": {"answer": "Maybe"}}, {})
        self.assertIn("2.6", str(caught.exception))
        self.assertIn("Maybe", str(caught.exception))


class Escaping(unittest.TestCase):
    def test_an_answer_cannot_break_out_of_the_pill_class(self):
        rows = build_rows({}, {}, {})
        rows[0]["answer"] = '"><img src=x>'
        page = render(rows, summarise(rows), [], "Acme")
        self.assertNotIn("<img", page)


class Markdown(unittest.TestCase):
    def test_only_the_bracket_next_to_the_url_is_the_link_text(self):
        self.assertEqual(md("[note] see [docs](https://example.com/a)"),
                         '<p>[note] see <a href="https://example.com/a" target="_blank" rel="noopener">docs</a></p>')


class Scoring(unittest.TestCase):
    def test_answers_score_one_half_zero_or_not_at_all(self):
        auto = {"1.1": ("Yes", ""), "1.2": ("Partial", ""), "1.3": ("No", ""), "1.4": ("N/A", ""), "1.5": (None, "")}
        rows = by_ref(build_rows(auto, {}, {}))
        self.assertEqual([rows[f"1.{i}"]["score"] for i in range(1, 6)], [1.0, 0.5, 0.0, None, None])

    def test_reverse_scored_questions_are_inverted(self):
        rows = by_ref(build_rows({"3.5": ("Yes", ""), "3.6": ("Partial", ""), "3.7": ("No", "")}, {}, {}))
        self.assertEqual([rows["3.5"]["score"], rows["3.6"]["score"], rows["3.7"]["score"]], [0.0, 0.5, 1.0])

    def test_summary_excludes_na_and_unanswered(self):
        summary = summarise(build_rows({"1.1": ("Yes", ""), "1.2": ("No", ""), "1.3": ("N/A", "")}, {}, {}))
        self.assertEqual((summary["score"], summary["applicable"], summary["na"], summary["unanswered"], summary["answered"]), (0.5, 2, 1, 53, 3))

    def test_maturity_gates_must_be_passed_in_order(self):
        def level(**gates):
            auto = {ref.replace("q", "").replace("_", "."): (a, "") for ref, a in gates.items()}
            return summarise(build_rows(auto, {}, {}))["level"]

        self.assertEqual(level(), 2)
        self.assertEqual(level(q1_4="Yes"), 3)
        self.assertEqual(level(q1_4="Yes", q1_7="Yes", q1_9="Yes"), 5)
        self.assertEqual(level(q1_4="Yes", q1_7="Partial", q1_9="Yes"), 3)
        self.assertEqual(level(q1_7="Yes", q1_9="Yes"), 2)


class TeamSheet(unittest.TestCase):
    """The tool reproduces the team's "Sonar Code Trust Review" sheet."""

    def test_56_questions_in_sheet_order_with_the_sheet_sub_areas(self):
        sizes = {"1": 13, "2": 9, "3": 9, "4": 3, "5": 8, "6": 4, "7": 6, "8": 4}
        self.assertEqual([q[0] for q in QUESTIONS], [f"{d}.{i}" for d, n in sizes.items() for i in range(1, n + 1)])
        areas = {}
        for ref, _domain, sub_area, *_rest in QUESTIONS:
            areas.setdefault(sub_area, []).append(ref)
        self.assertEqual([(name, refs[0], refs[-1]) for name, refs in areas.items()], [
            ("Platform & adoption", "1.1", "1.3"), ("CI & DevOps integration", "1.4", "1.6"), ("Gate enforcement & ownership", "1.7", "1.9"),
            ("Tooling & reach", "1.10", "1.13"), ("Authentication & permissions", "2.1", "2.3"), ("Templates & conventions", "2.4", "2.6"),
            ("Marketplace", "2.7", "2.9"), ("Gate foundations", "3.1", "3.3"), ("Condition quality", "3.4", "3.9"),
            ("Profile governance", "4.1", "4.3"), ("Activity & freshness", "5.1", "5.3"), ("Analysis setup", "5.4", "5.6"),
            ("Permissions & overrides", "5.7", "5.8"), ("Portfolios & Applications", "6.1", "6.2"), ("Reporting use", "6.3", "6.4"),
            ("Current AI usage", "7.1", "7.3"), ("AI roadmap & Sonar fit", "7.4", "7.6"), ("SCA awareness & plans", "8.1", "8.2"),
            ("Security ownership & interest", "8.3", "8.4")])
        self.assertEqual([q[0] for q in QUESTIONS if "R" in q[4].split()], ["3.5", "3.6", "3.7", "5.1", "5.8"])
        self.assertEqual(list(dict.fromkeys(q[1] for q in QUESTIONS)), [
            "1. Preliminary Questions", "2. Administration", "3. Quality Gates", "4. Quality Profiles", "5. Projects",
            "6. Reporting (Leaders)", "7. AI Usage", "8. Advanced Security"])

    def test_the_headline_is_the_sum_of_the_domain_scores(self):
        s = summarise(build_rows({"1.1": ("Yes", ""), "1.2": ("No", ""), "2.1": ("Yes", ""), "3.5": ("No", ""), "4.1": ("N/A", "")}, {}, {}))
        self.assertEqual((s["total_score"], s["out_of"], s["points"], s["applicable"], s["unanswered"]), (2.5, 3, 3.0, 4, 51))
        self.assertEqual(headline(s), "2.50 / 3")
        self.assertAlmostEqual(s["score"], 2.5 / 3)
        self.assertIsNone(s["domains"]["4. Quality Profiles"]["score"])
        self.assertEqual(s["domains"]["1. Preliminary Questions"]["subs"]["Platform & adoption"]["score"], 0.5)
        self.assertIn("5 of 56 questions answered; the score is final when all are answered.", meaning(s)[0])

    def test_band_rating_and_focus_thresholds(self):
        self.assertEqual([band(x) for x in (0, 0.19, 0.2, 0.4, 0.6, 0.8, 1, None)], [1, 1, 2, 3, 4, 5, 5, None])
        self.assertEqual([rating(x) for x in (0.8, 0.79, 0.5, 0.49, None)], ["Strong", "Developing", "Developing", "Weak", None])
        self.assertEqual([focus(x) for x in (0.59, 0.6, None)], ["Yes – prioritise", "No", None])

    def test_the_csv_has_the_review_tab_columns(self):
        rows = build_rows({"3.5": ("No", "=1+1")}, {"2.8": {"answer": "partial", "notes": "ops"}, "8.3": {"text": "AppSec"}}, {})
        with tempfile.TemporaryDirectory() as tmp:
            write_answers(rows, Path(tmp) / "answers.csv")
            with open(Path(tmp) / "answers.csv", newline="", encoding="utf-8") as f:
                out = list(csv.reader(f))
        self.assertEqual(out[0], ["Ref", "Domain", "Sub-area", "Capability question", 'What a "Yes" looks like', "Answer", "Score",
                                  "Evidence / Notes", "Priority"])
        self.assertEqual(len(out), 57)
        by = {r[0]: r for r in out[1:]}
        self.assertEqual(by["3.5"][5:], ["No", "1", "'=1+1", ""])
        self.assertEqual(by["2.8"][5:8], ["Partial", "0.5", "ops"])
        self.assertEqual(by["8.3"][5:8], ["", "", "AppSec"])  # an older free-text answer is kept as a note, not scored
        self.assertIn("[GATE → Level 3]", by["1.4"][4])


class Advice(unittest.TestCase):
    def load(self, text):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "advice.md")
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            return load_advice(path)

    def test_one_section_per_question_ending_at_a_top_heading(self):
        advice = self.load("# Intro\nignored\n## 1.1 Version\nUpgrade.\n\n## 1.2\n- Grow\n# Next part\nignored\n")
        self.assertEqual(advice, {"1.1": "Upgrade.", "1.2": "- Grow"})

    def test_why_line_and_title_are_parsed_and_kept_out_of_the_advice(self):
        from assess.report import load_titles, load_why
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "advice.md")
            with open(path, "w", encoding="utf-8") as f:
                f.write("## 1.1 Version\nwhy: Because.\nUpgrade.\n")
            self.assertEqual((load_advice(path), load_why(path), load_titles(path)),
                             ({"1.1": "Upgrade."}, {"1.1": "Because."}, {"1.1": "Version"}))

    def test_markdown_bullets_bold_and_code(self):
        self.assertEqual(md("Do **this**\nnow:\n- run `x`\n* stop"),
                         "<p>Do <strong>this</strong> now:</p><ul><li>run <code>x</code></li><li>stop</li></ul>")

    def test_markup_is_escaped(self):
        self.assertEqual(md("<script>alert(1)</script>"), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>")

    def test_advice_is_shown_only_below_full_marks(self):
        rows = by_ref(build_rows({"1.1": ("Yes", ""), "1.2": ("Partial", "")}, {},
                                 {"1.1": "A", "1.2": "B", "1.3": "C"}))
        self.assertEqual([rows["1.1"]["advice"], rows["1.2"]["advice"], rows["1.3"]["advice"]], ["", "B", ""])


class Dashboard(unittest.TestCase):
    def test_findings_carry_evidence_notes_and_advice(self):
        rows = build_rows({"1.2": ("No", "3 users")}, {"1.2": {"notes": "<b>call</b>"}}, {"1.2": "Onboard teams."})
        page = render(rows, summarise(rows), [("Instance", "<here>")], "A&B")
        for expected in ("3 users", "&lt;b&gt;call&lt;/b&gt;", "<p>Onboard teams.</p>", "A&amp;B", "&lt;here&gt;"):
            self.assertIn(expected, page)


# END

if __name__ == "__main__":
    unittest.main()
