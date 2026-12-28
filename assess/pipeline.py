"""Collect, score and write the output files. Shared by the command line and the browser UI."""
import csv
import json
import os
import re
import tomllib
from pathlib import Path

from .checks import Review, basics, collection_time, facts, platform_notes
from .collect import collect
from .render import render
from .report import build_rows, build_tables, load_advice, load_titles, load_why, summarise

ROOT = Path(__file__).resolve().parent.parent
ADVICE = ROOT / "advice.md"

EXAMPLE = """# Optional. The report is complete without this file.
# Use it to override an automated answer or to answer a question the API cannot see.
# An answer here always wins and is shown as "override". Re-run with --offline to apply it.
#
# ["2.6"]
# answer = "Yes"            # "Yes" | "Partial" | "No" | "N/A"
# notes = "Convention is <team>_<repo>; outliers are legacy."
"""


def folder_name(customer):
    """A safe folder name for a customer name: never "..", "." or a path."""
    return re.sub(r"[^\w.-]+", "_", customer).strip(" .") or "customer"


def replace_file(path, text):
    """Write through a temporary file, so an interrupted save cannot leave half a file."""
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text, encoding="utf-8")
    os.replace(temp, path)


def save_data(data, out):
    replace_file(out / "data.json", json.dumps(data, indent=1, default=list))


def save_collection(client, out, sample, log, progress=None, provided=None, customer=None):
    """Read the instance and keep the raw data in out/data.json, with what a later re-score needs.

    provided: {"developers": int, "repos": int}, both optional. Answers to questions live in answers.toml.
    """
    data = collect(client, sample, log=log, progress=progress)
    data["provided"] = {k: v for k, v in (provided or {}).items() if v}
    data["customer"] = customer
    save_data(data, out)
    return data


def load_overrides(out):
    """answers.toml as {ref: entry}. Raises ValueError when it cannot be parsed."""
    path = out / "answers.toml"
    if not path.exists():
        return {}
    try:
        return tomllib.loads(path.read_text(encoding="utf-8-sig"))
    except ValueError as e:
        raise ValueError(f"{path}: {e}") from e


def toml_value(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    return json.dumps(str(value), ensure_ascii=False).replace("\x7f", "\\u007f")


def save_overrides(out, overrides):
    """Rewrite answers.toml. Comments added by hand are not kept."""
    blocks = [f"\n[{toml_value(ref)}]\n" + "".join(f"{key} = {toml_value(value)}\n" for key, value in entry.items())
              for ref, entry in overrides.items() if isinstance(entry, dict) and entry]
    replace_file(out / "answers.toml", EXAMPLE + "".join(blocks))


def merge_answers(out, given):
    """Add what was typed under Additional details. A new answer replaces the earlier one; a note alone only sets the note."""
    if not given:
        return
    overrides = load_overrides(out)
    for ref, entry in given.items():
        answered = "answer" in entry or "text" in entry
        earlier = overrides.get(ref)
        overrides[ref] = entry if answered or not isinstance(earlier, dict) else {**earlier, **entry}
    save_overrides(out, overrides)


def cell(value):
    """A leading quote stops a spreadsheet from running a note as a formula."""
    return "'" + value if value.startswith(("=", "+", "-", "@")) else value


def write_answers(rows, path):
    """The columns of the team sheet's Review tab, one row per question in sheet order. Blank answer = still to answer.
    Priority is left for the team."""
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["Ref", "Domain", "Sub-area", "Capability question", 'What a "Yes" looks like', "Answer", "Score", "Evidence / Notes", "Priority"])
        for r in rows:
            w.writerow([r["ref"], r["domain"], r["sub"], r["question"], r["looks"], r["answer"] or "",
                        "" if r["score"] is None else f"{r['score']:g}", cell(" ".join(x for x in (r["evidence"], r["notes"]) if x)), ""])


def build_report(data, out, customer, advice_file=ADVICE, developers=None, repos=None, editable=False):
    """(page, rows, summary) from the saved data and answers.toml; nothing is read from SonarQube.
    editable adds the answer controls, for the copy the app serves. Raises ValueError for a bad answers.toml."""
    provided = data.get("provided") or {}
    developers, repos = developers or provided.get("developers"), repos or provided.get("repos")
    auto = Review(data, developers, repos).run()
    advice = load_advice(advice_file)
    manual = load_overrides(out)
    try:
        rows = build_rows(auto, manual, advice, load_why(advice_file), load_titles(advice_file))
    except ValueError as e:
        raise ValueError(f"{out / 'answers.toml'}: {e}") from e
    summary = summarise(rows, facts(data)["analysed"])
    collected = collection_time(data.get("collectedAt"))
    edit = {"folder": out.name, "overrides": manual, "developers": developers, "repos": repos} if editable else None
    page = render(rows, summary, basics(data), customer, tables=build_tables(data, collected), facts=facts(data),
                  generated=collected.strftime("%Y-%m-%d"), notes=platform_notes(data), edit=edit)
    return page, rows, summary


def write_report(data, out, customer, advice_file=ADVICE, developers=None, repos=None):
    """Score the data and write report.html and answers.csv. Raises ValueError for a bad answers.toml."""
    answers_file = out / "answers.toml"
    if not answers_file.exists():
        answers_file.write_text(EXAMPLE, encoding="utf-8")
    page, rows, summary = build_report(data, out, customer, advice_file, developers, repos)
    replace_file(out / "report.html", page)
    write_answers(rows, out / "answers.csv")
    return summary
