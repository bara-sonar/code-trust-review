"""Scoring, advice lookup and the single-file HTML dashboard."""
import html
import re
from collections import OrderedDict

from .checks import QUESTIONS

VALUE = {"Yes": 1.0, "Partial": 0.5, "No": 0.0}
esc = html.escape


def load_advice(path):
    """advice.md: one '## <ref>' heading per question, free text underneath."""
    advice, ref = {}, None
    with open(path, encoding="utf-8") as f:
        text = f.read()
    for line in text.splitlines():
        m = re.match(r"^##\s+(\d+\.\d+)\b", line)
        if m:
            ref = m.group(1)
            advice[ref] = []
        elif line.startswith("# "):
            ref = None
        elif ref:
            advice[ref].append(line)
    return {k: "\n".join(v).strip() for k, v in advice.items()}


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


def build_rows(auto, manual, advice):
    rows = []
    for ref, domain, sub, question, flags in QUESTIONS:
        answer, evidence = auto.get(ref, (None, ""))
        source = "auto" if answer else "pending"
        if answer and "H" in flags.split():
            source = "heuristic"
        man = manual.get(ref) or {}
        if not isinstance(man, dict):
            raise ValueError(f'[{ref}]: expected a block with answer = "...", got {man!r}')
        notes = str(man.get("notes") or "").strip()
        given = manual_answer(ref, man.get("answer"))
        if given:
            answer, source = given, "manual"
        reverse = "R" in flags.split()
        score = None
        if answer in VALUE:
            score = 1 - VALUE[answer] if reverse else VALUE[answer]
        gate = next((f for f in flags.split() if f.startswith("G")), None)
        rows.append({"ref": ref, "domain": domain, "sub": sub, "question": question, "answer": answer,
                     "evidence": evidence, "notes": notes, "source": source, "reverse": reverse, "score": score,
                     "gate": int(gate[1]) if gate else None,
                     "advice": advice.get(ref, "") if score is not None and score < 1 else ""})
    return rows


def summarise(rows):
    scored = [r for r in rows if r["score"] is not None]
    domains = OrderedDict()
    for r in rows:
        dm = domains.setdefault(r["domain"], {"sum": 0.0, "n": 0, "pending": 0})
        if r["score"] is not None:
            dm["sum"] += r["score"]
            dm["n"] += 1
        elif r["answer"] is None:
            dm["pending"] += 1
    level, blocked = 2, None
    for r in sorted((r for r in rows if r["gate"]), key=lambda r: r["gate"]):
        if r["score"] == 1 and blocked is None:
            level = r["gate"]
        elif blocked is None:
            blocked = r
    return {"score": sum(r["score"] for r in scored) / len(scored) if scored else None,
            "answered": len(scored), "pending": sum(1 for r in rows if r["answer"] is None),
            "na": sum(1 for r in rows if r["answer"] == "N/A"), "domains": domains, "level": level, "blocked": blocked}


CSS = """
:root{--bg:#f6f7f9;--card:#fff;--ink:#1b2330;--mute:#5f6b7a;--line:#e2e6ec;--brand:#12325a;
--yes:#1a7f4b;--partial:#b26a00;--no:#c0362c;--na:#7a8594;--pend:#5b4bb5}
@media(prefers-color-scheme:dark){:root{--bg:#12161c;--card:#1b212a;--ink:#e8ecf1;--mute:#9aa6b5;--line:#2c3440;--brand:#8fb8ee;
--yes:#4cc38a;--partial:#f0a83c;--no:#f2786d;--na:#8b96a5;--pend:#a99cf5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:26px;margin:0 0 2px;color:var(--brand)}h2{font-size:18px;margin:34px 0 12px}
.sub{color:var(--mute);margin:0 0 20px}.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.tile b{display:block;font-size:30px;line-height:1.15}.tile span{color:var(--mute);font-size:13px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:820px){.grid2{grid-template-columns:1fr}}
.bar{display:grid;grid-template-columns:190px 1fr 86px;gap:10px;align-items:center;margin:7px 0;font-size:14px}
.track{height:10px;background:var(--line);border-radius:5px;overflow:hidden}.fill{height:100%;background:var(--brand);border-radius:5px}
.bar em{font-style:normal;color:var(--mute);text-align:right;font-variant-numeric:tabular-nums}
dl{display:grid;grid-template-columns:170px 1fr;gap:5px 12px;margin:0;font-size:14px}dt{color:var(--mute)}dd{margin:0;overflow-wrap:anywhere}
.pill{display:inline-block;min-width:62px;text-align:center;padding:1px 9px;border-radius:99px;font-size:12.5px;font-weight:600;color:#fff}
.Yes{background:var(--yes)}.Partial{background:var(--partial)}.No{background:var(--no)}.NA{background:var(--na)}.Pending{background:var(--pend)}
.good{background:var(--yes)}.bad{background:var(--no)}.mid{background:var(--partial)}
.finding{margin:10px 0;border-left:4px solid var(--no)}.finding.mid{border-left-color:var(--partial);background:var(--card)}
.finding h3{margin:0 0 4px;font-size:15.5px}.finding .ev{color:var(--mute);font-size:14px;margin:4px 0}
.finding .adv{margin-top:8px;padding-top:8px;border-top:1px dashed var(--line)}.adv p,.adv ul{margin:4px 0}.adv ul{padding-left:20px}
.tag{font-size:12px;color:var(--mute);border:1px solid var(--line);border-radius:4px;padding:0 5px;margin-left:6px;white-space:nowrap}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:600;white-space:nowrap}td.n{white-space:nowrap;font-variant-numeric:tabular-nums}
code{font-size:12.5px;background:var(--line);padding:1px 4px;border-radius:3px}a{color:var(--brand)}
.filters{margin:0 0 10px}.filters button{font:inherit;font-size:13px;padding:3px 10px;margin-right:6px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--ink);cursor:pointer}
.filters button.on{background:var(--brand);color:var(--bg);border-color:var(--brand)}
.internal{color:var(--no);font-weight:600}.note{color:var(--mute);font-size:13px}
"""

JS = """
document.querySelectorAll('.filters button').forEach(b=>b.onclick=()=>{
 document.querySelectorAll('.filters button').forEach(x=>x.classList.toggle('on',x===b));
 const f=b.dataset.f;document.querySelectorAll('#all tbody tr').forEach(tr=>{
  tr.style.display=(f==='all'||tr.dataset.a===f||(f==='attention'&&tr.dataset.s==='1'))?'':'none'})});
"""


def pill(r):
    a = r["answer"]
    cls = {"N/A": "NA", None: "Pending"}.get(a, a)
    if r["reverse"] and a in ("Yes", "No"):
        cls += " good" if a == "No" else " bad"
    return f'<span class="pill {esc(cls)}">{esc(a or "Pending")}</span>'


def render(rows, summary, basics, usage, customer):
    s = summary
    score = "–" if s["score"] is None else f"{round(s['score'] * 100)}%"
    b = s["blocked"]
    level_note = f"Held at level {s['level']} by {b['ref']}: {b['question']}" if b else "All maturity gates passed"
    o = [f"<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
         f"<title>SonarQube Platform Assessment – {esc(customer)}</title><style>{CSS}</style></head><body><main>",
         f"<h1>SonarQube Platform Assessment</h1><p class='sub'>{esc(customer)} · generated from the SonarQube Web API · answers marked "
         f"<em>heuristic</em> are inferred and worth confirming with the team</p>",
         "<div class='tiles'>",
         f"<div class='card tile'><b>{score}</b><span>Assessment score ({s['answered']} scored, {s['na']} N/A)</span></div>",
         f"<div class='card tile'><b>Level {s['level']}</b><span>{esc(level_note)}</span></div>",
         f"<div class='card tile'><b>{sum(1 for r in rows if r['score'] is not None and r['score'] < 1)}</b><span>Findings needing attention</span></div>",
         f"<div class='card tile'><b>{s['pending']}</b><span>Questions still to answer in <code>answers.toml</code></span></div>",
         "</div><div class='grid2' style='margin-top:12px'><div class='card'><h2 style='margin-top:0'>Score by domain</h2>"]
    for name, dm in s["domains"].items():
        p = dm["sum"] / dm["n"] if dm["n"] else None
        label = f"{round(p * 100)}%" if p is not None else "–"
        extra = f" · {dm['pending']} open" if dm["pending"] else ""
        o.append(f"<div class='bar'><span>{esc(name)}</span><div class='track'><div class='fill' style='width:{(p or 0) * 100:.0f}%'></div></div><em>{label}{extra}</em></div>")
    o.append("</div><div class='card'><h2 style='margin-top:0'>Basics</h2><dl>" + "".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in basics) + "</dl></div></div>")

    o.append("<h2>Findings and advice</h2>")
    findings = sorted((r for r in rows if r["score"] is not None and r["score"] < 1), key=lambda r: (r["score"], QUESTIONS.index(next(q for q in QUESTIONS if q[0] == r["ref"]))))
    if not findings:
        o.append("<p class='note'>Nothing scored below full marks.</p>")
    for r in findings:
        gate = f"<span class='tag'>gate → level {r['gate']}</span>" if r["gate"] else ""
        o.append(f"<div class='card finding {'mid' if r['score'] else ''}'><h3>{pill(r)} &nbsp;{r['ref']} {esc(r['question'])}{gate}<span class='tag'>{r['source']}</span></h3>"
                 f"<div class='ev'>{esc(r['evidence'])}{' — ' + esc(r['notes']) if r['notes'] else ''}</div>"
                 + (f"<div class='adv'>{md(r['advice'])}</div>" if r["advice"] else "<div class='adv note'>No advice text for this item yet: add a section to advice.md.</div>") + "</div>")

    o.append("<h2>All questions</h2><div class='filters'><button class='on' data-f='all'>All</button><button data-f='attention'>Needs attention</button>"
             "<button data-f='Pending'>Pending</button><button data-f='Yes'>Yes</button><button data-f='Partial'>Partial</button><button data-f='No'>No</button><button data-f='N/A'>N/A</button></div>"
             "<div class='card scroll'><table id='all'><thead><tr><th>Ref</th><th>Domain / sub-area</th><th>Question</th><th>Answer</th><th>Source</th><th>Evidence and notes</th></tr></thead><tbody>")
    for r in rows:
        att = "1" if r["score"] is not None and r["score"] < 1 else "0"
        rev = "<span class='tag'>reverse-scored</span>" if r["reverse"] else ""
        o.append(f"<tr data-a='{esc(r['answer'] or 'Pending')}' data-s='{att}'><td class='n'>{r['ref']}</td><td>{esc(r['domain'])}<br><span class='note'>{esc(r['sub'])}</span></td>"
                 f"<td>{esc(r['question'])}{rev}</td><td>{pill(r)}</td><td class='n'>{r['source']}</td><td>{esc(r['evidence'])}{'<br><em>' + esc(r['notes']) + '</em>' if r['notes'] else ''}</td></tr>")
    o.append("</tbody></table></div>")

    internal = [u for u in usage if u["kind"] in ("internal", "undocumented") and u["ok"]]
    o.append(f"<h2>API usage</h2><p class='note'>{len(usage)} endpoints called; <span class='internal'>{len(internal)} internal or undocumented</span> ones returned data. "
             "Classification comes from this instance's own <code>api/webservices/list</code>. 'unlisted' (Server) means the instance does not have the endpoint, usually an edition difference. 'undocumented' (Cloud) means the endpoint is absent from the published catalogue: Cloud does not list its internal endpoints, so treat these as internal.</p>"
             "<div class='card scroll'><table><thead><tr><th>Endpoint</th><th>Kind</th><th>OK</th><th>Failed</th><th>Feeds questions</th></tr></thead><tbody>")
    for u in sorted(usage, key=lambda u: (u["kind"] not in ("internal", "undocumented"), u["path"])):
        fail = ", ".join(f"{k}×{v}" for k, v in u["fail"].items())
        o.append(f"<tr><td><code>{esc(u['path'])}</code></td><td class='{'internal' if u['kind'] in ('internal', 'undocumented') else ''}'>{u['kind']}</td><td class='n'>{u['ok']}</td><td class='n'>{esc(fail)}</td><td>{esc(', '.join(u['refs']))}</td></tr>")
    o.append(f"</tbody></table></div><script>{JS}</script></main></body></html>")
    return "".join(o)
