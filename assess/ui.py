"""The browser UI behind `python3 review.py`: a server on 127.0.0.1 only, for one person on this computer.

The token is held in memory for the length of a run. It is never written, logged or sent back to the page.
"""
import html
import json
import re
import secrets
import ssl
import sys
import threading
import urllib.error
import urllib.parse
import webbrowser
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from .checks import NO_SIGNAL, QUESTIONS
from .client import Cancelled, connect, parse_address, unreachable
from .pipeline import (ADVICE, ROOT, build_report, folder_name, load_overrides, merge_answers, save_collection, save_data,
                       save_overrides, write_report)
from .ui_page import SETUP_PAGE, report_bar

PORT = 8765
MAX_BODY = 64 * 1024  # ten optional answers with notes, at up to 4 bytes a character, plus the rest
REGIONS = {"eu": "https://sonarcloud.io", "us": "https://sonarqube.us"}
ORG_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,254}")
TOKEN = re.compile(r"[\x21-\x7e]{1,512}")
CHECK_TIMEOUT = 15
CHOICES = ("Yes", "Partial", "No", "N/A")
TEXT_LIMIT, NOTE_LIMIT = 300, 500
FLAGS = {q[0]: q[4].split() for q in QUESTIONS}
COUNTS = {"1.2": ("developers", "Number of developers"), "1.3": ("repos", "Number of repositories")}
# (start of the collect() log message, label shown on the progress screen)
STAGES = [("instance", "Instance"), ("permissions", "Permissions"), ("projects", "Projects"),
          ("quality gates", "Quality gates"), ("quality profiles", "Quality profiles"),
          ("portfolios", "Portfolios and applications"), ("deep-dive", "Per-project deep dive"), ("report", "Writing the report")]
TYPES = {".html": "text/html", ".csv": "text/csv", ".json": "application/json", ".toml": "text/plain"}
PAGE_POLICY = ("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; "
               "form-action 'none'; base-uri 'none'; frame-ancestors 'none'")


class Problem(Exception):
    """Something the person can fix; the message is shown on the page."""


def text_field(form, name, limit=2000):
    value = form.get(name)
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > limit:
        raise Problem(f"The value for {name} is not valid.")
    return value.strip()


def number_field(form, name, label, default=None, lowest=1, highest=10_000_000):
    value = str(form.get(name) if form.get(name) is not None else "").strip()
    if not value:
        return default
    if not re.fullmatch(r"[0-9]{1,9}", value) or not lowest <= int(value) <= highest:
        raise Problem(f"{label} must be a whole number from {lowest} to {highest}.")
    return int(value)


def server_url(form):
    """The address as typed (scheme optional), checked."""
    try:
        return parse_address(text_field(form, "url"))[1]
    except ValueError as e:
        raise Problem(str(e)) from None


def answer_entry(ref, entry):
    """One answers.toml block from {"answer": ..., "notes": ...} typed on a page; empty when both are blank."""
    if not isinstance(entry, dict) or not set(entry) <= {"answer", "notes"}:
        raise Problem(f"The answer to {ref} is not valid.")
    clean = {}
    for key, limit in (("answer", TEXT_LIMIT), ("notes", NOTE_LIMIT)):
        value = entry.get(key, "")
        if not isinstance(value, str) or len(value) > limit or any("\ud800" <= c <= "\udfff" for c in value):
            raise Problem(f"The {'answer' if key == 'answer' else 'note'} to {ref} is not valid (at most {limit} characters).")
        if value.strip():
            clean[key] = value.strip()
    if "answer" in clean:
        if "T" in FLAGS[ref]:
            clean = {"text" if k == "answer" else k: v for k, v in clean.items()}
        elif clean["answer"] not in CHOICES:
            raise Problem(f"The answer to {ref} must be Yes, Partial, No, N/A or blank.")
    return {**clean, "source": "provided"} if clean else {}


def extra_answers(form):
    """The optional answers under Additional details: {ref: answers.toml block}."""
    given = form.get("answers") or {}
    if not isinstance(given, dict) or not set(given) <= {q[0] for q in NO_SIGNAL}:
        raise Problem("The additional answers are not valid.")
    entries = {ref: answer_entry(ref, entry) for ref, entry in given.items()}
    return {ref: entry for ref, entry in entries.items() if entry}


def ca_path(form):
    path = text_field(form, "ca_file").strip("\"'")
    if not path:
        return None
    if not Path(path).expanduser().is_file():
        raise Problem("The certificate file was not found. Enter the full path to a PEM file.")
    return str(Path(path).expanduser())


def read_form(form):
    """Validate everything typed into the setup screen."""
    token = text_field(form, "token", 600)
    if not TOKEN.fullmatch(token):
        raise Problem("Paste your token (letters, numbers and symbols, with no spaces).")
    org = None
    if form.get("product") == "cloud":
        url = REGIONS.get(text_field(form, "region"))
        org = text_field(form, "org")
        if not url or not ORG_KEY.fullmatch(org):
            raise Problem("Choose a region and enter your organisation key (letters, numbers, '-', '_' or '.').")
    elif form.get("product") == "server":
        url = server_url(form)
    else:
        raise Problem("Choose Server or Cloud.")
    company = text_field(form, "company", 100) or org or urllib.parse.urlsplit(url if "://" in url else "//" + url).hostname
    answers = extra_answers(form)
    typed = [url, org or "", company] + [value for entry in answers.values() for value in entry.values()]
    if any(token in value for value in typed):
        raise Problem("The token is also in another field. Put it in the token field only.")
    return {"token": token, "url": url, "org": org, "company": company, "ca_file": ca_path(form),
            "answers": answers,
            "sample": number_field(form, "sample", "Projects to examine in depth", default=30, highest=1000),
            "developers": number_field(form, "developers", "Number of developers"),
            "repos": number_field(form, "repos", "Number of repositories")}


def explain(error, url):
    """Plain words for why the first request failed (url: the address that was actually used)."""
    if isinstance(error, urllib.error.HTTPError):
        if error.code in (401, 403):
            return "The token was not accepted. Create a new user token and paste it again."
        if 300 <= error.code < 400:
            target = urllib.parse.urlsplit(error.headers.get("Location", ""))
            return (f"{url} redirects to {target.scheme}://{target.netloc}. Enter that address instead. "
                    "(The token is not sent on to another address.)")
        return f"{url} answered with HTTP {error.code}. Check the URL: it is the address of the SonarQube home page, including any path."
    reason = getattr(error, "reason", error)
    if isinstance(reason, ssl.SSLCertVerificationError):
        return ("The server's certificate is not trusted by this computer. If it is self-signed or from a private CA, "
                "add the certificate file under 'Self-signed certificate' below the server address.")
    if isinstance(reason, ssl.SSLError):
        return "A secure connection could not be set up. Check whether the address should start with http:// instead."
    return f"Could not reach {url}. Check the address, and that this computer can open it (VPN, proxy)."


def check_connection(form):
    """(client ready to collect, warning or None). Raises Problem with a message for the page."""
    try:
        client, answer = connect(form["url"], form["token"], org=form["org"], ca_file=form["ca_file"], timeout=CHECK_TIMEOUT)
    except OSError:
        raise Problem("The certificate file could not be read as a PEM certificate.") from None
    except ValueError:
        raise Problem("That URL is not valid.") from None
    if answer is None:
        raise Problem(unreachable(client) or explain(client.error, client.url))
    if not isinstance(answer, dict) or "valid" not in answer:
        raise Problem("That address answered, but not like SonarQube. Check the URL.")
    if answer["valid"] is not True:
        raise Problem("The token was not accepted. Create a new user token and paste it again.")
    if form["org"]:
        found = client.get("api/organizations/search", organizations=form["org"])
        if found is not None and not found.get("organizations"):
            raise Problem("No organisation with that key in this region. Check the key and the region.")
        admin, right = "api/permissions/search_templates", "organisation admin"
    else:
        admin, right = "api/system/info", "Administer System"
    warning = None
    if client.get(admin) is None:
        warning = (f"The token works but does not have {right} rights, so some questions will be unanswered. "
                   "You can still run the review.")
    if client.tried_https:
        plain = "https did not answer, so plain http is used: the token travels unencrypted."
        warning = f"{plain} {warning}" if warning else plain
    client.calls.clear()  # the check is not part of the review's API usage
    return client, warning


def change_text(before, after):
    old, new = ("n/a" if s["score"] is None else f"{round(s['score'] * 100)}%" for s in (before, after))
    text = f"Updated: score {old} → {new}" if old != new else f"Updated: score unchanged at {new}"
    if before["level"] != after["level"]:
        text += f", maturity level {before['level']} → {after['level']}"
    return text


class Run:
    """The single review run of this server, and what the progress screen shows about it."""

    def __init__(self, root, advice):
        self.root, self.advice = root, advice
        self.lock = threading.Lock()
        self.editing = threading.Lock()  # one change to the saved files at a time
        self.client, self.out, self.thread = None, None, None
        self.status = {"state": "idle"}

    def update(self, **fields):
        with self.lock:
            self.status = {**self.status, **fields}

    def snapshot(self):
        with self.lock:
            return {**self.status, "stages": [label for _prefix, label in STAGES]}

    def reserve(self):
        with self.lock:
            if self.status["state"] == "running":
                return False
            self.previous = self.status
            self.status = {"state": "running", "stage": 0}
            return True

    def start(self, raw):
        """Check the connection, then collect on a background thread. Returns the warning, if any."""
        try:
            form = read_form(raw)
            client, warning = check_connection(form)
            out = self.root / folder_name(form["company"])
            try:
                out.mkdir(parents=True, exist_ok=True)
            except OSError:
                raise Problem("The output folder could not be created. Try a shorter company name.") from None
        except Exception:
            self.update(**self.previous)
            raise
        client.timeout = 60
        self.client, self.out = client, out
        self.update(folder=str(out), warning=warning)
        self.thread = threading.Thread(target=self.work, args=(client, out, form), daemon=True)
        self.thread.start()
        return warning

    def saved_reviews(self):
        """Folders of earlier runs under the output folder, newest first: the only ones that can be opened."""
        found = []
        root = self.root.resolve()
        for folder in (self.root.iterdir() if self.root.is_dir() else ()):
            data = folder / "data.json"
            if folder.resolve().parent == root and data.is_file() and data.resolve().parent == folder.resolve():
                found.append((data.stat().st_mtime, folder.name))
        return [name for _time, name in sorted(found, reverse=True)]

    def load(self, out):
        """(data, customer) of a saved run."""
        try:
            data = json.loads((out / "data.json").read_text(encoding="utf-8"))
            return data, data.get("customer") or out.name
        except (OSError, ValueError, AttributeError):
            raise Problem("The saved data of this review could not be read.") from None

    def page(self):
        """The report of the open review, with the answer controls."""
        data, customer = self.load(self.out)
        return build_report(data, self.out, customer, self.advice, editable=True)[0]

    def open(self, name):
        """Show a saved run: no token and no call to SonarQube."""
        if name not in self.saved_reviews():
            raise Problem("That review was not found.")
        if not self.reserve():
            raise Problem("A review is running. Wait for it to finish.")
        previous = self.out
        try:
            self.out = self.root / name
            self.page()  # fail here, with a message, rather than on the report page
        except Exception as e:
            self.out = previous
            self.update(**self.previous)
            raise Problem(str(e) if isinstance(e, (Problem, ValueError)) else "That review could not be opened.") from None
        with self.lock:
            self.status = {"state": "done", "folder": str(self.out)}

    def edit(self, form):
        """Save one answer from the report and score the saved data again. Returns what changed, for the page."""
        with self.editing:
            if self.snapshot()["state"] != "done" or form.get("folder") != self.out.name:
                raise Problem("This page is out of date. Open the review again.")
            ref = form.get("ref")
            if not isinstance(ref, str) or ref not in FLAGS:
                raise Problem("Unknown question.")
            reset = form.get("reset") is True
            entry = {} if reset else answer_entry(ref, {k: form[k] for k in ("answer", "notes") if k in form})
            data, customer = self.load(self.out)
            counted = None
            if ref in COUNTS and (reset or "count" in form):
                key, label = COUNTS[ref]
                counted = key, None if reset else number_field(form, "count", label)
            try:
                before = build_report(data, self.out, customer, self.advice)[2]
                overrides = load_overrides(self.out)
                overrides.pop(ref, None)
                if entry:
                    overrides[ref] = entry
                if counted:
                    data["provided"] = {**(data.get("provided") or {}), counted[0]: counted[1]}
                    save_data(data, self.out)
                save_overrides(self.out, overrides)
                after = write_report(data, self.out, customer, self.advice)
            except ValueError as e:
                raise Problem(str(e)) from None
            return change_text(before, after)

    def log(self, message):
        for i, (prefix, _label) in enumerate(STAGES):
            if message.startswith(prefix):
                self.update(stage=i)

    def work(self, client, out, form):
        try:
            data = save_collection(client, out, form["sample"], self.log,
                                   progress=lambda done, total: self.update(done=done, total=total),
                                   provided={k: form[k] for k in ("developers", "repos")}, customer=form["company"])
            self.log("report")
            with self.editing:
                merge_answers(out, form["answers"])
                write_report(data, out, form["company"], self.advice)
            self.update(state="done")
        except Cancelled:
            pass
        except ValueError as e:  # a bad answers.toml in the output folder
            self.update(state="error", message=str(e).replace(client.token, "***"))
        except Exception as e:  # keep the server alive; the type alone cannot contain the token
            self.update(state="error", message=f"The review stopped unexpectedly ({type(e).__name__}). Check the connection and run it again.")
        finally:
            client.token = None

    def stop(self):
        if self.client:
            self.client.cancelled = True


class UIServer(ThreadingHTTPServer):
    allow_reuse_address = sys.platform != "win32"  # on Windows reuse would let two programs share a port

    def __init__(self, port, root, advice):
        super().__init__(("127.0.0.1", port), Handler)
        self.secret = secrets.token_urlsafe(32)
        self.host = f"127.0.0.1:{self.server_address[1]}"
        self.cookie = f"review_{self.server_address[1]}"
        self.url = f"http://{self.host}/?s={self.secret}"
        self.run = Run(root, advice)

    def handle_error(self, request, client_address):
        pass  # a browser closing a connection is not worth a traceback in the terminal


class Handler(BaseHTTPRequestHandler):
    timeout = 30

    def log_message(self, *args):
        pass  # request lines carry the session secret

    def send(self, status, body, kind="application/json", headers=()):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        for name, value in (("Content-Type", f"{kind}; charset=utf-8"), ("Content-Length", str(len(raw))),
                            ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"),
                            ("Referrer-Policy", "same-origin"), ("X-Frame-Options", "DENY"), *headers):
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(raw)

    def is_secret(self, value):
        return secrets.compare_digest(value.encode("utf-8", "replace"), self.server.secret.encode())

    def has_cookie(self):
        try:
            found = SimpleCookie(self.headers.get("Cookie", "")).get(self.server.cookie)
        except CookieError:
            return False
        return bool(found) and self.is_secret(found.value)

    def refuse(self):
        self.send(403, {"error": "Not allowed. Open the address printed in the terminal."})

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        opened = self.is_secret(dict(urllib.parse.parse_qsl(url.query)).get("s", ""))
        if self.headers.get("Host") != self.server.host or not (opened or self.has_cookie()):
            return self.refuse()
        if url.path == "/":
            cookie = f"{self.server.cookie}={self.server.secret}; HttpOnly; SameSite=Strict; Path=/"
            return self.send(200, SETUP_PAGE.encode(), "text/html",
                             [("Set-Cookie", cookie), ("Content-Security-Policy", PAGE_POLICY)])
        if url.path == "/api/status":
            return self.send(200, self.server.run.snapshot())
        if url.path == "/api/reviews":
            return self.send(200, {"reviews": self.server.run.saved_reviews()})
        if url.path.startswith("/report/"):
            return self.send_output(urllib.parse.unquote(url.path[len("/report/"):]))
        return self.send(404, {"error": "Not found."})

    def send_output(self, name):
        """A file from this run's output folder, and nothing outside it."""
        status, out = self.server.run.snapshot(), self.server.run.out
        if status["state"] != "done" or not name or "\0" in name:
            return self.send(404, {"error": "Not found."})
        folder = out.resolve()
        path = (folder / name).resolve()
        if not path.is_relative_to(folder) or not path.is_file():
            return self.send(404, {"error": "Not found."})
        if name != "report.html":
            return self.send(200, path.read_bytes(), TYPES.get(path.suffix, "application/octet-stream"))
        # Built on the way out: the controls and the bar are never in the saved report, which stays standalone.
        try:
            page = self.server.run.page()
        except (Problem, ValueError) as e:
            return self.send(500, {"error": str(e)})
        bar = report_bar(html.escape(status["folder"]), html.escape(status.get("warning") or ""))
        body = page.replace("<body><main>", "<body><main>" + bar, 1).encode()
        return self.send(200, body, "text/html", [("Content-Security-Policy", PAGE_POLICY)])

    def do_POST(self):
        length = self.headers.get("Content-Length", "")
        length = int(length) if re.fullmatch(r"[0-9]{1,9}", length) else -1
        raw = self.rfile.read(length) if 0 <= length <= MAX_BODY else b""  # read before answering, so the reply arrives
        if (self.headers.get("Host") != self.server.host or self.headers.get("Origin") != f"http://{self.server.host}"
                or not self.has_cookie()):
            return self.refuse()
        if not 0 <= length <= MAX_BODY:
            return self.send(413, {"error": "Request too large."})
        try:
            form = json.loads(raw)
        except (ValueError, RecursionError):
            form = None
        if not isinstance(form, dict) or self.headers.get_content_type() != "application/json":
            return self.send(400, {"error": "Invalid request."})
        route = {"/api/check": self.check, "/api/run": self.start_run, "/api/open": self.open_review,
                 "/api/edit": self.edit_answer, "/api/finish": self.finish}.get(self.path)
        if not route:
            return self.send(404, {"error": "Not found."})
        try:
            route(form)
        except Problem as e:
            self.send(400, {"error": str(e)})

    def check(self, form):
        _client, warning = check_connection(read_form(form))
        self.send(200, {"ok": True, "warning": warning})

    def start_run(self, form):
        if not self.server.run.reserve():
            return self.send(409, {"error": "A review is already running. Wait for it to finish.", "running": True})
        self.send(200, {"ok": True, "warning": self.server.run.start(form)})

    def open_review(self, form):
        self.server.run.open(form.get("folder"))
        self.send(200, {"ok": True})

    def edit_answer(self, form):
        self.send(200, {"ok": True, "message": self.server.run.edit(form)})

    def finish(self, _form):
        self.send(200, {"ok": True})
        threading.Thread(target=self.server.shutdown, daemon=True).start()


def make_server(port=PORT, root=ROOT / "out", advice=ADVICE):
    """Bind the preferred port, or any free one when it is taken."""
    try:
        return UIServer(port, root, advice)
    except OSError:
        return UIServer(0, root, advice)


def serve(server=None):
    """Open the browser and serve until Ctrl+C or the Finish button."""
    server = server or make_server()
    print(f"Code Trust Review: open {server.url} (it should open by itself). Press Ctrl+C to stop", flush=True)
    threading.Thread(target=webbrowser.open, args=(server.url,), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        server.run.stop()
        server.server_close()
