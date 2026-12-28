"""Scoring, advice lookup, level logic and the action plan. The HTML lives in render.py."""
import html
import re
from collections import OrderedDict

from .checks import QUESTIONS, days_ago

VALUE = {"Yes": 1.0, "Partial": 0.5, "No": 0.0}
esc = html.escape


def parse_advice(path):
    """advice.md: one '## <ref> <title>' heading per question; a 'why:' line (neutral rationale) and free advice text underneath."""
    out, ref = {}, None
    with open(path, encoding="utf-8") as f:
        text = f.read()
    for line in text.splitlines():
        m = re.match(r"^##\s+(\d+\.\d+)\b\s*(.*)$", line)
        if m:
            ref = m.group(1)
            out[ref] = {"title": m.group(2).strip(), "why": "", "advice": []}
        elif line.startswith("# "):
            ref = None
        elif ref and line.lower().startswith("why:"):
            out[ref]["why"] = line[4:].strip()
        elif ref:
            out[ref]["advice"].append(line)
    return out


def load_advice(path):
    """ref -> advice text shown when a question scores below full marks."""
    return {k: "\n".join(v["advice"]).strip() for k, v in parse_advice(path).items()}


def load_why(path):
    """ref -> neutral 'why it matters' text for questions listed under Still to answer."""
    return {k: v["why"] for k, v in parse_advice(path).items()}


def load_titles(path):
    """ref -> short question title."""
    return {k: v["title"] for k, v in parse_advice(path).items()}


def md(text):
    """Just enough Markdown for advice.md: paragraphs, '-' bullets, **bold**, `code`, [links](url)."""
    def inline(s):
        s = esc(s)
        s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
        s = re.sub(r"`(.+?)`", r"<code>\1</code>", s)
        return re.sub(r"\[([^\[\]]+)\]\((https?://[^)\s]+)\)", r'<a href="\2" target="_blank" rel="noopener">\1</a>', s)
    out, para, items = [], [], []

    def flush():
        if para:
            out.append("<p>" + inline(" ".join(para)) + "</p>")
            para.clear()
        if items:
            out.append("<ul>" + "".join(f"<li>{inline(i)}</li>" for i in items) + "</ul>")
            items.clear()
    for line in text.splitlines():
        s = line.strip()
        if s.startswith(("- ", "* ")):
            if para:
                flush()
            items.append(s[2:])
        elif not s:
            flush()
        else:
            if items:
                flush()
            para.append(s)
    flush()
    return "".join(out)


SPELLINGS = {"yes": "Yes", "no": "No", "partial": "Partial", "n/a": "N/A", "na": "N/A"}


def manual_answer(ref, value):
    """Normalise an answers.toml value. None means the question was left blank."""
    if value is None:
        return None
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, str):
        if not value.strip():
            return None
        if value.strip().lower() in SPELLINGS:
            return SPELLINGS[value.strip().lower()]
    raise ValueError(f'[{ref}]: answer {value!r} is not one of "Yes", "Partial", "No" or "N/A"')


LEVELS = {2: "Foundation", 3: "Automated", 4: "Enforced", 5: "Governed"}
STALE_DAYS = 28
MIN_ANALYSED = 3  # fewer analysed projects than this and the score describes configuration, not practice


def rating(score):
    """Strong / Developing / Weak for a 0..1 score; None when nothing was scored."""
    if score is None:
        return None
    return "Strong" if score >= 0.8 else "Developing" if score >= 0.5 else "Weak"


def first_link(text):
    m = re.search(r"\]\((https://docs\.sonarsource\.com[^)\s]*)\)", text or "")
    return m.group(1) if m else None


def note_of(entry):
    """The note of an answers.toml block. Older versions stored free-text answers as "text": keep them as notes."""
    return " · ".join(x for x in (str(entry.get(k) or "").strip() for k in ("text", "notes")) if x)


def band(score):
    """The sheet's domain band, 1 to 5."""
    return None if score is None else 1 if score < 0.2 else 2 if score < 0.4 else 3 if score < 0.6 else 4 if score < 0.8 else 5


def focus(score):
    return None if score is None else "Yes – prioritise" if score < 0.6 else "No"


def build_rows(auto, manual, advice, why=None, titles=None):
    """One row per question. status: scored, na, or unanswered (blank, so not in the score).
    manual is answers.toml: entries the app wrote carry source = "provided", hand-written ones are shown as "override"."""
    rows = []
    for ref, domain, sub, question, flags, looks in QUESTIONS:
        fl = flags.split()
        answer, evidence = auto.get(ref, (None, ""))
        source = "heuristic" if "H" in fl else "auto"
        man = manual.get(ref) or {}
        if not isinstance(man, dict):
            raise ValueError(f'[{ref}]: expected a block with answer = "...", got {man!r}')
        notes = note_of(man)
        given = manual_answer(ref, man.get("answer"))
        if given:
            answer, source = given, "provided" if man.get("source") == "provided" else "override"
        reverse = "R" in fl
        score = None
        if answer in VALUE:
            score = 1 - VALUE[answer] if reverse else VALUE[answer]
        status = "scored" if score is not None else "na" if answer == "N/A" else "unanswered"
        if status == "unanswered":
            source = "not visible"
        gate = next((f for f in fl if f.startswith("G")), None)
        text = advice.get(ref, "")
        rows.append({"ref": ref, "domain": domain, "sub": sub, "question": question, "answer": answer,
                     "evidence": evidence, "notes": notes, "source": source, "reverse": reverse, "score": score,
                     "status": status, "looks": looks, "gate": int(gate[1]) if gate else None, "link": first_link(text),
                     "advice": text if score is not None and score < 1 else "",
                     "title": (titles or {}).get(ref) or question,
                     "why": (why or {}).get(ref, "") if status == "unanswered" else ""})
    return rows


def tally(rows):
    """One domain or sub-area, scored as the sheet does: earned / applicable."""
    scored = [r["score"] for r in rows if r["status"] == "scored"]
    score = sum(scored) / len(scored) if scored else None
    return {"sum": sum(scored), "n": len(scored), "total": len(rows), "unanswered": sum(r["status"] == "unanswered" for r in rows),
            "score": score, "rating": rating(score), "band": band(score), "focus": focus(score)}


def grouped(rows, key):
    out = OrderedDict()
    for r in rows:
        out.setdefault(r[key], []).append(r)
    return out


def summarise(rows, analysed=None):
    """analysed = number of projects with at least one analysis (None when the project list is unknown).
    total_score is the sheet's Code Trust Score (sum of the domain scores, out of out_of); score is the health score."""
    domains = OrderedDict()
    for name, mine in grouped(rows, "domain").items():
        domains[name] = dict(tally(mine), subs=OrderedDict((s, tally(x)) for s, x in grouped(mine, "sub").items()))
    in_scope = [d["score"] for d in domains.values() if d["score"] is not None]
    total_score, out_of = sum(in_scope), len(in_scope)
    score = total_score / out_of if out_of else None
    level, blocked = 2, None
    for r in sorted((r for r in rows if r["gate"]), key=lambda r: r["gate"]):
        if r["score"] == 1 and blocked is None:
            level = r["gate"]
        elif blocked is None:
            blocked = r
    scored = [r for r in rows if r["status"] == "scored"]
    unanswered = sum(r["status"] == "unanswered" for r in rows)
    provisional = score is not None and analysed is not None and analysed < MIN_ANALYSED
    return {"score": score, "total_score": total_score if out_of else None, "out_of": out_of,
            "points": sum(r["score"] for r in scored), "applicable": len(scored),
            "answered": len(rows) - unanswered, "unanswered": unanswered,
            "na": sum(r["status"] == "na" for r in rows), "total": len(rows),
            "provided": sum(r["source"] == "provided" for r in scored),
            "rating": "Provisional" if provisional else rating(score), "provisional": provisional, "analysed": analysed, "domains": domains,
            "level": level, "level_name": LEVELS.get(level, ""), "next_level": blocked["gate"] if blocked else None,
            "next_name": LEVELS.get(blocked["gate"], "") if blocked else "", "blocked": blocked}


def headline(s):
    """'5.42 / 8', the way the sheet states the Code Trust Score."""
    return "n/a" if s["total_score"] is None else f"{s['total_score']:.2f} / {s['out_of']}"


def progress(s):
    final = "the score is final." if not s["unanswered"] else "the score is final when all are answered."
    return f"{s['answered']} of {s['total']} questions answered; {final}"


def action_plan(rows, summary, limit=8):
    """Highest-impact actions: gate blockers first (in level order), then weak domains, then by score gap."""
    dom = summary["domains"]
    items = []
    for r in rows:
        if r["status"] != "scored" or r["score"] >= 1:
            continue
        d = dom[r["domain"]]
        if r["gate"]:
            tier, why = 0, f"Needed for level {r['gate']} ({LEVELS.get(r['gate'], '')})"
        elif d["rating"] == "Weak":
            tier, why = 1, f"{r['domain']} is a weak area"
        else:
            tier, why = 2, "Closes the largest remaining gaps"
        items.append(((tier, r["gate"] or 0, -(1 - r["score"]), d["score"] if d["score"] is not None else 1, r["ref"]), why, r))
    items.sort(key=lambda x: x[0])
    return [{"ref": r["ref"], "title": r["question"], "answer": r["answer"], "domain": r["domain"], "reason": why,
             "evidence": r["evidence"], "advice": r["advice"], "link": r["link"], "gate": r["gate"]}
            for _k, why, r in items[:limit]]


def meaning(summary):
    """Three plain-English lines for the overview."""
    s = summary
    if s["score"] is None:
        return ["Nothing could be scored from the API with this token.", "Use an administrator token to read permissions, users and settings.", ""]
    first = f"Code Trust Score {headline(s)} (health score {round(s['score'] * 100)}%, {(s['rating'] or '').lower()}). {progress(s)}"
    lead = []
    if s.get("provisional"):
        n = s["analysed"]
        lead = ["Analysis has not started: no project has been analysed yet." if n == 0 else
                f"Analysis is too thin to judge: only {n} project(s) analysed (at least {MIN_ANALYSED} are needed for a meaningful read).",
                f"Provisional Code Trust Score {headline(s)}. {progress(s)} It reflects configuration and defaults, not how the tool is used. Do not read it as maturity."]
        first = None
    scored = [(n, d) for n, d in s["domains"].items() if d["score"] is not None]
    best, worst = max(scored, key=lambda x: x[1]["score"]), min(scored, key=lambda x: x[1]["score"])
    second = (f"Strongest area: {best[0]} ({round(best[1]['score'] * 100)}%). Biggest opportunity: {worst[0]} ({round(worst[1]['score'] * 100)}%)."
              if best[0] != worst[0] else f"Only {best[0]} could be scored ({round(best[1]['score'] * 100)}%).")
    b = s["blocked"]
    third = (f"You are at level {s['level']} ({s['level_name']}). The next step is level {b['gate']}: {b['question']}"
             if b else f"You have passed every maturity check (level {s['level']}, {s['level_name']}).")
    return (lead + [second, third]) if lead else [first, second, third]


def gate_cayc(g):
    """Clean as You Code column. A built-in gate that nothing uses is neutral: the status says nothing about the instance."""
    status = g.get("caycStatus") or "unknown"
    if g.get("isBuiltIn") and not g.get("isDefault") and g.get("projects") == []:
        return "built-in, unused"
    return status


def build_tables(d, now):
    """Rows for the sortable project, gate and profile tables."""
    measures = d.get("measures") or {}
    sample = {s["key"]: s for s in d.get("sample") or []}
    gate_of, default = {}, next((g["name"] for g in d.get("gates") or [] if g.get("isDefault")), "")
    for g in d.get("gates") or []:
        for k in g.get("projects") or []:
            if not g.get("isDefault"):
                gate_of[k] = g["name"]
    projects = []
    for p in d.get("projects") or []:
        k, m = p["key"], measures.get(p["key"], {})
        status = {"OK": "Passed", "ERROR": "Failed"}.get(m.get("alert_status")) or {"OK": "Passed", "ERROR": "Failed"}.get(((sample.get(k) or {}).get("gateStatus") or {}).get("status")) or "Unknown"
        age = days_ago(p.get("lastAnalysisDate"), now)
        projects.append({"key": k, "name": p.get("name", k), "loc": int(float(m.get("ncloc") or 0)), "days": age,
                         "stale": age is None or age > STALE_DAYS, "gate": status, "gateName": gate_of.get(k, default)})
    projects.sort(key=lambda x: -x["loc"])
    gates = [{"name": g["name"], "kind": "Built-in" if g.get("isBuiltIn") else "Custom", "default": bool(g.get("isDefault")),
              "conditions": len(g.get("conditions") or []), "projects": None if g.get("projects") is None else len(g["projects"]),
              "cayc": gate_cayc(g)} for g in d.get("gates") or []]
    deltas = d.get("profile_deltas") or {}
    profiles = [{"name": p["name"], "language": p["language"], "kind": "Built-in" if p.get("isBuiltIn") else "Custom",
                 "default": bool(p.get("isDefault")), "projects": p.get("projectCount", 0), "inherits": bool(p.get("parentKey")),
                 "missing": (deltas.get(p["key"]) or {}).get("missing")} for p in d.get("profiles") or []]
    return {"projects": projects, "gates": gates, "profiles": profiles}


def results(customer, rows, summary, facts, plan, generated):
    """Everything the dashboard shows, as plain data (embedded in the page and exportable)."""
    def scores(x):
        return {"score": x["score"], "rating": x["rating"] or "not scored", "band": x["band"], "focus": x["focus"],
                "points": x["sum"], "scored": x["n"], "total": x["total"], "unanswered": x["unanswered"]}
    return {"customer": customer, "generated": generated, "facts": facts,
            "summary": {"codeTrustScore": summary["total_score"], "outOf": summary["out_of"], "healthScore": summary["score"],
                        "score": summary["score"], "rating": summary["rating"], "level": summary["level"],
                        "levelName": summary["level_name"], "nextLevel": summary["next_level"], "points": summary["points"],
                        "scored": summary["applicable"], "answered": summary["answered"], "unanswered": summary["unanswered"],
                        "notApplicable": summary["na"], "total": summary["total"],
                        "blocker": summary["blocked"]["ref"] if summary["blocked"] else None,
                        "domains": [dict(name=n, **scores(dm), subAreas=[dict(name=s, **scores(x)) for s, x in dm["subs"].items()])
                                    for n, dm in summary["domains"].items()]},
            "actionPlan": plan,
            "findings": [{k: r[k] for k in ("ref", "domain", "sub", "title", "question", "looks", "answer", "status", "score", "source", "evidence", "notes", "advice", "why", "link", "gate")} for r in rows]}
