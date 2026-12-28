import csv
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from fixtures import data, project

ROOT = Path(__file__).resolve().parent.parent


class CliCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.out = self.tmp / "out"
        self.write_data(self.out)

    def write_data(self, folder):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "data.json").write_text(json.dumps(data(projects=[project("a")])), encoding="utf-8")

    def run_cli(self, *args, script=ROOT / "review.py"):
        return subprocess.run([sys.executable, str(script), *args], capture_output=True, text=True,
                              encoding="utf-8", cwd=self.tmp, timeout=60)

    def offline(self, *args):
        return self.run_cli("--customer", "Acme", "--offline", "--out", str(self.out), *args)

    def answer_file(self, text, encoding="utf-8"):
        (self.out / "answers.toml").write_text(text, encoding=encoding)


class BadAnswers(CliCase):
    def test_a_bad_answer_exits_with_a_message_not_a_traceback(self):
        self.answer_file('["2.6"]\nanswer = "Maybe"\n')
        run = self.offline()
        self.assertEqual(run.returncode, 1)
        self.assertIn("Maybe", run.stderr)
        self.assertNotIn("Traceback", run.stderr)


class AnswersEncoding(CliCase):
    def test_answers_saved_with_a_byte_order_mark_are_read(self):
        self.answer_file('["2.6"]\nanswer = "Yes"\n', encoding="utf-8-sig")
        run = self.offline()
        self.assertEqual(run.returncode, 0, run.stderr)


class OutputFolder(CliCase):
    def test_a_customer_name_of_dots_stays_inside_out(self):
        tool = self.tmp / "tool"
        shutil.copytree(ROOT / "assess", tool / "assess")
        for name in ("review.py", "advice.md"):
            shutil.copy(ROOT / name, tool / name)
        self.write_data(tool / "out" / "customer")
        run = self.run_cli("--customer", "..", "--offline", script=tool / "review.py")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertTrue((tool / "out" / "customer" / "report.html").exists())


class ConnectionOptions(CliCase):
    def online(self, *args):
        return self.run_cli("--customer", "Acme", "--token", "t", "--out", str(self.out), *args)

    def test_url_without_a_scheme_is_a_clean_error(self):
        run = self.online("--url", "sonar.example.com")
        self.assertEqual(run.returncode, 1)
        self.assertIn("http://", run.stderr)
        self.assertNotIn("Traceback", run.stderr)

    def test_unreadable_ca_file_is_a_clean_error(self):
        run = self.online("--url", "https://sonar.example.test", "--ca-file", "no-such-file.pem")
        self.assertEqual(run.returncode, 1)
        self.assertIn("no-such-file.pem", run.stderr)
        self.assertNotIn("Traceback", run.stderr)

    def test_certificate_checks_cannot_be_switched_off(self):
        run = self.offline("--insecure")
        self.assertEqual(run.returncode, 2)
        self.assertIn("--insecure", run.stderr)


class OfflineRun(CliCase):
    def test_writes_the_outputs_and_picks_up_an_edited_answer(self):
        first = self.offline()
        self.assertEqual(first.returncode, 0, first.stderr)
        for name in ("report.html", "answers.csv", "answers.toml"):
            self.assertTrue((self.out / name).exists(), name)

        template = (self.out / "answers.toml").read_text(encoding="utf-8")
        self.answer_file(template.replace('["1.11"]\nanswer = ""', '["1.11"]\nanswer = "Partial"'))
        second = self.offline()
        self.assertEqual(second.returncode, 0, second.stderr)
        with open(self.out / "answers.csv", newline="", encoding="utf-8") as f:
            row = next(r for r in csv.DictReader(f) if r["Ref"] == "1.11")
        self.assertEqual((row["Answer"], row["Source"]), ("Partial", "manual"))


# END

if __name__ == "__main__":
    unittest.main()
