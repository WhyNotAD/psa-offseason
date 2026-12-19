const $=s=>document.querySelector(s);
const WD=['ne','po','út','st','čt','pá','so'];
const parse=d=>{const [y,m,dd]=d.split('-').map(Number);return new Date(y,m-1,dd)};
const fmt=d=>{const t=parse(d);return t.getDate()+'. '+(t.getMonth()+1)+'.'};
const wday=d=>WD[parse(d).getDay()];
const mondayOf=d=>{const t=parse(d);t.setDate(t.getDate()-((t.getDay()+6)%7));return t};
const money=n=>Number(n).toLocaleString('cs-CZ')+' Kč';
const rangeFmt=(a,b)=>{if(a===b)return fmt(a);const ta=parse(a),tb=parse(b);if(ta.getMonth()===tb.getMonth())return ta.getDate()+'. – '+tb.getDate()+'. '+(tb.getMonth()+1)+'.';return fmt(a)+' – '+fmt(b)};
const plural=n=>n===1?'trénink':(n>=2&&n<=4?'tréninky':'tréninků');
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const k in props||{}){const v=props[k];
    if(k==='class')e.className=v;else if(k==='value')e.value=v;
    else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v);}
  for(const c of kids.flat()){if(c==null||c===false)continue;e.append(c.nodeType?c:document.createTextNode(c))}
  return e;
}
function toast(t){const e=h('div',{class:'toast',role:'status'},t);document.body.append(e);setTimeout(()=>e.remove(),2200)}


const nowMs=()=>(window.__psaNow?window.__psaNow():Date.now());
function pragueOff(ms){
  const t=Math.floor(ms/60000)*60000;
  const f=new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Prague',hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric'});
  const p=Object.fromEntries(f.formatToParts(new Date(t)).map(x=>[x.type,x.value]));
  return (Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute)-t)/60000;
}
function cutoffMs(date,hour){
  const [y,m,d]=date.split('-').map(Number);
  const g=Date.UTC(y,m-1,d-1,hour,0),o1=pragueOff(g),o2=pragueOff(g-o1*60000);
  return g-o2*60000;
}
const noCutoff=()=>cfg.cutoffHour===null;
const isClosed=d=>!noCutoff()&&nowMs()>=cutoffMs(d,cfg.cutoffHour??20);
const cutLabel=()=>(cfg.cutoffHour??20)>=24?'o půlnoci před dnem tréninku':'den předem v '+(cfg.cutoffHour??20)+':00';

let cfg,me=null,paid={},paidCount=0,sel={},btns=[],R={},busy=false;
const maxLeft=()=>Math.max(0,cfg.maxSessions-paidCount);
// Dva dny po sobě nejdou kombinovat: den vedle vybraného nebo zaplaceného je zablokovaný.
const shift=(d,n)=>{const t=new Date(d+'T12:00:00Z');t.setUTCDate(t.getUTCDate()+n);return t.toISOString().slice(0,10)};
const noAdj=()=>cfg.noAdjacentDays!==false;
const taken=d=>sel[d]!==undefined||paid[d]!==undefined;
const blocked=d=>noAdj()&&!taken(d)&&(taken(shift(d,-1))||taken(shift(d,1)));

function refresh(){
  const n=Object.keys(sel).length;
  for(const x of btns){
    const on=sel[x.date]===x.time;
    x.b.setAttribute('aria-pressed',on?'true':'false');
    x.b.classList.toggle('on',on);
    x.b.disabled=!!paid[x.date]||(sel[x.date]===undefined&&(n>=maxLeft()||blocked(x.date)));
  }
  for(const d in cells){
    const x=cells[d],t=paid[d]||sel[d];
    x.c.classList.toggle('paid',!!paid[d]);x.c.classList.toggle('sel',!paid[d]&&sel[d]!==undefined);x.c.classList.toggle('act',d===active);x.c.classList.toggle('blocked',blocked(d));
    if(t){x.dots.replaceChildren((paid[d]?'✓ ':'')+t)}else if(x.dots.firstChild===null||x.dots.firstChild.nodeType===3){x.dots.replaceChildren(...Array.from({length:x.n},()=>h('i',null)))}
  }
  if(R.note)R.note.textContent=active&&blocked(active)?'Tenhle den nejde vybrat, protože máš trénink den před nebo po.':'';
  R.list.replaceChildren(...Object.keys(sel).sort().map(d=>h('li',null,wday(d)+' '+fmt(d)+' v '+sel[d])));
  R.empty.style.display=n?'none':'';
  R.cnt.textContent=n+' '+plural(n);
  R.tot.textContent=money(n*cfg.price);
  R.pay.disabled=!n||busy;
  if(!R.keepMsg){
    if(!n)R.msg.textContent=maxLeft()?'Vyber aspoň jeden termín.':'Máš zaplacený plný počet tréninků.';
    else R.msg.textContent=me?'Platíš jako '+me.name+'. Platbu zpracovává Stripe.':'K platbě se nejdřív přihlásíš nebo zaregistruješ. Výběr ti zůstane.';
  }
}
function pick(date,time){
  R.keepMsg=false;R.msg.className='msg';
  if(sel[date]===time)delete sel[date];
  else{
    if(sel[date]===undefined&&blocked(date)){toast('Nejde vybrat dva dny po sobě.');return}
    if(sel[date]===undefined&&Object.keys(sel).length>=maxLeft()){toast('Maximum je '+cfg.maxSessions+' tréninků.');return}
    sel[date]=time;
  }
  refresh();
}
function termsBox(){
  if(!cfg.terms)return null;
  const cb=h('input',{type:'checkbox',id:'tc',onchange:()=>{R.keepMsg=false;R.msg.className='msg';refresh()}});
  return h('div',{class:'terms'},h('label',{for:'tc'},cb,' Souhlasím s podmínkami'),h('details',null,h('summary',null,'Přečíst podmínky'),h('p',null,cfg.terms)));
}
function say(t,bad){R.keepMsg=true;R.msg.className='msg'+(bad?' bad':'');R.msg.textContent=t}
async function pay(){
  if(busy||!Object.keys(sel).length)return;
  if(cfg.terms&&!document.getElementById('tc').checked){say('Potvrď prosím souhlas s podmínkami.',true);R.terms.scrollIntoView({block:'center',behavior:'smooth'});return}
  if(!me){try{sessionStorage.setItem('psa_sel',JSON.stringify(sel))}catch(e){}location.href='/login.html?next=/';return}
  busy=true;R.pay.textContent='PŘESMĚROVÁVÁM…';refresh();
  try{
    const r=await fetch('/api/checkout',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({terms:!!cfg.terms,slots:Object.entries(sel).map(([date,time])=>({date,time}))})});
    const d=await r.json().catch(()=>({}));
    if(r.status===401){try{sessionStorage.setItem('psa_sel',JSON.stringify(sel))}catch(e){}location.href='/login.html?next=/';return}
    if(!r.ok||!d.url){
      const m={already_paid:'Některý z vybraných dnů už máš zaplacený. Obnov stránku.',max:'Překročil bys maximum '+cfg.maxSessions+' tréninků.',invalid_slot:'Některý termín už neplatí. Obnov stránku.',closed:'Některý z dnů se už zavřel (uzávěrka je '+cutLabel()+'). Obnov stránku.',terms:'Potvrď prosím souhlas s podmínkami.',adjacent:'Nejde kombinovat dva dny po sobě. Uprav výběr a zkus to znovu.'}[d.error];
      throw new Error(m||'chyba');
    }
    location.href=d.url;
  }catch(e){
    busy=false;R.pay.textContent='ZAPLATIT A DOKONČIT';
    say(e.message&&e.message!=='chyba'?e.message:'Platbu se nepodařilo vytvořit. Zkus to znovu, nebo nám napiš'+(cfg.contact?' na '+cfg.contact:'')+'.',true);
    refresh();
  }
}
async function logout(){try{await fetch('/api/logout',{method:'POST'})}catch(e){}location.reload()}
// po 10 minutách nečinnosti: odhlásit, výběr si zapamatovat a po novém přihlášení obnovit
async function idleOut(){try{sessionStorage.setItem('psa_sel',JSON.stringify(sel))}catch(e){}try{await fetch('/api/logout',{method:'POST'})}catch(e){}location.href='/login.html?next=/&idle=1'}

const MONTHS=['Leden','Únor','Březen','Duben','Květen','Červen','Červenec','Srpen','Září','Říjen','Listopad','Prosinec'];
const WDLONG=['neděle','pondělí','úterý','středa','čtvrtek','pátek','sobota'];
let active=null,cells={};
function renderPanel(){
  const box=R.panel;btns=[];
  if(!active){box.replaceChildren(h('p',{class:'hint'},'Klepni na den s tečkou a vyber čas.'));refresh();return}
  const day=cfg.days.find(d=>d.date===active);
  const t=parse(active);
  box.replaceChildren(h('div',{class:'ph'},h('b',null,WDLONG[t.getDay()]+' '+fmt(active)),h('span',null,'vyber čas')),
    R.note=h('p',{class:'hint'}),
    h('div',{class:'times'},day.times.map(time=>{
      const isPaid=paid[active]===time;
      const b=h('button',{class:'slot'+(isPaid?' paid':''),type:'button','aria-pressed':'false',onclick:()=>pick(active,time)},time,isPaid?h('span',{class:'tag'},'zaplaceno ✓'):null);
      btns.push({b,date:active,time});return b;
    })));
  refresh();
}
function build(){
  const w=h('main',{class:'wrap'});
  w.append(...[
    h('nav',{class:'nav'},me?[h('a',{href:'/ucet.html'},'Můj účet · '+me.name),h('button',{class:'linkbtn',type:'button',onclick:logout},'Odhlásit')]:[h('a',{href:'/login.html?next=/'},'Přihlásit se / Registrace')]),
    h('div',{class:'kicker'},cfg.org.toUpperCase()),
    h('h1',null,cfg.title),
    h('p',{class:'sub'},cfg.subtitle),
    cfg.location?h('p',{class:'loc'},'📍 '+cfg.location):null,
    h('p',{class:'facts'},money(cfg.price)+' / trénink · 1 trénink za den · '+(noAdj()?'ne dva dny po sobě · ':'')+'max. '+cfg.maxSessions)
  ].filter(Boolean));
  const real=cfg.days.filter(d=>d.times&&d.times.length).slice().sort((a,b)=>a.date<b.date?-1:1);
  if(!real.length)w.append(h('p',{class:'empty'},'Termíny se připravují.'));
  else{
    const byDate=new Map(real.map(d=>[d.date,d]));
    const end=real[real.length-1].date;
    const all=[];
    for(let dt=new Date(real[0].date+'T12:00:00Z');;dt.setUTCDate(dt.getUTCDate()+1)){
      const iso=dt.toISOString().slice(0,10);all.push(iso);if(iso>=end)break;
    }
    const months=new Map();
    for(const d of all){const k=d.slice(0,7);if(!months.has(k))months.set(k,[]);months.get(k).push(d)}
    const cal=h('div',{class:'cal'});
    for(const [k,list] of months){
      const first=parse(list[0]);
      const grid=h('div',{class:'cgrid'},['po','út','st','čt','pá','so','ne'].map(x=>h('div',{class:'cwd'},x)));
      for(let i=0;i<(first.getDay()+6)%7;i++)grid.append(h('div',{class:'cgap'}));
      for(const d of list){
        const day=byDate.get(d);
        const num=parse(d).getDate();
        if(!day){grid.append(h('div',{class:'cal-day off','aria-label':fmt(d)+' volno'},h('span',{class:'n'},num),h('span',{class:'m'},'volno')));continue}
        if(isClosed(d)&&!paid[d]){grid.append(h('div',{class:'cal-day off closed','aria-label':fmt(d)+' uzavřeno'},h('span',{class:'n'},num),h('span',{class:'m'},'zavřeno')));continue}
        const dots=h('span',{class:'m'},day.times.map(()=>h('i',null)));
        const c=h('button',{class:'cal-day',type:'button','aria-label':WDLONG[parse(d).getDay()]+' '+fmt(d),onclick:()=>{active=d;renderPanel();refresh()}},h('span',{class:'n'},num),dots);
        cells[d]={c,dots,n:day.times.length};grid.append(c);
      }
      cal.append(h('div',{class:'cmonth'},MONTHS[first.getMonth()]+' '+first.getFullYear()),grid);
    }
    w.append(cal,R.panel=h('div',{class:'panel'}),h('p',{class:'fine'},(noCutoff()?'Šedé dny jsou volno.':'Uzávěrka dne: '+cutLabel()+'. Šedé dny jsou volno nebo už zavřené.')+(noAdj()?' Dva dny po sobě nejdou vybrat.':'')));
  }
  R.list=h('ul',{class:'chosen'});
  R.empty=h('p',{class:'empty'},'Zatím nic nevybráno.');
  R.msg=h('p',{class:'msg'});
  w.append(h('section',{class:'box'},
    h('b',null,'Tvůj výběr'),R.empty,R.list,R.terms=termsBox(),R.msg,
    h('p',{class:'fine'},'Cena se počítá automaticky podle počtu vybraných tréninků. Zaplacené tréninky uvidíš v sekci Můj účet.')));
  R.cnt=h('span',null,'');R.tot=h('b',null,'');
  R.pay=h('button',{class:'btn',type:'button',onclick:pay},'ZAPLATIT A DOKONČIT');
  w.append(h('div',{class:'bar'},h('div',{class:'tot'},R.cnt,R.tot),R.pay));
  $('#app').replaceChildren(w,h('footer',{class:'foot'},h('span',null,cfg.org.toUpperCase()),cfg.contact?h('span',{style:'letter-spacing:0;font-family:Inter,sans-serif;font-size:13px'},cfg.contact):null));
  // výběr uložený před přihlášením
  try{
    const saved=JSON.parse(sessionStorage.getItem('psa_sel')||'null');
    if(saved&&me){
      sessionStorage.removeItem('psa_sel');
      for(const [d,t] of Object.entries(saved)){
        const day=cfg.days.find(x=>x.date===d);
        if(day&&day.times.includes(t)&&!paid[d]&&!isClosed(d)&&!blocked(d)&&Object.keys(sel).length<maxLeft())sel[d]=t;
      }
    }
  }catch(e){}
  if(R.panel)renderPanel();else refresh();
}

(async()=>{
  try{
    const [r,m]=await Promise.all([fetch('/config.json',{cache:'no-store'}),fetch('/api/me',{cache:'no-store'}).catch(()=>null)]);
    if(!r.ok)throw new Error();
    cfg=await r.json();
    if(m&&m.ok){const d=await m.json();me=d.user;for(const s of d.slots)paid[s.date]=s.time;paidCount=d.count}
    build();
    if(me)PSAIdle.start({ping:true,onIdle:idleOut});
  }catch(e){
    $('#app').replaceChildren(h('main',{class:'wrap'},h('p',{class:'msg bad'},'Termíny se nepodařilo načíst. Zkus stránku obnovit.')));
  }
})();
