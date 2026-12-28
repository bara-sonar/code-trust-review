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

    def test_an_unreachable_bare_host_is_a_clean_error(self):
        run = self.online("--url", "127.0.0.1:1")
        self.assertEqual(run.returncode, 1)
        self.assertIn("Could not reach 127.0.0.1:1 over https or http", run.stderr)
        self.assertNotIn("Traceback", run.stderr)

    def test_a_bad_address_is_a_clean_error(self):
        run = self.online("--url", "ftp://sonar.example.test")
        self.assertEqual(run.returncode, 1)
        self.assertIn("server address", run.stderr)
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
    def test_a_complete_report_needs_no_manual_step(self):
        run = self.offline()
        self.assertEqual(run.returncode, 0, run.stderr)
        for name in ("report.html", "answers.csv", "answers.toml", "data.json"):
            self.assertTrue((self.out / name).exists(), name)
        self.assertIn("still to answer", run.stdout)
        text = (self.out / "answers.toml").read_text(encoding="utf-8")
        self.assertNotIn('answer = ""', text)  # a short commented example, not a blank template
        self.assertLess(len(text.splitlines()), 15)

    def test_an_optional_override_is_picked_up(self):
        self.assertEqual(self.offline().returncode, 0)
        self.answer_file('["1.11"]\nanswer = "Partial"\nnotes = "checked with the team"\n')
        second = self.offline()
        self.assertEqual(second.returncode, 0, second.stderr)
        with open(self.out / "answers.csv", newline="", encoding="utf-8") as f:
            row = next(r for r in csv.DictReader(f) if r["Ref"] == "1.11")
        self.assertEqual((row["Answer"], row["Score"]), ("Partial", "0.5"))
        self.assertIn("checked with the team", row["Evidence / Notes"])


# END

if __name__ == "__main__":
    unittest.main()
