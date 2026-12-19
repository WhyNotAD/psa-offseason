const $=s=>document.querySelector(s);
const WDN=['neděle','pondělí','úterý','středa','čtvrtek','pátek','sobota'];
const parse=d=>{const [y,m,dd]=d.split('-').map(Number);return new Date(y,m-1,dd)};
const fmt=d=>{const t=parse(d);return t.getDate()+'. '+(t.getMonth()+1)+'.'};
const money=n=>Number(n).toLocaleString('cs-CZ')+' Kč';
const plural=n=>n===1?'trénink':(n>=2&&n<=4?'tréninky':'tréninků');
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const k in props||{}){const v=props[k];
    if(k==='class')e.className=v;else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v);}
  for(const c of kids.flat()){if(c==null||c===false)continue;e.append(c.nodeType?c:document.createTextNode(c))}
  return e;
}
async function logout(){try{await fetch('/api/logout',{method:'POST'})}catch(e){}location.href='/'}
(async()=>{
  try{
    const [cr,mr]=await Promise.all([fetch('/config.json',{cache:'no-store'}),fetch('/api/me',{cache:'no-store'})]);
    if(mr.status===401){location.href='/login.html?next=/ucet.html';return}
    if(!cr.ok||!mr.ok)throw new Error();
    const cfg=await cr.json(), d=await mr.json();
    const today=new Date();today.setHours(0,0,0,0);
    const justPaid=new URLSearchParams(location.search).get('paid')==='1';
    const rows=d.slots.map(s=>{
      const dt=parse(s.date), past=dt<today;
      return h('tr',null,
        h('td',null,fmt(s.date)+' '+dt.getFullYear()),
        h('td',null,WDN[dt.getDay()]),
        h('td',null,h('b',null,s.time)),
        h('td',{class:past?'past':'soon'},past?'proběhl':'nadcházející'));
    });
    $('#app').replaceChildren(...[
      h('nav',{class:'nav'},h('a',{href:'/'},'← Výběr termínů'),h('button',{class:'linkbtn',type:'button',onclick:logout},'Odhlásit')),
      h('div',{class:'kicker'},cfg.org.toUpperCase()),
      h('h1',null,'Můj účet'),
      justPaid&&d.count?h('p',null,h('span',{class:'ok-badge'},'PLATBA PŘIJATA')):null,
      h('p',{class:'sub'},d.user.name+' · '+d.user.email+(d.user.phone?' · '+d.user.phone:'')),
      h('h2',null,'ZAPLACENÉ TRÉNINKY'),
      d.count
        ? h('table',{class:'tbl'},h('thead',null,h('tr',null,h('th',null,'Datum'),h('th',null,'Den'),h('th',null,'Čas'),h('th',null,'Stav'))),h('tbody',null,rows))
        : h('p',{class:'empty'},'Zatím nemáš zaplacený žádný trénink.'),
      d.count?h('p',{class:'sum'},d.count+' '+plural(d.count)+' · zaplaceno '+money(d.total)):null,
      cfg.location?h('p',{class:'loc'},'📍 '+cfg.location):null,
      h('div',{style:'margin-top:22px'},h('a',{class:'btn',href:'/'},d.count<d.max?(d.count?'PŘIDAT DALŠÍ TRÉNINKY':'VYBRAT TRÉNINKY'):'PLNÝ POČET ZAPLACEN')),
      cfg.contact?h('p',{class:'fine'},'Změna nebo dotaz? Napiš na '+cfg.contact+'.'):null
    ].filter(Boolean));
    PSAIdle.start({ping:true,onIdle:async()=>{try{await fetch('/api/logout',{method:'POST'})}catch(e){}location.href='/login.html?next=/ucet.html&idle=1'}});
  }catch(e){
    $('#app').replaceChildren(h('p',{class:'msg bad'},'Účet se nepodařilo načíst. Zkus stránku obnovit.'));
  }
})();
