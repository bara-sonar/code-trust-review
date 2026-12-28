#!/usr/bin/env python3
"""SonarQube Platform Assessment: collect from the SonarQube API, score, and write a dashboard.

  python review.py --url https://sonarqube.example.com --customer "Acme"        (token from SONAR_TOKEN)
  python review.py --url https://sonarcloud.io --org my-org --customer "Acme"
  python review.py --customer "Acme" --offline      (re-score from saved data after editing answers.toml / advice.md)
"""
import argparse
import csv
import json
import os
import re
import sys
import tomllib
from pathlib import Path

from assess.checks import QUESTIONS, Review, basics
from assess.client import Client
from assess.collect import collect
from assess.report import build_rows, load_advice, render, summarise

HERE = Path(__file__).resolve().parent


def write_answers_template(path, auto):
    lines = ["# Answers gathered with the team. Fill in answer = \"Yes\" | \"Partial\" | \"No\" | \"N/A\" and optional notes,",
             "# then re-run with --offline. An answer here always overrides the automated one.", ""]
    for ref, _domain, _sub, question, flags in QUESTIONS:
        answer, evidence = auto.get(ref, (None, ""))
        if answer:
            continue
        lines += [f"# {question}" + ("  (reverse-scored)" if "R" in flags.split() else "")]
        if evidence:
            lines.append(f"# Seen by the tool: {evidence}")
        lines += [f'["{ref}"]', 'answer = ""', 'notes = ""', ""]
    lines += ["# To override an automated answer, add a block for it, e.g.", '# ["2.6"]', '# answer = "Yes"', '# notes = "Convention is <team>_<repo>; outliers are legacy."', ""]
    path.write_text("\n".join(lines), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", help="SonarQube base URL (Server) or https://sonarcloud.io / https://sonarqube.us (Cloud)")
    ap.add_argument("--org", help="SonarQube Cloud organisation key (makes this a Cloud review)")
    ap.add_argument("--token", help="user token; defaults to the SONAR_TOKEN environment variable")
    ap.add_argument("--token-file", help="read the token from this file instead (keeps it out of shell history)")
    ap.add_argument("--customer", required=True, help="customer name; also names the output folder")
    ap.add_argument("--out", help="output folder (default: out/<customer>)")
    ap.add_argument("--sample", type=int, default=30, help="how many recently analysed projects get the per-project deep dive (default 30)")
    ap.add_argument("--developers", type=int, help="number of developers at the customer (scores 1.2)")
    ap.add_argument("--repos", type=int, help="number of repositories in their DevOps platform (scores 1.3)")
    ap.add_argument("--advice", default=str(HERE / "advice.md"), help="advice text file (default: advice.md)")
    ap.add_argument("--offline", action="store_true", help="skip collection and reuse data.json from the output folder")
    ap.add_argument("--insecure", action="store_true", help="do not verify TLS certificates (self-signed servers)")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    out = Path(a.out or HERE / "out" / re.sub(r"[^\w.-]+", "_", a.customer))
    out.mkdir(parents=True, exist_ok=True)
    data_file = out / "data.json"

    if a.offline:
        if not data_file.exists():
            sys.exit(f"--offline needs {data_file}; run once without --offline first.")
        data = json.loads(data_file.read_text(encoding="utf-8"))
    else:
        token = a.token or os.environ.get("SONAR_TOKEN")
        if a.token_file:
            token = Path(a.token_file).read_text(encoding="utf-8-sig").strip()
        if not a.url or not token:
            sys.exit("Need --url and a token (--token or SONAR_TOKEN).")
        client = Client(a.url, token, org=a.org, insecure=a.insecure)
        if client.get("api/authentication/validate") != {"valid": True}:
            sys.exit(f"Could not authenticate against {a.url}: check the URL and token.")
        data = collect(client, a.sample, log=lambda m: print("  " + m, flush=True))
        data_file.write_text(json.dumps(data, indent=1, default=list), encoding="utf-8")

    auto = Review(data, a.developers, a.repos).run()
    answers_file = out / "answers.toml"
    if not answers_file.exists():
        write_answers_template(answers_file, auto)
    manual = tomllib.loads(answers_file.read_text(encoding="utf-8"))

    rows = build_rows(auto, manual, load_advice(a.advice))
    summary = summarise(rows)
    (out / "report.html").write_text(render(rows, summary, basics(data), data.get("api_usage", []), a.customer), encoding="utf-8")
    with open(out / "answers.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Ref", "Domain", "Sub-area", "Capability question", "Answer", "Source", "Notes"])
        for r in rows:
            w.writerow([r["ref"], r["domain"], r["sub"], r["question"], r["answer"] or "", r["source"], " ".join(x for x in (r["evidence"], r["notes"]) if x)])

    score = "n/a" if summary["score"] is None else f"{round(summary['score'] * 100)}%"
    print(f"Score {score} · level {summary['level']} · {summary['pending']} questions pending in {answers_file}")
    print(f"Dashboard: {out / 'report.html'}")


if __name__ == "__main__":
    main()
