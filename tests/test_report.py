import os
import tempfile
import unittest

from assess.render import render
from assess.report import build_rows, load_advice, md, summarise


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
        self.assertEqual((summary["score"], summary["answered"], summary["na"], summary["discuss"]), (0.5, 2, 1, 55))

    def test_maturity_gates_must_be_passed_in_order(self):
        def level(**gates):
            auto = {ref.replace("q", "").replace("_", "."): (a, "") for ref, a in gates.items()}
            return summarise(build_rows(auto, {}, {}))["level"]

        self.assertEqual(level(), 2)
        self.assertEqual(level(q1_4="Yes"), 3)
        self.assertEqual(level(q1_4="Yes", q1_7="Yes", q1_9="Yes"), 5)
        self.assertEqual(level(q1_4="Yes", q1_7="Partial", q1_9="Yes"), 3)
        self.assertEqual(level(q1_7="Yes", q1_9="Yes"), 2)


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
