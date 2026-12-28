"""The single-file HTML dashboard: no external scripts, fonts or images."""
import html
import json

from .checks import QUESTIONS
from .report import LEVELS, action_plan, manual_answer, md, meaning, results

esc = html.escape
FLAGS = {q[0]: q[4].split() for q in QUESTIONS}

CSS = r"""
:root{--bg:#f5f6f8;--card:#fff;--ink:#17202b;--mute:#566170;--line:#dfe3e9;--accent:#1d4f91;--accent-ink:#fff;
--strong:#16794a;--dev:#9a5b00;--weak:#b3261e;--na:#5d6876}
@media(prefers-color-scheme:dark){:root{--bg:#10141a;--card:#1a2029;--ink:#e8ecf1;--mute:#a0abb9;--line:#2b3440;--accent:#8db6ee;--accent-ink:#10141a;
--strong:#4cc38a;--dev:#f0a83c;--weak:#f2786d;--na:#98a3b2}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1120px;margin:0 auto;padding:24px 18px 64px}
h1{font-size:28px;margin:0;line-height:1.2}h2{font-size:20px;margin:40px 0 4px}h3{font-size:16px;margin:0}
.lead{color:var(--mute);margin:2px 0 14px}.mute{color:var(--mute)}
nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -18px;padding:8px 18px;display:flex;gap:16px;overflow-x:auto;white-space:nowrap}
nav a{color:var(--mute);text-decoration:none;font-size:14px}nav a:hover{color:var(--accent)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px 18px}
.hero{display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center;margin-top:16px}
.ring{width:132px;height:132px}.ring text{fill:var(--ink)}.ring text:not(.m){font-size:26px;font-weight:700}.headline{text-align:center}.headline b{display:block}
.badge{display:inline-block;background:var(--accent);color:var(--accent-ink);border-radius:99px;padding:3px 14px;font-weight:600;font-size:14px}
.means{margin:10px 0 0;padding-left:18px}.means li{margin:3px 0}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:12px}
.facts div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:9px 12px}
.facts b{display:block;font-size:19px}.facts span{font-size:12.5px;color:var(--mute)}
.ladder{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0}
.step{border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13.5px;background:var(--card)}
.step b{display:block}.step.done{border-color:var(--strong)}.step.now{border:2px solid var(--accent)}.step.todo{color:var(--mute)}
.blocker{border-left:4px solid var(--accent);margin-top:8px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px}
@media(max-width:760px){.grid2,.hero{grid-template-columns:1fr}.ladder{grid-template-columns:1fr 1fr}.ring{margin:0 auto}}
.chip{display:inline-block;border-radius:99px;padding:0 9px;font-size:12.5px;font-weight:600;border:1px solid currentColor;white-space:nowrap}
.Strong{color:var(--strong)}.Developing{color:var(--dev)}.Weak{color:var(--weak)}.Yes,.good{color:var(--strong)}.Partial{color:var(--dev)}.No,.bad{color:var(--weak)}.NA,.Noted{color:var(--na)}
svg .track{fill:var(--line)}svg .Strong{fill:var(--strong)}svg .Developing{fill:var(--dev)}svg .Weak{fill:var(--weak)}svg text{fill:var(--ink);font:13px system-ui,sans-serif}svg .m{fill:var(--mute)}
.plan{counter-reset:p;list-style:none;padding:0;margin:12px 0}
.plan>li{counter-increment:p;position:relative;padding-left:44px;margin:10px 0}
.plan>li::before{content:counter(p);position:absolute;left:0;top:14px;width:30px;height:30px;border-radius:50%;background:var(--accent);color:var(--accent-ink);text-align:center;line-height:30px;font-weight:700}
.plan .card{padding:12px 16px}.why{font-size:12.5px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.ev{color:var(--mute);font-size:14px;margin:4px 0}.adv p,.adv ul{margin:5px 0}.adv ul{padding-left:20px}
details.dom{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0}
details.dom>summary{cursor:pointer;padding:12px 16px;font-weight:600;list-style:none;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
details.dom>summary::-webkit-details-marker{display:none}details.dom>summary::before{content:"\25B8";color:var(--mute)}details.dom[open]>summary::before{content:"\25BE"}
details.dom .body{padding:0 16px 8px}
.f{border-top:1px solid var(--line);padding:10px 0}.f h3{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:15px}
.src{font-size:12px;color:var(--mute);font-weight:400}.ref{color:var(--mute);font-weight:400}
.f details summary{cursor:pointer;color:var(--accent);font-size:14px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
button,.btn{font:inherit;font-size:14px;padding:5px 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--ink);cursor:pointer}
button.on{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.disc{margin:10px 0}.disc dl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;margin:8px 0 0;font-size:14px}.disc dt{color:var(--mute)}.disc dd{margin:0}
@media(max-width:560px){.disc dl{grid-template-columns:1fr}}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:600;white-space:nowrap}table.sortable th{cursor:pointer}table.sortable th:hover{color:var(--accent)}
td.n{white-space:nowrap;font-variant-numeric:tabular-nums}code{font-size:12.5px;background:var(--line);padding:1px 4px;border-radius:3px}a{color:var(--accent)}
.note{color:var(--mute);font-size:13px}
form.edit{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
form.edit input,form.edit select{font:inherit;font-size:14px;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
form.edit input[name=notes]{flex:1;min-width:180px}form.edit label{font-size:14px}form.edit input[name=count]{width:90px}
#toast{position:fixed;right:18px;bottom:18px;z-index:9;border-left:4px solid var(--strong);box-shadow:0 4px 18px #0004}#toast[hidden]{display:none}
.platform{border-left:4px solid var(--dev);margin-top:12px}.platform p{margin:4px 0 0}
footer{margin-top:40px;color:var(--mute);font-size:13px}
@media print{
 @page{margin:14mm}
 body{background:#fff;color:#000;font-size:11pt}main{max-width:none;padding:0}
 nav,.noprint,.toolbar{display:none!important}
 .card,.f,.disc,.plan>li,details.dom,tr,.step{break-inside:avoid}
 h2{break-after:avoid;margin-top:22px}
 #maturity,#tables{break-before:page}
 details.dom>summary::before{content:""}a{color:#000;text-decoration:none}
 .card,details.dom{border-color:#bbb}
}
"""

JS = """
const R=JSON.parse(document.getElementById('results').textContent);
const $=(s,r=document)=>[...r.querySelectorAll(s)];
$('.filters button').forEach(b=>b.onclick=()=>{
 $('.filters button').forEach(x=>x.classList.toggle('on',x===b));
 const f=b.dataset.f;
 $('.f').forEach(e=>e.hidden=!(f==='all'||e.dataset.s===f));
 $('details.dom').forEach(d=>{d.hidden=!$('.f',d).some(e=>!e.hidden)})});
$('table.sortable').forEach(t=>$('th',t).forEach((th,i)=>th.onclick=()=>{
 const dir=th.dataset.d==='1'?-1:1;$('th',t).forEach(x=>x.dataset.d='');th.dataset.d=dir===1?'1':'-1';
 const tb=t.tBodies[0],val=r=>{const c=r.cells[i];return c.dataset.v!==undefined?c.dataset.v:c.textContent};
 [...tb.rows].sort((a,b)=>{const x=val(a),y=val(b),nx=parseFloat(x),ny=parseFloat(y);
  return (isNaN(nx)||isNaN(ny)?x.localeCompare(y):nx-ny)*dir}).forEach(r=>tb.appendChild(r))}));
function save(name,mime,text){const a=document.createElement('a');a.href='data:'+mime+';charset=utf-8,'+encodeURIComponent(text);a.download=name;a.click()}
const q=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
document.getElementById('dl-csv').onclick=()=>{
 const h=['Ref','Domain','Sub-area','Question','Answer','Status','Source','Score','Evidence','Notes'];
 save('findings.csv','text/csv',[h.map(q).join(',')].concat(R.findings.map(f=>[f.ref,f.domain,f.sub,f.question,f.answer,f.status,f.source,f.score,f.evidence,f.notes].map(q).join(','))).join('\\r\\n'))};
document.getElementById('dl-json').onclick=()=>save('assessment.json','application/json',JSON.stringify(R,null,1));
window.onbeforeprint=()=>$('details').forEach(d=>{d.dataset.o=d.open?'1':'';d.open=true});
window.onafterprint=()=>$('details').forEach(d=>{d.open=d.dataset.o==='1'});
"""


# Only in the served copy. Scoring stays in Python: a save posts the answer and reloads the rebuilt page.
EDIT_JS = """
(()=>{const toast=document.getElementById('toast'),folder=toast.dataset.folder;
history.scrollRestoration='manual';
document.querySelectorAll('form.edit').forEach(f=>{
 const send=async reset=>{
  const body={folder,ref:f.dataset.ref,reset};
  if(!reset)for(const e of f.elements)if(e.name)body[e.name]=e.value;
  const buttons=f.querySelectorAll('button'),err=f.querySelector('.err');
  buttons.forEach(b=>b.disabled=true);err.textContent='';
  let r;try{r=await(await fetch('/api/edit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()}
  catch(e){r={error:'The tool is no longer running. Start it again with: python3 review.py'}}
  if(r.error){err.textContent=r.error;buttons.forEach(b=>b.disabled=false);return}
  sessionStorage.setItem('edited',JSON.stringify({message:r.message,ref:body.ref}));location.reload()};
 f.onsubmit=e=>{e.preventDefault();send(false)};
 const reset=f.querySelector('[data-reset]');if(reset)reset.onclick=()=>send(true)});
const done=JSON.parse(sessionStorage.getItem('edited')||'null');sessionStorage.removeItem('edited');
if(done){const item=document.getElementById('q-'+done.ref);
 if(item){for(let p=item.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;item.scrollIntoView({block:'center',behavior:'instant'})}
 toast.textContent=done.message;toast.hidden=false;setTimeout(()=>toast.hidden=true,6000)}})();
"""


def adv(text):
    """Advice as HTML without the trailing 'See:' line (it is shown as a Documentation link)."""
    return md("\n".join(l for l in text.splitlines() if not l.startswith("See:")))


def pct(x):
    return "n/a" if x is None else f"{round(x * 100)}%"


def chip(r):
    a = r["answer"]
    cls = {"N/A": "NA"}.get(a, a)
    if r["reverse"] and a in ("Yes", "No"):
        cls = "good" if a == "No" else "bad"
    return f'<span class="chip {esc(cls or "")}">{esc(a or "")}</span>'


def ring(score, rating):
    r, c = 52, 2 * 3.14159 * 52
    on = (score or 0) * c
    colour = {"Strong": "strong", "Developing": "dev", "Provisional": "na"}.get(rating, "weak")
    return (f'<svg class="ring" viewBox="0 0 132 132" role="img" aria-label="Code Trust Score {pct(score)}"><circle cx="66" cy="66" r="{r}" fill="none" stroke="var(--line)" stroke-width="12"/>'
            f'<circle cx="66" cy="66" r="{r}" fill="none" stroke="var(--{colour})" stroke-width="12" stroke-dasharray="{on:.1f} {c:.1f}" transform="rotate(-90 66 66)" stroke-linecap="round"/>'
            f'<text x="66" y="74" text-anchor="middle" font-size="26" font-weight="700">{pct(score)}</text>'
            + ('<text class="m" x="66" y="92" text-anchor="middle" font-size="12">provisional</text>' if rating == "Provisional" else "") + '</svg>')


def domain_bars(summary):
    h = 40 * len(summary["domains"]) + 8
    out = [f'<svg viewBox="0 0 640 {h}" width="100%" role="img" aria-label="Score by domain">']
    for i, (name, dm) in enumerate(summary["domains"].items()):
        y = 8 + i * 40
        out.append(f'<text x="0" y="{y + 15}">{esc(name)}</text><rect class="track" x="210" y="{y + 3}" width="300" height="16" rx="8"/>')
        if dm["score"] is None:
            out.append(f'<text class="m" x="218" y="{y + 16}" font-size="12">Not assessed from the API</text>')
        else:
            out.append(f'<rect class="{dm["rating"]}" x="210" y="{y + 3}" width="{max(dm["score"] * 300, 6):.0f}" height="16" rx="8"/>'
                       f'<text x="552" y="{y + 16}" text-anchor="end" font-weight="600">{pct(dm["score"])}</text><text class="m" x="560" y="{y + 16}" font-size="12">{dm["rating"]}</text>')
        out.append(f'<text class="m" x="0" y="{y + 31}" font-size="12">{dm["n"]} of {dm["total"]} questions scored</text>')
    return "".join(out) + "</svg>"


def overview(customer, summary, facts, basics, notes=()):
    s = summary
    lines = "".join(f"<li>{esc(x)}</li>" for x in meaning(s) if x)
    tiles = [("Product", f"{facts['product']}" + (f" {facts['edition']}" if facts["edition"] else "")),
             ("Version", facts["version"] or ("Always current" if facts["product"].endswith("Cloud") else "unknown")),
             ("Lines of code", f"{facts['loc']:,}"), ("Projects", f"{facts['projects']:,}"),
             ("User accounts", "unknown" if facts["users"] is None else f"{facts['users']:,}")]
    collected = dict(basics).get("Collected", "")
    badge = f"<span class='badge'>Maturity level {s['level']} · {esc(s['level_name'])}</span>"
    return (f"<header><h1>Code Trust Review</h1><p class='lead'>{esc(customer)}" + (f" · data collected {esc(collected[:10])}" if collected else "") + "</p></header>"
            f"<section id='overview'><div class='card hero'><div class='headline'>{ring(s['score'], s['rating'])}<b>Code Trust Score</b></div><div>"
            + (f"<ul class='means'>{lines}</ul>{badge}" if s.get("provisional") else f"{badge}<ul class='means'>{lines}</ul>") +
            "</div></div>"
            "<div class='facts'>" + "".join(f"<div><b>{esc(v)}</b><span>{esc(k)}</span></div>" for k, v in tiles) + "</div>"
            + platform_notes_html(notes) + "</section>")


def platform_notes_html(notes):
    if not notes:
        return ""
    return "<div class='card platform'><h3>Platform notes</h3>" + "".join(
        f"<p><strong>{esc(n['title'])}.</strong> {esc(n['text'])} <a href='{esc(n['link'])}' target='_blank' rel='noopener'>Documentation</a></p>"
        for n in notes) + "</div>"


def maturity(s):
    steps = "".join(
        f"<div class='step {'done' if lv < s['level'] else 'now' if lv == s['level'] else 'todo'}'><b>Level {lv}</b>{esc(name)}"
        f"{' (you are here)' if lv == s['level'] else ''}</div>" for lv, name in LEVELS.items())
    b = s["blocked"]
    if not b:
        box = "<div class='card blocker'><b>All maturity checks passed.</b> Keep the evidence below healthy and review it each quarter.</div>"
    else:
        ev = esc(b["evidence"]) or "This could not be assessed from the API."
        todo = adv(b["advice"]) if b["advice"] else "<p class='note'>Confirm the current practice with the team, then close the gap.</p>"
        box = (f"<div class='card blocker'><div class='why'>To reach level {b['gate']} ({esc(LEVELS.get(b['gate'], ''))})</div>"
               f"<h3>{esc(b['ref'])} {esc(b['question'])}</h3><p class='ev'><strong>What we saw:</strong> {ev}</p>"
               f"<div class='adv'><strong>What to do:</strong>{todo}</div></div>")
    return (f"<section id='maturity'><h2>Maturity</h2><p class='lead'>Level 2 is the starting point. Each next level needs one check to pass, in order: "
            f"automated analysis in CI (level 3), a gate that enforces it (level 4), and clear ownership of gates and profiles (level 5).</p>"
            f"<div class='ladder'>{steps}</div>{box}</section>")


def plan_html(plan):
    if not plan:
        return "<section id='plan'><h2>Action plan</h2><p class='lead'>Nothing scored below full marks.</p></section>"
    out = ["<section id='plan'><h2>Action plan</h2><p class='lead'>The most useful changes first: maturity blockers, then weak areas, then the biggest gaps.</p><ol class='plan'>"]
    for a in plan:
        link = f" <a href='{esc(a['link'])}' target='_blank' rel='noopener'>Documentation</a>" if a["link"] else ""
        out.append(f"<li><div class='card'><div class='why'>{esc(a['reason'])}</div><h3>{esc(a['title'])}</h3>"
                   f"<p class='ev'>{esc(a['evidence'])}</p>" + (f"<div class='adv'>{adv(a['advice'])}</div>" if a["advice"] else "") + f"<div>{link}</div></div></li>")
    return "".join(out) + "</ol></section>"


def editor(r, edit, discuss):
    """The answer controls of one question: only in the copy the app serves."""
    if edit is None:
        return ""
    ref, entry = r["ref"], edit["overrides"].get(r["ref"]) or {}
    value = lambda key: esc(str(entry.get(key) or ""))
    if "T" in FLAGS[ref]:
        control = f"<input name='answer' maxlength='300' placeholder='Short answer' value='{value('text')}' aria-label='Answer to {ref}'>"
    else:
        current = manual_answer(ref, entry.get("answer"))
        options = "".join(f"<option{' selected' if o == current else ''}>{o}</option>" for o in ("Yes", "Partial", "No", "N/A"))
        control = (f"<select name='answer' aria-label='Answer to {ref}'><option value=''>{'Skip' if discuss else 'Automatic'}</option>"
                   f"{options}</select>")
    count = ""
    if ref in ("1.2", "1.3"):
        key, label = ("developers", "Number of developers") if ref == "1.2" else ("repos", "Number of repositories")
        count = f"<label>{label} <input name='count' inputmode='numeric' value='{esc(str(edit[key] or ''))}'></label>"
    changed = entry or (count and edit["developers" if ref == "1.2" else "repos"])
    reset = "<button type='button' data-reset>Reset to automatic</button>" if changed else ""
    form = (f"<form class='edit' data-ref='{ref}'>{count}{control}"
            f"<input name='notes' maxlength='500' placeholder='Note (optional)' value='{value('notes')}' aria-label='Note for {ref}'>"
            f"<button type='submit'>Save</button>{reset}<span class='err bad' role='alert'></span></form>")
    if discuss:
        return f"<div class='noprint'>{form}</div>"
    return f"<details class='noprint'><summary class='correct'>Correct this answer</summary>{form}</details>"


def findings_html(rows, summary, edit=None):
    o = ["<section id='findings'><h2>Findings by domain</h2><p class='lead'>Every answered question. Source: <em>auto</em> is read directly, "
         "<em>heuristic</em> is inferred, <em>provided</em> is what you told us, <em>override</em> was set by hand in answers.toml.</p>"
         "<div class='toolbar filters noprint'><button class='on' data-f='all'>All</button><button data-f='attn'>Needs attention</button><button data-f='pass'>Passed</button></div>"]
    for name, dm in summary["domains"].items():
        mine = [r for r in rows if r["domain"] == name and r["status"] != "discuss"]
        head = (f"<span class='chip {dm['rating']}'>{dm['rating']} {pct(dm['score'])}</span>" if dm["score"] is not None else "<span class='chip NA'>Not assessed from the API</span>")
        o.append(f"<details class='dom' open><summary>{esc(name)} {head}<span class='src'>{dm['n']} of {dm['total']} scored</span></summary><div class='body'>")
        if not mine:
            o.append("<p class='note'>No question in this domain could be answered from the API. See Worth discussing.</p>")
        for r in mine:
            st = "noted" if r["status"] == "noted" else "attn" if r["status"] == "scored" and r["score"] < 1 else "pass"
            gate = f" <span class='src'>maturity check for level {r['gate']}</span>" if r["gate"] else ""
            body = f"<p class='ev'>{' · '.join(esc(x) for x in (r['evidence'], r['notes']) if x)}</p>"
            if r["advice"]:
                link = f" <a href='{esc(r['link'])}' target='_blank' rel='noopener'>Documentation</a>" if r["link"] else ""
                body += f"<details><summary>What to do</summary><div class='adv'>{adv(r['advice'])}{link}</div></details>"
            body += editor(r, edit, False)
            o.append(f"<article class='f' id='q-{r['ref']}' data-s='{st}'><h3>{chip(r)}<span><span class='ref'>{esc(r['ref'])}</span> {esc(r['question'])}</span>"
                     f"<span class='src'>{esc(r['source'])}</span>{gate}</h3>{body}</article>")
        o.append("</div></details>")
    return "".join(o) + "</section>"


def discuss_html(rows, edit=None):
    items = [r for r in rows if r["status"] == "discuss"]
    o = ["<section id='discuss'><h2>Worth discussing</h2><p class='lead'>Nothing in the SonarQube API can answer these honestly, so they are not part of the score. "
         "They are good questions for your team and your Sonar advisor.</p>"]
    for r in items:
        seen = esc(r["evidence"]) or "Nothing in the configuration points either way."
        o.append(f"<div class='card disc' id='q-{r['ref']}'><h3><span class='ref'>{esc(r['ref'])}</span> {esc(r['title'])} <span class='src'>{esc(r['domain'])}</span></h3><dl><dt>Question to raise</dt><dd>{esc(r['question'])}</dd>"
                 f"<dt>What we saw</dt><dd>{seen}{' · ' + esc(r['notes']) if r['notes'] else ''}</dd>"
                 f"<dt>Why it matters</dt><dd class='adv'>{md(r['why']) if r['why'] else 'Worth a short conversation.'}</dd></dl>"
                 f"{editor(r, edit, True)}</div>")
    if not items:
        o.append("<p class='note'>Every question could be answered from the API.</p>")
    return "".join(o) + "</section>"


def table(title, cols, rows, note=""):
    """cols: (header, key, kind). Cells carry data-v for sorting."""
    head = "".join(f"<th scope='col'>{esc(h)}</th>" for h, _k, _t in cols)
    body = []
    for r in rows:
        tds = []
        for _h, k, t in cols:
            v = r.get(k)
            shown = "–" if v is None else (f"{v:,}" if t == "num" and isinstance(v, int) else "yes" if v is True else "no" if v is False else str(v))
            tds.append(f"<td class='{'n' if t == 'num' else ''}' data-v='{esc(str(v if v is not None else -1))}'>{esc(shown)}</td>")
        body.append("<tr>" + "".join(tds) + "</tr>")
    return (f"<h3 style='margin-top:22px'>{esc(title)}</h3>" + (f"<p class='note'>{esc(note)}</p>" if note else "")
            + f"<div class='card scroll'><table class='sortable'><thead><tr>{head}</tr></thead><tbody>{''.join(body)}</tbody></table></div>")


def tables_html(t):
    cap = 200
    pr = t["projects"]
    o = ["<section id='tables'><h2>Data views</h2><p class='lead'>Click a column heading to sort.</p>",
         table("Projects", [("Project", "key", "s"), ("Name", "name", "s"), ("Lines of code", "loc", "num"), ("Days since analysis", "days", "num"),
                            ("Stale (over 4 weeks)", "stale", "s"), ("Gate result", "gate", "s"), ("Quality gate", "gateName", "s")], pr[:cap],
               f"Largest {cap} of {len(pr)} projects shown." if len(pr) > cap else f"{len(pr)} projects."),
         table("Quality gates", [("Gate", "name", "s"), ("Type", "kind", "s"), ("Default", "default", "s"), ("Conditions", "conditions", "num"),
                                 ("Projects", "projects", "num"), ("Clean as You Code", "cayc", "s")], t["gates"],
               "Clean as You Code is shown as 'built-in, unused' for built-in gates no project uses: that status says nothing about your setup."),
         table("Quality profiles", [("Profile", "name", "s"), ("Language", "language", "s"), ("Type", "kind", "s"), ("Default", "default", "s"),
                                    ("Projects", "projects", "num"), ("Inherits", "inherits", "s"), ("Sonar way rules missing", "missing", "num")], t["profiles"]),
         "</section>"]
    return "".join(o)


def basics_html(basics):
    rows = "".join(f"<dt>{esc(k)}</dt><dd>{esc(v)}</dd>" for k, v in basics)
    return f"<section id='basics'><h2>Instance details</h2><div class='card disc'><dl>{rows}</dl></div></section>"


def render(rows, summary, basics, customer, tables=None, facts=None, generated="", notes=(), edit=None):
    facts = facts or {"product": "SonarQube", "edition": "", "version": "", "loc": 0, "projects": 0, "users": None}
    tables = tables or {"projects": [], "gates": [], "profiles": []}
    plan = action_plan(rows, summary)
    data = json.dumps(dict(results(customer, rows, summary, facts, plan, generated), platformNotes=list(notes)), default=list).replace("<", "\\u003c")
    nav = "".join(f"<a href='#{i}'>{t}</a>" for i, t in (("overview", "Overview"), ("maturity", "Maturity"), ("domains", "Domains"), ("plan", "Action plan"),
                                                       ("findings", "Findings"), ("discuss", "Worth discussing"), ("tables", "Data")))
    return ("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
            f"<title>Code Trust Review – {esc(customer)}</title><style>{CSS}</style></head><body><main>"
            + overview(customer, summary, facts, basics, notes)
            + f"<nav class='noprint'>{nav}</nav>"
            + maturity(summary)
            + f"<section id='domains'><h2>Score by domain</h2><p class='lead'>Strong is 80% or more, Developing 50% or more, otherwise Weak.</p><div class='card'>{domain_bars(summary)}</div></section>"
            + plan_html(plan) + findings_html(rows, summary, edit) + discuss_html(rows, edit) + tables_html(tables) + basics_html(basics)
            + "<div class='toolbar noprint'><button id='dl-csv'>Download findings (CSV)</button><button id='dl-json'>Download full results (JSON)</button><button onclick='window.print()'>Print or save as PDF</button></div>"
            + f"<footer>Generated from the SonarQube Web API. Scores count only answered questions ({summary['answered']} of {summary['total']})."
            + ("" if edit else " To update answers, run <code>python3 review.py</code> and choose Open a previous review.") + "</footer>"
            + f"<script type='application/json' id='results'>{data}</script><script>{JS}</script>"
            + (f"<div id='toast' class='card' role='status' data-folder='{esc(edit['folder'])}' hidden></div><script>{EDIT_JS}</script>" if edit else "")
            + "</main></body></html>")
