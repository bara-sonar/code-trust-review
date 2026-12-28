#!/usr/bin/env python3
"""Code Trust Review: collect from the SonarQube API, score, and write a dashboard.

  python3 review.py                  opens a setup page in your browser; everything is entered there

Headless (CI, scripts):
  python3 review.py --url https://sonarqube.example.com --customer "Acme"       (token from SONAR_TOKEN)
  python3 review.py --url https://sonarcloud.io --org my-org --customer "Acme"
  python3 review.py --customer "Acme" --offline     (re-score from saved data after editing advice.md or the optional answers.toml)
"""
import sys


def python_problem(version):
    """One plain sentence when this Python is too old, else None. Must run before any 3.11-only import."""
    if tuple(version[:2]) >= (3, 11):
        return None
    return (f"This tool needs Python 3.11 or newer; you have {version[0]}.{version[1]}. "
            "Install it from python.org, then run: python3 review.py")


if python_problem(sys.version_info):
    sys.exit(python_problem(sys.version_info))

import argparse  # noqa: E402  (the version check has to come first)
import json  # noqa: E402
import os  # noqa: E402
from pathlib import Path  # noqa: E402

from assess import ui  # noqa: E402
from assess.client import connect as open_connection, unreachable  # noqa: E402
from assess.pipeline import ADVICE, ROOT, folder_name, save_collection, save_data, write_report  # noqa: E402
from assess.report import headline  # noqa: E402


def parse_args(argv):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", help="SonarQube address (Server; without http(s):// https is tried first) or sonarcloud.io / sonarqube.us (Cloud)")
    ap.add_argument("--org", help="SonarQube Cloud organisation key (makes this a Cloud review)")
    ap.add_argument("--token", help="user token; defaults to the SONAR_TOKEN environment variable")
    ap.add_argument("--token-file", help="read the token from this file instead (keeps it out of shell history)")
    ap.add_argument("--customer", required=True, help="customer name; also names the output folder")
    ap.add_argument("--out", help="output folder (default: out/<customer>)")
    ap.add_argument("--sample", type=int, default=30, help="how many recently analysed projects get the per-project deep dive (default 30)")
    ap.add_argument("--developers", type=int, help="number of developers at the customer (scores 1.2)")
    ap.add_argument("--repos", type=int, help="number of repositories in their DevOps platform (scores 1.3)")
    ap.add_argument("--advice", default=str(ADVICE), help="advice text file (default: advice.md)")
    ap.add_argument("--offline", action="store_true", help="skip collection and reuse data.json from the output folder")
    ap.add_argument("--ca-file", help="extra CA or self-signed server certificate to trust (PEM)")
    return ap.parse_args(argv)


def connect(a):
    """An authenticated client from the command line, or exit with a message."""
    token = a.token or os.environ.get("SONAR_TOKEN")
    if a.token_file:
        token = Path(a.token_file).read_text(encoding="utf-8-sig").strip()
    if not a.url or not token:
        sys.exit("Need --url and a token (--token or SONAR_TOKEN).")
    try:
        client, answer = open_connection(a.url, token, org=a.org, ca_file=a.ca_file)
    except ValueError as e:
        sys.exit(str(e))
    except OSError as e:  # missing or malformed certificate file
        sys.exit(f"Could not load --ca-file {a.ca_file}: {e}")
    if answer != {"valid": True}:
        sys.exit(unreachable(client) or f"Could not authenticate against {client.url}: check the URL and token.")
    if client.tried_https:
        print("Note: https did not answer, so plain http is used: the token travels unencrypted.")
    return client


def headless(a):
    out = Path(a.out or ROOT / "out" / folder_name(a.customer))
    out.mkdir(parents=True, exist_ok=True)
    data_file = out / "data.json"
    if a.offline:
        if not data_file.exists():
            sys.exit(f"--offline needs {data_file}; run once without --offline first.")
        data = json.loads(data_file.read_text(encoding="utf-8"))
        if a.developers or a.repos:  # kept, so editing the report later scores with them too
            data["provided"] = {**(data.get("provided") or {}), **{k: v for k, v in (("developers", a.developers), ("repos", a.repos)) if v}}
            save_data(data, out)
    else:
        data = save_collection(connect(a), out, a.sample, log=lambda m: print("  " + m, flush=True),
                               provided={"developers": a.developers, "repos": a.repos}, customer=a.customer)
    try:
        summary = write_report(data, out, a.customer, a.advice, a.developers, a.repos)
    except ValueError as e:
        sys.exit(str(e))
    health = "" if summary["score"] is None else f" (health score {round(summary['score'] * 100)}%{', provisional' if summary['provisional'] else ''})"
    print(f"Code Trust Score {headline(summary)}{health} · level {summary['level']} · {summary['answered']} of {summary['total']} answered, {summary['unanswered']} still to answer")
    print(f"Dashboard: {out / 'report.html'}")


def main(argv=None):
    """No arguments: the browser UI. Any argument: the headless run."""
    argv = sys.argv[1:] if argv is None else argv
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if argv:
        headless(parse_args(argv))
    else:
        ui.serve()


if __name__ == "__main__":
    main()
