const $=s=>document.querySelector(s);
const WD=['ne','po','út','st','čt','pá','so'];
const parse=d=>{const [y,m,dd]=d.split('-').map(Number);return new Date(y,m-1,dd)};
const fmt=d=>{const t=parse(d);return WD[t.getDay()]+' '+t.getDate()+'. '+(t.getMonth()+1)+'.'};
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const k in props||{}){const v=props[k];
    if(k==='class')e.className=v;else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(v!==false&&v!=null)e.setAttribute(k,v);}
  for(const c of kids.flat()){if(c==null||c===false)continue;e.append(c.nodeType?c:document.createTextNode(c))}
  return e;
}
let key='';try{key=sessionStorage.getItem('adminKey')||''}catch(e){}

function login(msg){
  const inp=h('input',{type:'password',placeholder:'Heslo',autocomplete:'current-password'});
  const go=()=>{key=inp.value;try{sessionStorage.setItem('adminKey',key)}catch(e){}load()};
  inp.addEventListener('keydown',e=>{if(e.key==='Enter')go()});
  $('#app').replaceChildren(...[h('div',{class:'kicker'},'PSA · ADMIN'),h('h1',null,'Seznam přihlášených'),
    msg?h('p',{class:'msg bad'},msg):null,
    h('label',{class:'f'},h('span',null,'Heslo'),inp),h('button',{class:'btn',type:'button',onclick:go},'OTEVŘÍT')].filter(Boolean));
}

// po 10 minutách nečinnosti: zapomenout heslo i načtená data a ukázat přihlášení
function idleOut(){try{sessionStorage.removeItem('adminKey')}catch(e){}key='';lastPeople=[];login('Odhlášeno po 10 minutách nečinnosti.')}

async function load(){
  if(!key)return login();
  $('#app').replaceChildren(h('p',{class:'empty'},'Načítám…'));
  try{
    const r=await fetch('/api/roster',{headers:{'x-admin-key':key},cache:'no-store'});
    if(r.status===401){try{sessionStorage.removeItem('adminKey')}catch(e){}key='';PSAIdle.stop();return login('Špatné heslo.')}
    if(r.status===429)return login('Moc pokusů za sebou. Zkus to za minutu.')
    if(!r.ok)throw new Error();
    const {participants}=await r.json();
    render(participants);
    PSAIdle.start({ping:false,onIdle:idleOut});
  }catch(e){$('#app').replaceChildren(h('p',{class:'msg bad'},'Seznam se nepodařilo načíst.'),h('button',{class:'btn',type:'button',onclick:load},'ZKUSIT ZNOVU'))}
}

let view='dny',lastPeople=[];
const kc=n=>Math.round(n).toLocaleString('cs-CZ').replace(/\u00a0/g,' ')+' Kč';
function money(people){
  const by=new Map();
  for(const p of people){
    const k=(p.email||p.name||'?').toLowerCase();
    if(!by.has(k))by.set(k,{name:p.name,email:p.email,n:0,sum:0});
    const c=by.get(k);c.n+=p.slots.length;c.sum+=p.amount;
  }
  const rows=[...by.values()].sort((a,b)=>b.sum-a.sum||(a.name||'').localeCompare(b.name||'','cs'));
  const total=rows.reduce((a,r)=>a+r.sum,0),n=rows.reduce((a,r)=>a+r.n,0);
  return h('div',null,
    h('div',{class:'sumbox'},h('div',{class:'big'},kc(total)),h('div',{class:'lbl'},'vybráno celkem')),
    h('p',{class:'sub'},rows.length+' klientů · '+n+' zaplacených tréninků'+(n?' · průměr '+kc(total/rows.length)+' na klienta':'')),
    rows.length?h('table',{class:'tbl'},h('thead',null,h('tr',null,h('th',null,'Klient'),h('th',{class:'r'},'Tréninků'),h('th',{class:'r'},'Zaplatil'))),
      h('tbody',null,rows.map(r=>h('tr',null,h('td',null,h('b',null,r.name||r.email||'—')),h('td',{class:'r'},String(r.n)),h('td',{class:'r'},h('b',null,kc(r.sum))))))):h('p',{class:'empty'},'Zatím žádné platby.'),
    h('p',{class:'fine'},'Částky jsou hrubé (před poplatky Stripe).'));
}
function tabs(){
  const t=(id,label)=>h('button',{type:'button',role:'tab','aria-selected':view===id?'true':'false',onclick:()=>{view=id;render(lastPeople)}},label);
  return h('div',{class:'tabs noprint',role:'tablist'},t('dny','Kdo kdy'),t('penize','Peníze'));
}
function render(people){
  lastPeople=people;
  const by=new Map();
  for(const p of people)for(const s of p.slots){
    const k=s.date+' '+String(s.time).padStart(5,'0');
    if(!by.has(k))by.set(k,{date:s.date,time:s.time,list:[]});
    by.get(k).list.push(p);
  }
  const groups=[...by.entries()].sort((a,b)=>a[0]<b[0]?-1:1).map(x=>x[1]);
  const app=$('#app');
  const copyTxt=groups.map(g=>fmt(g.date)+' '+g.time+' ('+g.list.length+')\n'+g.list.map(p=>'  '+(p.name||p.email)+(p.phone?' · '+p.phone:'')).join('\n')).join('\n\n');
  const cp=h('button',{class:'btn ghost',type:'button'},'KOPÍROVAT SEZNAM');
  cp.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(copyTxt);cp.textContent='ZKOPÍROVÁNO'}catch(e){cp.textContent='NEPODAŘILO SE'}});
  if(view==='penize')return app.replaceChildren(h('div',{class:'kicker'},'PSA · ADMIN'),h('h1',null,'Přehled plateb'),tabs(),money(people),h('div',{class:'row2 noprint',style:'margin:14px 0'},h('button',{class:'btn ghost',type:'button',onclick:load},'OBNOVIT')));
  app.replaceChildren(
    h('div',{class:'kicker'},'PSA · ADMIN'),
    h('h1',null,'Seznam přihlášených'),
    tabs(),
    h('p',{class:'sub'},people.length+' zaplacených přihlášek · '+groups.reduce((a,g)=>a+g.list.length,0)+' účastí celkem'),
    h('div',{class:'row2 noprint',style:'margin:12px 0'},cp,h('button',{class:'btn ghost',type:'button',onclick:load},'OBNOVIT')),
    ...(groups.length?groups.map(g=>h('section',null,
      h('h2',null,fmt(g.date).toUpperCase()+' · '+g.time+' · '+g.list.length+'×'),
      h('table',{class:'tbl'},h('tbody',null,g.list.map(p=>h('tr',null,h('td',null,h('b',null,p.name||'—')),h('td',null,p.phone||''),h('td',null,p.email||'')))))))
    :[h('p',{class:'empty'},'Zatím žádné zaplacené přihlášky.')])
  );
}
load();
