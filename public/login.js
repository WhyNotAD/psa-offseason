const $=s=>document.querySelector(s);
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const k in props||{}){const v=props[k];
    if(k==='class')e.className=v;else if(k==='value')e.value=v;
    else if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(v===true)e.setAttribute(k,'');else if(v!==false&&v!=null)e.setAttribute(k,v);}
  for(const c of kids.flat()){if(c==null||c===false)continue;e.append(c.nodeType?c:document.createTextNode(c))}
  return e;
}
const nextUrl=(()=>{const n=new URLSearchParams(location.search).get('next')||'/';return /^\/[^\/\\]*/.test(n)&&!n.startsWith('//')?n:'/'})();
const ERR={credentials:'Špatný e-mail nebo heslo.',exists:'Účet s tímto e-mailem už existuje. Přihlas se.',name:'Vyplň jméno (aspoň 2 znaky).',email:'Zadej platný e-mail.',phone:'Telefon vypadá neplatně.',password:'Heslo musí mít aspoň 8 znaků.',server:'Něco se pokazilo. Zkus to za chvíli znovu.',origin:'Požadavek byl odmítnut.',rate:'Moc pokusů za sebou. Zkus to za minutu.'};
let idleNote=new URLSearchParams(location.search).get('idle')==='1';
let mode=new URLSearchParams(location.search).get('mode')==='register'?'register':'login';
let contact='';

function field(label,input){return h('label',{class:'f'},h('span',null,label),input)}
function view(){
  const msg=h('p',{class:'msg',role:'alert'});
  if(idleNote)msg.textContent='Byl jsi odhlášen po 10 minutách nečinnosti. Přihlas se znovu.';
  const name=h('input',{type:'text',autocomplete:'name',placeholder:'Jméno a příjmení sportovce'});
  const email=h('input',{type:'email',autocomplete:'email',placeholder:'tvuj@email.cz'});
  const phone=h('input',{type:'tel',autocomplete:'tel',placeholder:'+420 777 123 456'});
  const pw=h('input',{type:'password',autocomplete:mode==='register'?'new-password':'current-password',placeholder:mode==='register'?'Aspoň 8 znaků':'Heslo'});
  const btn=h('button',{class:'btn',type:'submit',style:'width:100%'},mode==='register'?'VYTVOŘIT ÚČET':'PŘIHLÁSIT SE');
  const form=h('form',{novalidate:true,onsubmit:async e=>{
    e.preventDefault();idleNote=false;msg.className='msg';msg.textContent='';
    if(mode==='register'&&!phone.value.trim()){msg.className='msg bad';msg.textContent='Vyplň telefon.';return}
    btn.disabled=true;
    try{
      const body=mode==='register'?{name:name.value,email:email.value,phone:phone.value,password:pw.value}:{email:email.value,password:pw.value};
      const r=await fetch('/api/'+mode,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const d=await r.json().catch(()=>({}));
      if(!r.ok)throw new Error(r.status===429?ERR.rate:(ERR[d.error]||ERR.server));
      location.href=nextUrl;
    }catch(err){msg.className='msg bad';msg.textContent=err.message;btn.disabled=false}
  }},
    mode==='register'?field('Jméno sportovce',name):null,
    field('E-mail',email),
    mode==='register'?field('Telefon',phone):null,
    field('Heslo',pw),
    msg,btn);
  $('#app').replaceChildren(
    h('div',{class:'kicker'},'PRAGUE SPEED ACADEMY'),
    h('h1',null,mode==='register'?'Registrace':'Přihlášení'),
    h('div',{class:'tabs',role:'tablist'},
      h('button',{type:'button',role:'tab','aria-selected':mode==='login'?'true':'false',onclick:()=>{mode='login';view()}},'Přihlášení'),
      h('button',{type:'button',role:'tab','aria-selected':mode==='register'?'true':'false',onclick:()=>{mode='register';view()}},'Nová registrace')),
    form,
    h('p',{class:'fine'},'Zapomenuté heslo? Napiš nám'+(contact?' na '+contact:'')+' a nastavíme ti nové.'),
    h('p',{class:'fine'},h('a',{href:'/'},'← Zpět na výběr termínů')));
  (mode==='register'?name:email).focus();
}
fetch('/config.json').then(r=>r.json()).then(c=>{contact=c.contact||'';view()}).catch(view);
view();
