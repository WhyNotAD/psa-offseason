// Odhlášení po 10 minutách nečinnosti. Server k tomu má vlastní hlídání (cookie platí 10 minut od poslední aktivity).
// PSAIdle.start({ onIdle, ping }): ping=true prodlužuje přihlášení na serveru, dokud je člověk aktivní.
window.PSAIdle=(function(){
  var IDLE=10*60*1000,PING=2*60*1000,TICK=15*1000;
  var EV=['pointerdown','pointermove','keydown','touchstart','scroll','wheel','click'];
  var timer=null,last=0,lastPing=0,opts=null,listening=false;
  function fire(){stop();if(opts&&opts.onIdle)opts.onIdle()}
  function touch(){var n=Date.now();if(n-last>=IDLE){fire();return}last=n}
  function stop(){
    if(timer){clearInterval(timer);timer=null}
    EV.forEach(function(e){removeEventListener(e,touch,true)});
  }
  function ping(){
    lastPing=Date.now();
    fetch('/api/keepalive',{method:'POST',cache:'no-store'}).then(function(r){if(r.status===401)fire()}).catch(function(){});
  }
  function tick(){
    var n=Date.now();
    if(n-last>=IDLE)return fire();
    if(opts.ping&&n-lastPing>=PING&&last>lastPing)ping();
  }
  function start(o){
    if(timer)return;
    opts=o||{};last=lastPing=Date.now();
    EV.forEach(function(e){addEventListener(e,touch,{capture:true,passive:true})});
    timer=setInterval(tick,TICK);
    if(!listening){listening=true;document.addEventListener('visibilitychange',function(){if(timer&&!document.hidden)tick()})}
  }
  return {start:start,stop:stop};
})();
