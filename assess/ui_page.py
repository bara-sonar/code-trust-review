"""The setup and progress page served by assess/ui.py. Self-contained, in the dashboard's style."""
import html
from itertools import groupby

from .checks import NO_SIGNAL, NOTE_HINTS
from .render import CSS


def question_fields():
    """One collapsed group per domain with a compact control and a note for each question the API cannot answer."""
    out = []
    for domain, questions in groupby(NO_SIGNAL, key=lambda q: q[1]):
        questions = list(questions)
        out.append(f"<details><summary>{html.escape(domain)} ({len(questions)})</summary>")
        for ref, _domain, _sub, question, _flags, looks in questions:
            control = (f'<select data-q="{ref}" id="q-{ref}" aria-describedby="y-{ref}"><option value="">Skip</option><option>Yes</option>'
                       '<option>Partial</option><option>No</option><option>N/A</option></select>')
            out.append(f'<label for="q-{ref}">{ref} {html.escape(question)}</label>'
                       f'<p class="help" id="y-{ref}">What a Yes looks like: {html.escape(looks)}</p>{control}'
                       f'<input class="note" data-note="{ref}" maxlength="500" placeholder="{html.escape(NOTE_HINTS.get(ref, "Note (optional)"))}" aria-label="Note for {ref}">')
        out.append("</details>")
    return "".join(out)


FORM_CSS = """
main{max-width:640px}h1{font-size:25px}
label{display:block;font-weight:600;margin:14px 0 4px}label .opt{font-weight:400;color:var(--mute)}
input,select{width:100%;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
input:focus-visible,select:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.help{font-size:13px;color:var(--mute);margin:5px 0 0}
.toggle{display:flex;gap:8px}
.toggle button{flex:1;padding:8px}
details{margin-top:18px}summary{cursor:pointer;color:var(--accent)}
h3.part{margin-top:24px}#previous{margin-top:18px}input.note{margin-top:6px;font-size:13.5px}
.actions{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}.actions button{padding:8px 20px}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent);font-weight:600}
button:disabled{opacity:.55;cursor:default}
.msg{margin-top:14px;border-left:4px solid var(--accent)}.msg.error{border-color:var(--weak)}.msg.warn{border-color:var(--dev)}.msg.ok{border-color:var(--strong)}
.stages{list-style:none;padding:0;margin:0}.stages li{padding:6px 0;color:var(--mute)}
.stages li::before{content:"\\25CB";display:inline-block;width:24px}
.stages li.done{color:var(--ink)}.stages li.done::before{content:"\\2713";color:var(--strong)}
.stages li.now{color:var(--ink);font-weight:600}.stages li.now::before{content:"\\25CF";color:var(--accent)}
progress{width:100%;accent-color:var(--accent)}
[hidden]{display:none!important}
"""

BODY = """
<header><h1>Code Trust Review</h1><p class="lead">Connect to your SonarQube. The review only reads; it changes nothing.</p></header>

<section id="setup">
<form class="card" id="form" novalidate autocomplete="off">
<div class="toggle" role="group" aria-label="Product">
<button type="button" class="on" data-product="server" aria-pressed="true">SonarQube Server</button>
<button type="button" data-product="cloud" aria-pressed="false">SonarQube Cloud</button></div>

<div id="server-fields"><label for="url">Server URL</label><input id="url" inputmode="url" placeholder="sonarqube.example.com" spellcheck="false">
<p class="help">With or without http:// or https://. Without it, https is tried first.</p>
<details><summary>Self-signed certificate</summary>
<label for="ca_file">CA certificate file <span class="opt">(PEM)</span></label><input id="ca_file" placeholder="/full/path/to/certificate.pem" spellcheck="false"></details></div>
<div id="cloud-fields" hidden>
<label for="region">Region</label><select id="region"><option value="eu">EU: sonarcloud.io</option><option value="us">US: sonarqube.us</option></select>
<label for="org">Organisation key</label><input id="org" spellcheck="false"></div>

<label for="token">Token</label><input id="token" type="password" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true">
<p class="help">Create a <b>user token</b> at <a id="token-link" target="_blank" rel="noopener noreferrer">your SonarQube</a><span id="token-where"></span>.
It needs the <b id="permission">Administer System</b> permission.<br>
The token stays on this computer, is only sent to your SonarQube, and is never saved.</p>

<label for="company">Company name <span class="opt">(optional)</span></label><input id="company" maxlength="100">
<p class="help">Shown on the report. Defaults to the server name or organisation key.</p>

<h3 class="part">Additional details</h3>
<p class="help">Optional. These help tailor the report: the SonarQube API cannot see them.</p>
<label for="developers">Number of developers</label><input id="developers" inputmode="numeric">
<label for="repos">Number of repositories in your DevOps platform</label><input id="repos" inputmode="numeric">
__QUESTIONS__
<details><summary>Performance</summary>
<label for="sample">Projects to examine in depth (default 30)</label><input id="sample" inputmode="numeric" placeholder="30">
<p class="help">The tool reads every project, and runs a deeper check on the most recently analysed ones (branches, pull requests,
gate enforcement, New Code). More takes longer on large instances.</p></details>

<div class="actions"><button type="submit" class="primary" id="run">Run review</button><button type="button" id="check">Check connection</button><button type="button" id="finish">Finish</button></div>
<div id="message" class="card msg" role="alert" hidden></div>
</form>
<div class="card" id="previous" hidden><h3>Open a previous review</h3>
<p class="help">From the data saved on this computer: no token needed, and SonarQube is not contacted. You can answer or correct questions in the report.</p>
<div class="actions" id="reviews"></div></div>
</section>

<section id="progress" hidden>
<div class="card"><h3 id="progress-title">Running the review</h3><ul class="stages" id="stages"></ul>
<div id="deep" hidden><p class="help" id="deep-text"></p><progress id="bar" max="1" value="0"></progress></div>
<p class="help" id="folder"></p></div>
<div id="run-warning" class="card msg warn" hidden></div>
<div id="run-error" class="card msg error" role="alert" hidden></div>
<div class="actions"><button type="button" id="back" hidden>Back to setup</button></div>
</section>
"""

JS = """
const $=id=>document.getElementById(id);
const FIELDS=['url','region','org','token','company','developers','repos','sample','ca_file'];
const GONE='The tool is no longer running. Start it again with: python3 review.py';
let product='server', held='';
history.replaceState(null,'','/');

function host(){return $('region').value==='us'?'https://sonarqube.us':'https://sonarcloud.io'}
function help(){
 let base=product==='cloud'?host():$('url').value.trim().replace(/\\/+$/,'');
 if(base&&!base.includes('://'))base='https://'+base;
 const ok=/^https?:\\/\\/[^\\/\\s]+/.test(base), link=$('token-link');
 if(ok){link.href=base+'/account/security';link.textContent=base+'/account/security'}
 else{link.removeAttribute('href');link.textContent='<your server URL>/account/security'}
 $('token-where').textContent=' (My Account, then Security)';
 $('permission').textContent=product==='cloud'?'organisation admin':'Administer System';
}
document.querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>{
 product=b.dataset.product;
 document.querySelectorAll('[data-product]').forEach(x=>{x.classList.toggle('on',x===b);x.setAttribute('aria-pressed',x===b)});
 $('server-fields').hidden=product!=='server';$('cloud-fields').hidden=product!=='cloud';message();help()});
$('url').oninput=help;$('region').onchange=help;help();

function message(kind,text){const m=$('message');m.hidden=!text;m.className='card msg '+(kind||'');m.textContent=text||''}
function busy(on){['run','check','finish'].forEach(i=>$(i).disabled=on)}
function values(){const v={product,answers:{}};FIELDS.forEach(i=>v[i]=$(i).value);
 document.querySelectorAll('[data-q]').forEach(e=>{const r=e.dataset.q,a=e.value.trim(),n=document.querySelector('[data-note="'+r+'"]').value.trim();
  if(a||n)v.answers[r]={answer:a,notes:n}});
 return v}
async function post(path,body){
 try{const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return await r.json()}catch(e){return {error:GONE}}
}
$('check').onclick=async()=>{
 busy(true);message('','Checking the connection…');
 const r=await post('/api/check',values());busy(false);
 if(r.error)message('error',r.error);else if(r.warning)message('warn',r.warning);else message('ok','Connected. The token is valid and has the rights needed.');
};
$('form').onsubmit=async e=>{
 e.preventDefault();busy(true);message('','Checking the connection…');
 const r=await post('/api/run',values());busy(false);
 if(r.error&&!r.running){message('error',r.error);return}
 held=$('token').value;$('token').value='';message();show(true);poll();
};
function show(running){$('setup').hidden=running;$('progress').hidden=!running;
 if(running){$('back').hidden=true;$('run-error').hidden=true;$('progress-title').textContent='Running the review'}}
$('back').onclick=()=>{$('token').value=held;show(false)};
function failed(text){$('progress-title').textContent='The review did not finish';$('run-error').textContent=text;$('run-error').hidden=false;$('back').hidden=false}

function paint(s){
 $('stages').replaceChildren(...s.stages.map((label,i)=>{const li=document.createElement('li');li.textContent=label;
  li.className=s.state==='done'||i<s.stage?'done':i===s.stage?'now':'';return li}));
 $('deep').hidden=!s.total;
 if(s.total){$('bar').max=s.total;$('bar').value=s.done;$('deep-text').textContent='Project '+s.done+' of '+s.total}
 $('folder').textContent=s.folder?'Saving to '+s.folder:'';
 $('run-warning').hidden=!s.warning;$('run-warning').textContent=s.warning||'';
}
async function status(){try{const r=await fetch('/api/status');return await r.json()}catch(e){return null}}
async function poll(){
 const s=await status();
 if(!s){failed(GONE);return}
 if(s.state==='idle'){setTimeout(poll,500);return}
 paint(s);
 if(s.state==='done')location.assign('/report/report.html');
 else if(s.state==='error')failed(s.message);
 else setTimeout(poll,700);
}
$('finish').onclick=async()=>{
 const r=await post('/api/finish',{});
 if(r.error){message('error',r.error);return}
 document.querySelector('main').textContent='Finished. The tool has stopped; you can close this tab.';
};
status().then(s=>{if(s&&s.state==='running'){show(true);poll()}});
fetch('/api/reviews').then(r=>r.json()).then(r=>{
 $('previous').hidden=!r.reviews.length;
 $('reviews').replaceChildren(...r.reviews.map(name=>{const b=document.createElement('button');b.type='button';b.textContent=name;
  b.onclick=async()=>{const r=await post('/api/open',{folder:name});if(r.error)message('error',r.error);else location.assign('/report/report.html')};
  return b}))}).catch(()=>{});
"""

SETUP_PAGE = ("<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
              f"<title>Code Trust Review</title><style>{CSS}{FORM_CSS}</style></head><body><main>{BODY.replace('__QUESTIONS__', question_fields())}</main><script>{JS}</script></body></html>")


def report_bar(folder, warning):
    """Shown above the report when this tool serves it (both arguments already escaped)."""
    note = f"<div>{warning}</div>" if warning else ""
    return ("<div class='card noprint' style='margin-bottom:18px'>"
            f"<div>Files saved in <code>{folder}</code></div>{note}"
            "<div class='toolbar' style='margin-bottom:0'><a class='btn' href='/'>Run another review</a>"
            "<button id='finish'>Finish</button></div></div>"
            "<script>document.getElementById('finish').onclick=()=>fetch('/api/finish',{method:'POST',"
            "headers:{'Content-Type':'application/json'},body:'{}'}).then(()=>{document.getElementById('finish').textContent="
            "'Stopped. You can close this tab.'},()=>{document.getElementById('finish').textContent='Already stopped'})</script>")
