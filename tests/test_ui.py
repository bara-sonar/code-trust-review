"""The browser UI, driven in-process on an ephemeral port against the fake SonarQube."""
import contextlib
import csv
import http.client
import io
import json
import os
import re
import tempfile
import threading
import time
import tomllib
import unittest
import urllib.parse
import urllib.request
from pathlib import Path
from unittest import mock

from test_client import FakeSonar
from test_collect import cloud_routes, ok, server_routes

import review
from assess import ui
from assess.client import Client

TOKEN = "squ_SECRET0123456789abcdef"


class UICase(unittest.TestCase):
    def setUp(self):
        os.environ["NO_PROXY"] = os.environ["no_proxy"] = "127.0.0.1"
        self.fake = FakeSonar()
        self.addCleanup(self.fake.close)
        self.fake.routes = server_routes()
        self.fake.routes["api/authentication/validate"] = ok({"valid": True})
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "out"
        self.server = ui.make_server(port=0, root=self.root)
        threading.Thread(target=self.server.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(self.stop)
        self.bodies = []

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def request(self, method, path, body=None, secret=True, **headers):
        sent = {"Cookie": f"{self.server.cookie}={self.server.secret}"} if secret else {}
        if method == "POST":
            sent.update({"Origin": f"http://{self.server.host}", "Content-Type": "application/json"})
        sent.update(headers)
        con = http.client.HTTPConnection(self.server.host, timeout=10)
        self.addCleanup(con.close)
        con.request(method, path, body=body, headers=sent)
        r = con.getresponse()
        data = r.read()
        self.bodies.append(data + str(r.getheaders()).encode())
        return r, data

    def post(self, path, form, **kw):
        r, data = self.request("POST", path, json.dumps(form), **kw)
        return r.status, json.loads(data)

    def status(self):
        return json.loads(self.request("GET", "/api/status")[1])

    def form(self, **over):
        return {"product": "server", "url": self.fake.url, "token": TOKEN, "company": "Acme", **over}

    def finished(self):
        for _ in range(400):
            s = self.status()
            if s["state"] != "running":
                return s
            time.sleep(0.02)
        self.fail("the run did not finish")

    def saved_files(self):
        return [p for p in self.root.rglob("*") if p.is_file()]


class Access(UICase):
    def test_every_request_needs_the_session_secret(self):
        for method, path in (("GET", "/"), ("GET", "/api/status"), ("GET", "/report/report.html"), ("GET", "/?s=wrong"),
                             ("POST", "/api/run"), ("POST", "/api/check"), ("POST", "/api/finish")):
            r, _ = self.request(method, path, body="{}" if method == "POST" else None, secret=False)
            self.assertEqual(r.status, 403, path)
        self.assertEqual(self.request("GET", "/", secret=False, Cookie=f"{self.server.cookie}=nope")[0].status, 403)
        self.assertEqual(self.fake.requests, [])

    def test_the_opening_address_sets_a_strict_http_only_cookie(self):
        r, page = self.request("GET", f"/?s={self.server.secret}", secret=False)
        self.assertEqual(r.status, 200)
        cookie = r.getheader("Set-Cookie")
        for part in (self.server.secret, "HttpOnly", "SameSite=Strict"):
            self.assertIn(part, cookie)
        self.assertIn(b'type="password"', page)
        self.assertNotIn(b"http://cdn", page)

    def test_a_post_from_another_origin_or_host_is_refused(self):
        for headers in ({"Origin": "https://evil.example"}, {"Origin": "null"}, {"Host": "evil.example"}):
            self.assertEqual(self.post("/api/run", self.form(), **headers)[0], 403, headers)
        r, _ = self.request("POST", "/api/run", json.dumps(self.form()), Origin="")
        self.assertEqual(r.status, 403)
        self.assertEqual(self.request("GET", "/", Host="evil.example")[0].status, 403)
        self.assertEqual(self.fake.requests, [])

    def test_only_loopback_is_bound(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")

    def test_a_taken_port_falls_back_to_a_free_one(self):
        other = ui.make_server(port=self.server.server_address[1], root=self.root)
        self.addCleanup(other.server_close)
        self.assertNotEqual(other.server_address[1], self.server.server_address[1])

    def test_bad_bodies_are_refused(self):
        r, _ = self.request("POST", "/api/run", None, **{"Content-Length": str(ui.MAX_BODY + 1)})
        self.assertEqual(r.status, 413)
        for body in ("not json", "[1]"):
            self.assertEqual(self.request("POST", "/api/run", body)[0].status, 400, body)
        self.assertEqual(self.request("POST", "/api/run", "{}", **{"Content-Type": "text/plain"})[0].status, 400)


class Validation(UICase):
    def error(self, **over):
        status, body = self.post("/api/check", self.form(**over))
        self.assertEqual(status, 400, body)
        return body["error"]

    def test_inputs_are_validated_before_anything_is_sent(self):
        for url in ("ftp://x", "http://user:pw@host", "http://host/?a=1", "http://host:abc", ""):
            self.error(url=url)
        self.assertIn("server address", self.error(url="two words.example"))
        self.assertIn("organisation key", self.error(product="cloud", region="eu", org="../x"))
        self.assertIn("region", self.error(product="cloud", region="mars", org="acme"))
        for field in ("sample", "developers", "repos"):
            self.assertIn("whole number", self.error(**{field: "ten"}), field)
        self.assertIn("token", self.error(token="two words"))
        self.assertIn("certificate file was not found", self.error(ca_file="/no/such.pem"))
        self.assertEqual(self.fake.requests, [])

    def test_unreachable_server(self):
        self.assertIn("Could not reach", self.error(url="http://127.0.0.1:1"))

    def test_invalid_token(self):
        self.fake.routes["api/authentication/validate"] = ok({"valid": False})
        self.assertIn("token was not accepted", self.error())
        self.fake.routes["api/authentication/validate"] = (401, {})
        self.assertIn("token was not accepted", self.error())

    def test_wrong_path(self):
        del self.fake.routes["api/authentication/validate"]
        self.assertIn("HTTP 404", self.error())

    def test_certificate_problem(self):
        cause = ui.urllib.error.URLError(ui.ssl.SSLCertVerificationError("self signed"))
        self.assertIn("certificate is not trusted", ui.explain(cause, "https://x"))

    def test_a_token_without_admin_rights_warns_and_may_still_run(self):
        self.fake.routes["api/system/info"] = (403, {})
        status, body = self.post("/api/check", self.form())
        self.assertEqual(status, 200)
        self.assertIn("unanswered", body["warning"])
        self.assertEqual(self.post("/api/run", self.form())[0], 200)
        self.assertEqual(self.finished()["state"], "done")
        self.assertIn(b"unanswered", self.request("GET", "/report/report.html")[1])

    def test_an_admin_token_has_no_warning(self):
        self.assertEqual(self.post("/api/check", self.form()), (200, {"ok": True, "warning": None}))

    def test_a_failed_run_request_leaves_the_server_ready(self):
        self.assertEqual(self.post("/api/run", self.form(url="ftp://nope"))[0], 400)
        self.assertEqual(self.status()["state"], "idle")


class Running(UICase):
    def test_a_full_run_reaches_the_report_and_the_token_goes_nowhere(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            self.assertEqual(self.post("/api/check", self.form())[0], 200)
            self.assertEqual(self.post("/api/run", self.form())[0], 200)
            done = self.finished()
        self.assertEqual((done["state"], done["stage"], done["done"], done["total"]), ("done", len(ui.STAGES) - 1, 1, 1))
        self.assertEqual(done["folder"], str(self.root / "Acme"))
        self.assertEqual(sorted(p.name for p in self.saved_files()), ["answers.csv", "answers.toml", "data.json", "report.html"])
        r, served = self.request("GET", "/report/report.html")
        self.assertEqual(r.status, 200)
        self.assertIn(b"Run another review", served)
        saved = (self.root / "Acme" / "report.html").read_text(encoding="utf-8")
        self.assertNotIn("Run another review", saved)
        self.assertEqual(self.request("GET", "/report/data.json")[0].status, 200)
        self.assertEqual(self.fake.requests[-1][2]["Authorization"], f"Bearer {TOKEN}")  # it was really used
        for path in self.saved_files():
            self.assertNotIn(TOKEN.encode(), path.read_bytes(), path.name)
        for body in self.bodies:
            self.assertNotIn(TOKEN.encode(), body)
        self.assertNotIn(TOKEN, output.getvalue())
        self.assertIsNone(self.server.run.client.token)

    def test_nothing_outside_the_run_folder_is_served(self):
        self.assertEqual(self.request("GET", "/report/report.html")[0].status, 404)  # before any run
        self.post("/api/run", self.form())
        self.finished()
        outside = self.root / "other.txt"
        outside.write_text("private", encoding="utf-8")
        (self.root / "Acme" / "link").symlink_to(outside)
        for path in ("/report/../other.txt", "/report/%2e%2e/other.txt", "/report/..%2Fother.txt", f"/report/{outside}",
                     f"/report/{urllib.parse.quote(str(outside), safe='')}", "/report/link", "/report/%00",
                     "/report/", "/other.txt", "/../review.py"):
            r, data = self.request("GET", path)
            self.assertEqual(r.status, 404, path)
            self.assertNotIn(b"private", data)

    def test_company_defaults_to_the_host_and_cannot_leave_out(self):
        for company, folder in (("", "127.0.0.1"), ("../..", "_"), ("..", "customer")):
            self.assertEqual(self.post("/api/run", self.form(company=company, sample="0"))[0], 400)  # sample below 1
            self.assertEqual(self.post("/api/run", self.form(company=company))[0], 200)
            self.assertEqual(Path(self.finished()["folder"]), self.root / folder, company)

    def test_a_cloud_run_uses_the_organisation_key_as_the_name(self):
        self.fake.routes = cloud_routes()
        self.fake.routes["api/authentication/validate"] = ok({"valid": True})
        with mock.patch.dict(ui.REGIONS, {"us": self.fake.url}):
            status, body = self.post("/api/run", {"product": "cloud", "region": "us", "org": "acme", "token": TOKEN})
            self.assertEqual(status, 200, body)
            done = self.finished()
        self.assertEqual((done["state"], Path(done["folder"]).name), ("done", "acme"))

    def test_only_one_run_at_a_time(self):
        release = threading.Event()
        self.addCleanup(release.set)
        self.fake.routes["api/system/status"] = lambda q: release.wait(10) and ok({"version": "2025.1"})
        self.assertEqual(self.post("/api/run", self.form())[0], 200)
        status, body = self.post("/api/run", self.form())
        self.assertEqual(status, 409)
        self.assertIn("already running", body["error"])
        self.assertEqual(self.status()["state"], "running")
        release.set()
        self.assertEqual(self.finished()["state"], "done")

    def test_a_failure_during_the_run_is_reported_in_plain_words(self):
        with mock.patch.object(ui, "save_collection", side_effect=KeyError(TOKEN)):
            self.post("/api/run", self.form())
            done = self.finished()
        self.assertEqual(done["state"], "error")
        self.assertIn("stopped unexpectedly", done["message"])
        self.assertNotIn(TOKEN, json.dumps(done))

    def test_stopping_cancels_the_run_without_writing_partial_results(self):
        release = threading.Event()
        self.addCleanup(release.set)
        self.fake.routes["api/system/status"] = lambda q: release.wait(10) and ok({"version": "2025.1"})
        self.post("/api/run", self.form())
        self.server.run.stop()
        release.set()
        self.server.run.thread.join(10)
        self.assertFalse(self.server.run.thread.is_alive())
        self.assertEqual(self.saved_files(), [])

    def test_a_redirect_to_another_address_does_not_carry_the_token(self):
        other = FakeSonar()
        self.addCleanup(other.close)
        error = ui.urllib.error.HTTPError("u", 302, "Found", {"Location": other.url + "/x"}, None)
        self.assertIn(other.url, ui.explain(error, self.fake.url))
        redirect = Client(self.fake.url, TOKEN).opener
        handler = next(h for h in redirect.handlers if type(h).__name__ == "SameOriginRedirects")
        request = urllib.request.Request(self.fake.url + "/a")
        self.assertIsNone(handler.redirect_request(request, None, 302, "Found", {}, other.url + "/a"))
        self.assertIsNotNone(handler.redirect_request(request, None, 302, "Found", {}, self.fake.url + "/b"))


class BareAddresses(UICase):
    """The fake speaks plain http only, so https fails its TLS handshake there."""

    def bare(self):
        return self.fake.url.removeprefix("http://")

    def report(self):
        self.assertEqual(self.finished()["state"], "done")
        data = json.loads((self.root / "Acme" / "data.json").read_text(encoding="utf-8"))
        return data, (self.root / "Acme" / "report.html").read_text(encoding="utf-8")

    def test_https_is_tried_first_then_http_and_the_report_says_so(self):
        tried = []
        real = Client.get

        def get(client, path, *args, **kwargs):
            tried.append((client.url.split(":")[0], client.token is not None))
            return real(client, path, *args, **kwargs)

        with mock.patch.object(Client, "get", get):
            status, body = self.post("/api/check", self.form(url=self.bare() + "/"))
        self.assertEqual(status, 200, body)
        self.assertIn("unencrypted", body["warning"])
        self.assertEqual(tried[:3], [("https", True), ("http", False), ("http", True)])
        self.assertEqual(self.post("/api/run", self.form(url=self.bare()))[0], 200)
        data, page = self.report()
        self.assertEqual(data["url"], self.fake.url)
        self.assertEqual(data["transport"], {"scheme": "http", "tried_https": True})
        for text in ("Platform notes", "over plain http", "An https connection was tried first", "securing-behind-proxy"):
            self.assertIn(text, page)
        for path in self.saved_files():
            self.assertNotIn(TOKEN.encode(), path.read_bytes(), path.name)
        for body in self.bodies:
            self.assertNotIn(TOKEN.encode(), body)

    def test_an_explicit_scheme_is_respected(self):
        status, body = self.post("/api/check", self.form(url="https://" + self.bare()))
        self.assertEqual(status, 400)
        self.assertIn("start with http://", body["error"])
        self.assertEqual(self.fake.requests, [])
        self.assertEqual(self.post("/api/run", self.form())[0], 200)
        data, page = self.report()
        self.assertEqual(data["transport"], {"scheme": "http", "tried_https": False})
        self.assertIn("Platform notes", page)
        self.assertNotIn("An https connection was tried first", page)

    def test_the_token_is_not_sent_to_an_http_port_that_redirects(self):
        self.fake.routes["api/authentication/validate"] = (302, {})
        status, body = self.post("/api/check", self.form(url=self.bare()))
        self.assertEqual(status, 400, body)
        self.assertEqual([r[2].get("Authorization") for r in self.fake.requests], [None])

    def test_neither_https_nor_http(self):
        status, body = self.post("/api/check", self.form(url="127.0.0.1:1"))
        self.assertEqual(status, 400)
        self.assertIn("Could not reach 127.0.0.1:1 over https or http", body["error"])
        self.assertNotIn(TOKEN, body["error"])

    def test_an_untrusted_certificate_does_not_fall_back_to_http(self):
        cause = ui.urllib.error.URLError(ui.ssl.SSLCertVerificationError("self signed"))

        def get(self, path, *args, **kwargs):
            self.error = cause

        with mock.patch.object(Client, "get", get):
            used, answer = ui.connect("sonar.example.test", TOKEN)
        self.assertEqual((used.url, used.tried_https, answer), ("https://sonar.example.test", False, None))


class AdditionalDetails(UICase):
    def rows(self):
        self.assertEqual(self.finished()["state"], "done")
        with open(self.root / "Acme" / "answers.csv", newline="", encoding="utf-8") as f:
            return {r["Ref"]: r for r in csv.DictReader(f)}

    def card(self, ref):
        page = (self.root / "Acme" / "report.html").read_text(encoding="utf-8")
        section = page[page.index("<section id='discuss'>"):page.index("<section id='tables'>")]
        return f"<span class='ref'>{ref}</span>" in section

    def test_the_setup_page_offers_every_question_the_api_cannot_answer(self):
        page = self.request("GET", "/")[1].decode()
        refs = [q[0] for q in ui.NO_SIGNAL]
        self.assertEqual(refs, ["2.8", "7.2", "7.3", "7.4", "7.6", "8.2", "8.3", "8.4"])
        self.assertEqual(re.findall(r'data-q="([\d.]+)"', page)[:len(refs)], refs)
        for text in ("What a Yes looks like: Each plugin has a known installer", "Additional details", "Projects to examine in depth (default 30)", "<summary>Performance</summary>"):
            self.assertIn(text, page)
        self.assertNotIn("<summary>Advanced</summary>", page)

    def test_provided_answers_are_scored_and_blank_ones_stay_still_to_answer(self):
        answers = {"7.4": {"answer": "Yes", "notes": "pilot <next> quarter"}, "8.4": {"answer": "N/A"},
                   "8.3": {"answer": "Partial", "notes": "AppSec"}, "8.2": {"notes": "ask later"}}
        self.assertEqual(self.post("/api/run", self.form(answers=answers, developers="10", repos="4"))[0], 200)
        rows = self.rows()
        self.assertEqual((rows["7.4"]["Answer"], rows["7.4"]["Score"]), ("Yes", "1"))
        self.assertIn("pilot <next> quarter", rows["7.4"]["Evidence / Notes"])
        self.assertEqual((rows["8.4"]["Answer"], rows["8.4"]["Score"]), ("N/A", ""))
        self.assertEqual((rows["8.3"]["Answer"], rows["8.3"]["Score"]), ("Partial", "0.5"))
        self.assertEqual(rows["8.2"]["Answer"], "")
        self.assertEqual([self.card(r) for r in ("7.4", "8.4", "8.3", "8.2")], [False, False, False, True])
        page = (self.root / "Acme" / "report.html").read_text(encoding="utf-8")
        self.assertIn("pilot &lt;next&gt; quarter", page)
        findings = json.loads(re.search(r"id='results'>(.*?)</script>", page, re.S).group(1))["findings"]
        scores = {f["ref"]: (f["status"], f["score"], f["source"]) for f in findings}
        self.assertEqual((scores["7.4"], scores["8.2"][:2]), (("scored", 1.0, "provided"), ("unanswered", None)))
        saved = json.loads((self.root / "Acme" / "data.json").read_text(encoding="utf-8"))["provided"]
        self.assertEqual(saved, {"developers": 10, "repos": 4})
        kept = tomllib.loads((self.root / "Acme" / "answers.toml").read_text(encoding="utf-8"))
        self.assertEqual((kept["7.4"]["answer"], kept["8.3"]["answer"], kept["8.3"]["source"]), ("Yes", "Partial", "provided"))
        self.assertIn("developers you gave", rows["1.2"]["Evidence / Notes"])

    def test_no_command_line_flags_appear_in_the_report(self):
        self.assertEqual(self.post("/api/run", self.form())[0], 200)
        self.rows()
        page = (self.root / "Acme" / "report.html").read_text(encoding="utf-8")
        self.assertIsNone(re.search(r"--(developers|repos|sample|offline)", page))

    def test_invalid_values_are_rejected_before_anything_is_sent(self):
        for answers in ([1], {"1.1": {"answer": "Yes"}}, {"7.4": "Yes"}, {"7.4": {"answer": "Maybe"}}, {"7.4": {"score": 1}},
                        {"7.2": {"answer": "Copilot"}}, {"7.4": {"notes": "x" * 501}}, {"7.2": {"answer": 5}},
                        {"7.2": {"notes": chr(0xD800)}}, {"7.2": {"answer": TOKEN}}, {"7.4": {"notes": TOKEN}}):
            status, body = self.post("/api/run", self.form(answers=answers))
            self.assertEqual(status, 400, answers)
            self.assertNotIn(TOKEN, body["error"])
        self.assertEqual(self.fake.requests, [])
        self.assertEqual(self.saved_files(), [])

    def test_the_longest_form_fits_in_the_body_limit(self):
        answers = {q[0]: {"answer": "Partial", "notes": "\U0001F600" * 500} for q in ui.NO_SIGNAL}
        body = json.dumps(self.form(answers=answers), ensure_ascii=False).encode()
        self.assertLess(len(body), ui.MAX_BODY)


class EditingTheReport(UICase):
    def setUp(self):
        super().setUp()
        self.assertEqual(self.post("/api/run", self.form())[0], 200)
        self.assertEqual(self.finished()["state"], "done")
        self.out = self.root / "Acme"
        self.fake.requests.clear()

    def edit(self, ref, **fields):
        status, body = self.post("/api/edit", {"folder": "Acme", "ref": ref, **fields})
        self.assertEqual(status, 200, body)
        return body["message"]

    def served(self):
        return self.request("GET", "/report/report.html")[1].decode()

    def results(self):
        page = (self.out / "report.html").read_text(encoding="utf-8")
        results = json.loads(re.search(r"id='results'>(.*?)</script>", page, re.S).group(1))
        return results["summary"], {f["ref"]: f for f in results["findings"]}

    def toml(self):
        return tomllib.loads((self.out / "answers.toml").read_text(encoding="utf-8"))

    def test_only_the_served_copy_has_the_controls(self):
        served, saved = self.served(), (self.out / "report.html").read_text(encoding="utf-8")
        for text in ("<form class='edit'", "Correct this answer", "/api/edit", "name='count'"):
            self.assertIn(text, served)
            self.assertNotIn(text, saved)
        self.assertNotIn("<select name='answer'", saved)  # table filters also use <select>
        self.assertIn("choose Open a previous review", saved)
        self.assertNotIn("choose Open a previous review", served)

    def test_an_edit_is_saved_changes_score_and_level_and_can_be_reset(self):
        before, rows = self.results()
        automatic = rows["1.7"]["answer"], rows["1.7"]["source"]
        for ref in ("1.4", "1.7", "1.9"):
            message = self.edit(ref, answer="Yes", notes='Enforced in "CI"\nsince May')
        after, rows = self.results()
        self.assertEqual((after["level"], rows["1.7"]["source"], rows["1.7"]["answer"]), (5, "provided", "Yes"))
        self.assertGreater(after["score"], before["score"])
        self.assertIn("Updated: score", message)
        self.assertEqual(self.toml()["1.7"], {"answer": "Yes", "notes": 'Enforced in "CI"\nsince May', "source": "provided"})
        self.assertIn("Reset to automatic", self.served())
        for ref in ("1.4", "1.7", "1.9"):
            self.edit(ref, reset=True)
        again, rows = self.results()
        self.assertEqual((again["level"], again["score"], (rows["1.7"]["answer"], rows["1.7"]["source"])),
                         (before["level"], before["score"], automatic))
        self.assertEqual(self.toml(), {})
        self.assertEqual(self.fake.requests, [])

    def test_answering_a_discussion_item_moves_it_into_the_findings(self):
        self.assertEqual(self.results()[1]["7.4"]["status"], "unanswered")
        self.edit("7.4", answer="No", notes="")
        self.edit("8.3", answer="", notes="AppSec <b>")
        rows = self.results()[1]
        self.assertEqual((rows["7.4"]["status"], rows["8.3"]["status"], rows["8.3"]["score"]), ("scored", "unanswered", None))
        page = self.served()
        discuss = page[page.index("<section id='discuss'>"):page.index("<section id='tables'>")]
        self.assertNotIn("id='q-7.4'", discuss)
        self.assertIn("id='q-7.4'", page)
        self.assertIn("value='AppSec &lt;b&gt;'", page)
        self.assertIn("AppSec", (self.out / "answers.csv").read_text(encoding="utf-8"))
        self.assertEqual(self.fake.requests, [])

    def test_developers_and_repositories_can_be_added_in_the_report(self):
        self.edit("1.3", answer="", notes="", count="4")
        self.assertIn("repositories you gave", self.results()[1]["1.3"]["evidence"])
        self.edit("1.3", reset=True)
        self.assertNotIn("repositories you gave", self.results()[1]["1.3"]["evidence"])

    def test_edits_need_the_session_and_origin_and_valid_values(self):
        saved = (self.out / "answers.toml").read_bytes()
        good = {"folder": "Acme", "ref": "1.7", "answer": "Yes"}
        self.assertEqual(self.post("/api/edit", good, secret=False)[0], 403)
        self.assertEqual(self.post("/api/edit", good, Origin="https://evil.example")[0], 403)
        for bad in ({"ref": "9.9"}, {"ref": ["1.7"]}, {"answer": "Maybe"}, {"folder": "../Acme"}, {"notes": "x" * 501},
                    {"ref": "1.2", "count": "many"}):
            self.assertEqual(self.post("/api/edit", {**good, **bad})[0], 400, bad)
        self.assertEqual((self.out / "answers.toml").read_bytes(), saved)

    def test_a_broken_answers_file_is_reported_and_left_alone(self):
        (self.out / "answers.toml").write_text("[oops", encoding="utf-8")
        status, body = self.post("/api/edit", {"folder": "Acme", "ref": "1.7", "answer": "Yes"})
        self.assertEqual(status, 400)
        self.assertIn("answers.toml", body["error"])
        self.assertEqual((self.out / "answers.toml").read_text(encoding="utf-8"), "[oops")

    def test_a_previous_review_opens_without_a_token_or_a_call(self):
        second = ui.make_server(port=0, root=self.root)
        threading.Thread(target=second.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(second.server_close)
        self.addCleanup(second.shutdown)
        self.server, first = second, self.server
        self.addCleanup(setattr, self, "server", first)
        self.assertEqual(json.loads(self.request("GET", "/api/reviews")[1]), {"reviews": ["Acme"]})
        self.assertEqual(self.request("GET", "/report/report.html")[0].status, 404)
        self.assertEqual(self.post("/api/open", {"folder": "Acme"}), (200, {"ok": True}))
        self.assertIn("<title>Code Trust Review – Acme</title>", self.served())
        self.edit("7.4", answer="Yes")
        self.assertEqual(self.results()[1]["7.4"]["answer"], "Yes")
        self.assertEqual(self.fake.requests, [])

    def test_opening_rejects_anything_but_a_listed_folder(self):
        outside = self.root.parent / "elsewhere"
        outside.mkdir()
        (outside / "data.json").write_text("{}", encoding="utf-8")
        (self.root / "link").symlink_to(outside)
        (self.root / "broken").mkdir()
        (self.root / "broken" / "data.json").write_text("not json", encoding="utf-8")
        for name in ("..", "../elsewhere", str(outside), "link", "Acme/..", "", None, ["Acme"], "broken"):
            self.assertEqual(self.post("/api/open", {"folder": name})[0], 400, name)
        self.assertNotIn("link", json.loads(self.request("GET", "/api/reviews")[1])["reviews"])
        self.assertEqual(self.status()["folder"], str(self.out))
        self.assertEqual(self.post("/api/open", {"folder": "Acme"}, secret=False)[0], 403)


class Launch(unittest.TestCase):
    def test_no_arguments_starts_the_ui_and_finish_stops_it(self):
        opened, got = threading.Event(), []
        output = io.StringIO()

        def browser(url):
            got.append(url)
            opened.set()

        with mock.patch.object(ui.webbrowser, "open", browser), contextlib.redirect_stdout(output):
            thread = threading.Thread(target=review.main, args=([],), daemon=True)
            thread.start()
            self.assertTrue(opened.wait(10))
            url = urllib.parse.urlsplit(got[0])
            secret = url.query.removeprefix("s=")
            con = http.client.HTTPConnection(url.netloc, timeout=10)
            self.addCleanup(con.close)
            con.request("POST", "/api/finish", "{}", {"Origin": f"http://{url.netloc}", "Content-Type": "application/json",
                                                      "Cookie": f"review_{url.port}={secret}"})
            self.assertEqual(con.getresponse().status, 200)
            thread.join(10)
        self.assertFalse(thread.is_alive())
        self.assertEqual(url.hostname, "127.0.0.1")
        self.assertEqual(len(output.getvalue().splitlines()), 1)
        self.assertIn(got[0], output.getvalue())
        self.assertIn("Press Ctrl+C to stop", output.getvalue())

    def test_ctrl_c_stops_without_a_traceback(self):
        with mock.patch.object(ui.webbrowser, "open"), contextlib.redirect_stdout(io.StringIO()), \
                mock.patch.object(ui.UIServer, "serve_forever", side_effect=KeyboardInterrupt):
            review.main([])


class OldPython(unittest.TestCase):
    def test_an_old_python_gets_one_plain_sentence(self):
        self.assertEqual(review.python_problem((3, 9, 6)),
                         "This tool needs Python 3.11 or newer; you have 3.9. Install it from python.org, then run: python3 review.py")
        self.assertIsNone(review.python_problem((3, 11, 0)))

    def test_the_check_comes_before_every_other_import(self):
        source = Path(review.__file__).read_text(encoding="utf-8")
        head = source[:source.index("if python_problem(sys.version_info):")]
        self.assertEqual([line for line in head.splitlines() if line.startswith(("import ", "from "))], ["import sys"])


if __name__ == "__main__":
    unittest.main()
