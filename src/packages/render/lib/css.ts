export const CSS = String.raw`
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
.Strong{color:var(--strong)}.Developing{color:var(--dev)}.Weak{color:var(--weak)}.Yes,.good{color:var(--strong)}.Partial{color:var(--dev)}.No,.bad{color:var(--weak)}.NA{color:var(--na)}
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
.looks{font-size:13.5px;margin:4px 0}.src{font-size:12px;color:var(--mute);font-weight:400}.ref{color:var(--mute);font-weight:400}
.f details summary{cursor:pointer;color:var(--accent);font-size:14px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
button,.btn{font:inherit;font-size:14px;padding:5px 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--ink);cursor:pointer}
button.on{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}button:focus-visible,a:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.disc{margin:10px 0}.disc dl{display:grid;grid-template-columns:130px 1fr;gap:4px 12px;margin:8px 0 0;font-size:14px}.disc dt{color:var(--mute)}.disc dd{margin:0}
@media(max-width:560px){.disc dl{grid-template-columns:1fr}}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:13.5px}
th,td{text-align:left;padding:7px 9px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--mute);font-weight:600;white-space:nowrap}table.sortable th{cursor:pointer}table.sortable th:hover{color:var(--accent)}
.pick{border:0;background:none;color:var(--mute);padding:0 3px;font-size:13px;vertical-align:baseline}
.pick[aria-expanded=true]{color:var(--accent)}
.on-count{display:inline-block;min-width:16px;border-radius:99px;background:var(--accent);color:var(--accent-ink);font-size:11px;line-height:16px;margin-left:3px}
.chiprow td{padding:6px 9px}.pickchip{font-size:12.5px;padding:1px 10px;margin:2px 6px 2px 0;border-color:var(--accent);font-weight:400}
.popover{position:absolute;z-index:8;width:300px;padding:10px;display:flex;flex-direction:column;gap:8px;box-shadow:0 8px 28px #0005;font-size:13.5px}
.popover label{color:var(--mute);font-size:12.5px}.popover input{display:block;width:100%;font:inherit;font-size:13.5px;padding:5px 8px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--ink)}
.popover input[aria-invalid=true]{border-color:var(--weak)}.popover .acts,.popover .pages{display:flex;gap:6px;justify-content:space-between;align-items:center}
.popover button{font-size:12.5px;padding:3px 10px}.popover button:disabled{opacity:.45;cursor:default}
.popover ul{list-style:none;margin:0;padding:0;max-height:260px;overflow-y:auto}
.popover li{display:flex;gap:8px;padding:3px 4px;border-radius:5px;cursor:pointer;align-items:baseline}
.popover li:hover,.popover li:focus-visible{background:var(--line);outline:none}.popover li[aria-disabled=true]{opacity:.55;cursor:default}
.popover .value{flex:1;overflow-wrap:anywhere}.popover .n{color:var(--mute);font-variant-numeric:tabular-nums}
.tabletools{margin:4px 0 6px}.clear{border:0;padding:0;background:none;color:var(--accent);text-decoration:underline;font-size:13px;margin-left:10px}
.printfilters{display:none;margin:0 0 6px}
td.n{white-space:nowrap;font-variant-numeric:tabular-nums}code{font-size:12.5px;background:var(--line);padding:1px 4px;border-radius:3px}a{color:var(--accent)}
.note{color:var(--mute);font-size:13px}
[hidden]{display:none!important}
form.edit{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px}
form.edit input,form.edit select{font:inherit;font-size:14px;padding:5px 8px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}
form.edit input[name=notes]{flex:1;min-width:180px}form.edit label{font-size:14px}form.edit input[name=count]{width:90px}
.flash{font-size:14px;font-weight:600;color:var(--accent);margin-left:auto}.save{font-size:13px;color:var(--mute)}.head{display:contents}
.platform{border-left:4px solid var(--dev);margin-top:12px}.platform p{margin:4px 0 0}
footer{margin-top:40px;color:var(--mute);font-size:13px}
@media print{
 @page{margin:14mm}
 body{background:#fff;color:#000;font-size:11pt}main{max-width:none;padding:0}
 nav,.noprint,.toolbar{display:none!important}
 .popover,.pick,.chiprow{display:none!important}.printfilters{display:block}
 .card,.f,.disc,.plan>li,details.dom,tr,.step{break-inside:avoid}
 h2{break-after:avoid;margin-top:22px}
 #maturity,#tables{break-before:page}
 details.dom>summary::before{content:""}a{color:#000;text-decoration:none}
 .card,details.dom{border-color:#bbb}
}
`;
