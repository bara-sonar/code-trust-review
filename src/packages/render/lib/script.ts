// The script of the dashboard page: filtering, sorting and downloads.
export const JS = String.raw`
const $=(s,r=document)=>[...r.querySelectorAll(s)];
const results=()=>JSON.parse(document.getElementById('results').textContent);
// Number filters: 42, >100, >=100, <30, <=30 or 10-50. Anything else is ignored and marked invalid.
function range(s){
 s=s.replace(/[ ,]/g,'');
 let m=s.match(/^([0-9]+(?:[.][0-9]+)?)-([0-9]+(?:[.][0-9]+)?)$/);
 if(m)return n=>n>=Math.min(m[1],m[2])&&n<=Math.max(m[1],m[2]);
 m=s.match(/^(>=|<=|>|<|=)?([0-9]+(?:[.][0-9]+)?)$/);
 if(!m)return null;
 const v=+m[2];
 return {'>':n=>n>v,'<':n=>n<v,'>=':n=>n>=v,'<=':n=>n<=v}[m[1]]||(n=>n===v)}
// Also called for sections the offline report redraws after an edit.
function wire(root){
 $('.filters button',root).forEach(b=>b.onclick=()=>{
  $('.filters button').forEach(x=>x.classList.toggle('on',x===b));
  const f=b.dataset.f;
  $('.f').forEach(e=>e.hidden=!(f==='all'||e.dataset.s===f));
  $('details.dom').forEach(d=>{d.hidden=!$('.f',d).some(e=>!e.hidden)})});
 $('table.sortable',root).forEach(t=>$('th',t).forEach((th,i)=>th.onclick=()=>{
  const dir=th.dataset.d==='1'?-1:1;$('th',t).forEach(x=>x.dataset.d='');th.dataset.d=dir===1?'1':'-1';
  const tb=t.tBodies[0],val=r=>{const c=r.cells[i];return c.dataset.v!==undefined?c.dataset.v:c.textContent};
  [...tb.rows].sort((a,b)=>{const x=val(a),y=val(b),nx=parseFloat(x),ny=parseFloat(y);
   return (isNaN(nx)||isNaN(ny)?x.localeCompare(y):nx-ny)*dir}).forEach(r=>tb.appendChild(r))}));
 $('.datatable',root).forEach(box=>{
  const t=box.querySelector('table'),heads=t.tHead.rows[0].cells,controls=$('.colfilters input,.colfilters select',t);
  const apply=()=>{
   const tests=controls.map((c,i)=>{
    const type=heads[i].dataset.type,want=c.value;
    if(type==='choice')return want&&(s=>s===want);
    if(type==='text')return want.trim()&&(s=>s.toLowerCase().includes(want.trim().toLowerCase()));
    const ok=range(want);c.setAttribute('aria-invalid',!ok&&!!want.trim());
    return ok&&(s=>ok(parseFloat(s.replace(/,/g,''))))});
   const rows=[...t.tBodies[0].rows];
   rows.forEach(r=>r.hidden=!tests.every((f,i)=>!f||f(r.cells[i].textContent)));
   box.querySelector('.count').textContent=rows.filter(r=>!r.hidden).length+' of '+rows.length+' rows'};
  controls.forEach(c=>c.oninput=apply);
  box.querySelector('.clear').onclick=()=>{controls.forEach(c=>c.value='');apply()};
  apply()});
}
wire(document);
function save(name,mime,text){const a=document.createElement('a');a.href='data:'+mime+';charset=utf-8,'+encodeURIComponent(text);a.download=name;a.click()}
// A leading quote stops a spreadsheet from running a note as a formula.
const q=v=>{let s=String(v==null?'':v);if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"'};
document.getElementById('dl-csv').onclick=()=>{
 const h=['Ref','Domain','Sub-area','Capability question','What a "Yes" looks like','Answer','Score','Evidence / Notes','Priority'];
 save('findings.csv','text/csv',[h.map(q).join(',')].concat(results().findings.map(f=>[f.ref,f.domain,f.sub,f.question,f.looks,f.answer,f.score,[f.evidence,f.notes].filter(x=>x).join(' '),''].map(q).join(','))).join('\r\n'))};
document.getElementById('dl-json').onclick=()=>save('assessment.json','application/json',JSON.stringify(results(),null,1));
window.onbeforeprint=()=>$('details').forEach(d=>{d.dataset.o=d.open?'1':'';d.open=true});
window.onafterprint=()=>$('details').forEach(d=>{d.open=d.dataset.o==='1'});
`;
