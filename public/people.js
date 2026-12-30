// Aðgangar, hverjir eru á síðunni, boð í leik og tilkynningar
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const FAIL='Náði ekki sambandi. Athugaðu nettenginguna og reyndu aftur.';
const ERR={name:'Nafnið þarf að vera 2 til 16 stafir.',taken:'Þetta nafn er frátekið. Prófaðu annað.',login:'Nafnið eða lykilorðið er ekki rétt.',code:'Nafnið eða kóðinn er ekki réttur.',
  slow:'Of margar tilraunir. Bíddu í nokkrar mínútur.',gone:'Boðið er ekki lengur í gildi.',busy:'Aðrir eru í miðjum leik við þetta borð. Reyndu aftur þegar þeir eru búnir.',push:'Tilkynningin komst ekki til skila. Slökktu og kveiktu aftur á tilkynningum.'};
const say=e=>e?ERR[e]||'Þetta var ekki hægt. Reyndu aftur.':'';
export let user=null,games=null;
let app,hub=null,ws=null,tries=0,retry=0,pong=0,seq=0,kind='in',amsg='',sure=false,pushOn=false,pmsg='',prompt_=null;
const wait=new Map();

/* Aðgangur */
async function stretch(name,pw){
  const e=new TextEncoder(),k=await crypto.subtle.importKey('raw',e.encode(pw.normalize('NFC')),'PBKDF2',false,['deriveBits']);
  const lname=name.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase();
  const b=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:e.encode('kasina:'+lname),iterations:600000},k,256);
  return btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function api(path,body){
  try{
    const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
    return await r.json();
  }catch{return {err:'net'}}
}
function setKind(k){
  kind=k;amsg='';
  const up=k==='up',rec=k==='rec';
  $('ath').textContent=up?'Nýr aðgangur':rec?'Nýtt lykilorð':'Innskráning';
  $('acodel').hidden=!rec;$('apwt').textContent=rec?'Nýtt lykilorð':'Lykilorð';
  $('apw').autocomplete=k==='in'?'current-password':'new-password';
  $('apwn').hidden=k==='in';
  $('ago').textContent=up?'Búa til aðgang':rec?'Skipta um lykilorð':'Skrá inn';
  $('aup').hidden=up;$('ain').hidden=k==='in';$('arec').hidden=rec;
  paint();
}
async function submit(e){
  e.preventDefault();
  const name=$('aname').value.trim(),pw=$('apw').value;
  if(name.length<2)amsg=ERR.name;
  else if(kind!=='in'&&pw.length<8)amsg='Lykilorðið þarf að vera að minnsta kosti 8 stafir.';
  else if(!pw)amsg='Skrifaðu lykilorðið.';
  else{
    $('ago').disabled=true;amsg='Augnablik…';paint();
    const r=await api({in:'login',up:'signup',rec:'recover'}[kind],{name,pw:await stretch(name,pw),code:$('acode').value});
    $('ago').disabled=false;
    if(r.err)amsg=r.err==='net'?FAIL:say(r.err);
    else{
      amsg='';$('apw').value='';$('acode').value='';setKind('in');signedIn(r.name,true);
      if(r.code)dialog(`<h2>Geymdu þennan kóða</h2><p>Hann er eina leiðin inn ef þú gleymir lykilorðinu. Taktu skjáskot eða skrifaðu hann niður.</p><p class="code">${esc(r.code.replace(/(.{4})(?=.)/g,'$1-'))}</p><button data-p="close">Ég er búin(n) að geyma hann</button>`);
    }
  }
  paint();
}
function signedIn(name,typed){user={name};connect();app.onUser(typed);paint();syncPush()}
async function logout(){
  await dropPush();await api('logout');gone();
}
function gone(){
  user=null;hub=null;games=null;clearTimeout(retry);if(ws){ws.onclose=null;ws.close();ws=null}
  app.onLogout();paint();
}

/* Samband við þjóninn */
function connect(){
  clearTimeout(retry);if(!user)return;
  if(ws){ws.onclose=ws.onmessage=null;ws.close()}
  const s=ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/ws/hub');
  s.onopen=()=>{tries=0;tell();send({a:'groups',list:app.groups()})};
  s.onmessage=e=>{
    if(e.data==='pong'){clearTimeout(pong);pong=0;return}
    const m=JSON.parse(e.data);
    if(m.hub){hub=m.hub;user=hub.me;paint();app.redraw()}
    if(m.games){games=m.games;app.onGames();paint()}
    if(m.note)note(esc(m.note));
    if(m.go){
      if(!m.by||app.free())app.open(m.go);
      else note(esc(m.by)+' þáði boðið og leikurinn er byrjaður',`<button data-p="open" data-x="${esc(m.go)}">Opna</button>`);
      if($('dlg').dataset.k==='inv')closeDlg();
    }
    if(m.n){wait.get(m.n)?.(m.err);wait.delete(m.n)}
  };
  s.onclose=async e=>{
    if(e.code===4001)return gone();
    // Ef innskráningin er útrunnin þýðir ekkert að reyna aftur
    if(++tries===3){try{const r=await(await fetch('/api/me')).json();if(!r.name)return gone()}catch{}}
    retry=setTimeout(connect,Math.min(15000,500*2**tries));
  };
}
const send=m=>{if(ws?.readyState===1)ws.send(JSON.stringify(m))};
const ask=m=>new Promise(ok=>{
  if(ws?.readyState!==1)return ok(FAIL);
  const n=++seq,t=setTimeout(()=>{wait.delete(n);ok(FAIL)},12000);
  wait.set(n,e=>{clearTimeout(t);ok(say(e))});send({...m,n});
});
let told='';
export function tell(){const s=JSON.stringify({a:'vis',v:!document.hidden,play:app.playing()});if(s!==told||ws?.readyState!==1||!hub){told=s}else return;if(ws?.readyState===1)ws.send(s)}
export const syncGroups=()=>send({a:'groups',list:app.groups()});
export const hubAsk=m=>ask(m);
function check(){
  if(!user)return;
  if(!document.hidden){
    if(ws?.readyState===1){if(!pong){ws.send('ping');pong=setTimeout(()=>{pong=0;connect()},4000)}}
    else if(ws?.readyState!==0){tries=0;connect()}
  }
}

/* Skjárinn */
const TURN={me:'Þú átt leik',them:'Mótspilarinn á leik',sum:'Gjöf lokið'};
const optText=o=>'upp í '+(+o.target)+(o.build?'':', ekki byggt');
function paint(){
  $('out').hidden=!!user;$('people').hidden=!user;$('set').hidden=!user;
  $('home').classList.toggle('linked',!user&&app.linked());
  $('amsg').textContent=amsg;
  if(!user)return $('toast').hidden=true;
  const per=(x,on)=>{const out=hub.inv.find(i=>i.out&&i.uid===x.uid);return `<button class="per${on?' on':''}" data-p="user" data-u="${esc(x.uid)}"><span class="dot"></span><strong>${esc(x.name)}</strong><em>${app.tally(x.name)}</em><small>${out?'Boð sent':on?(x.play?'Í leik':'Laus'):'Ekki á síðunni'}</small></button>`};
  const inv=hub?.inv||[];
  const run=hub?.open||[],rh=run.map(g=>`<button class="per${g.turn==='me'?' on':''}" data-p="open" data-x="${esc(g.t)}"><span></span><strong>${esc(g.name)}</strong><em></em><small>${TURN[g.turn]}</small></button>`).join('');
  $('runs').hidden=!run.length;if($('rlist').dataset.h!==rh){$('rlist').innerHTML=rh;$('rlist').dataset.h=rh}
  const h=!hub?'<p>Augnablik…</p>':(hub.online.map(x=>per(x,1)).join('')||'<p>Enginn annar er á síðunni núna.</p>')+(hub.met.length?'<h3>Hafa spilað við þig</h3>'+hub.met.map(x=>per(x,0)).join(''):'');
  if($('plist').dataset.h!==h){$('plist').innerHTML=h;$('plist').dataset.h=h}
  $('me').textContent=user.name;
  // Tilkynningar
  const can='serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window,ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const inApp=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  $('inst').hidden=inApp||!(ios||prompt_);
  $('instios').hidden=!ios;$('instgo').hidden=!prompt_;
  $('pon').hidden=!can||pushOn;$('ptest').hidden=$('poff').hidden=!pushOn;
  $('pmsg').textContent=pmsg||(pushOn?'Kveikt er á tilkynningum í þessu tæki.':can?'Fáðu tilkynningu þegar þú átt leik eða einhver býður þér að spila.':ios?'Tilkynningar virka þegar þú opnar Kasínu af heimaskjánum.':'Þessi vafri styður ekki tilkynningar.');
  $('erase').textContent=sure?'Ýttu aftur til að eyða aðganginum':'Eyða aðgangi';
  // Boð sem bíða eftir svari
  const i=inv.find(x=>!x.out),k=i?i.id:'';
  if(k){if($('toast').dataset.k!==k){$('toast').dataset.k=k;$('toast').innerHTML=`<p><strong>${esc(i.name)} býður þér í leik</strong><br>Spilað ${optText(i.opts)}</p><div><button data-p="yes" data-i="${esc(k)}">Spila</button><button class="soft" data-p="no" data-i="${esc(k)}">Nei takk</button></div>`}$('toast').hidden=false}
  else if($('toast').dataset.k!=='note'){$('toast').hidden=true;$('toast').dataset.k=''}
}
let noteT=0;
function note(html,btn=''){
  $('toast').dataset.k='note';$('toast').innerHTML=`<p>${html}</p>${btn?`<div>${btn}</div>`:''}`;$('toast').hidden=false;
  clearTimeout(noteT);noteT=setTimeout(()=>{if($('toast').dataset.k==='note'){$('toast').dataset.k='';$('toast').hidden=true;paint()}},btn?15000:5000);
}
function dialog(h,k=''){$('dlg').innerHTML='<div>'+h+'</div>';$('dlg').dataset.k=k;$('dlg').hidden=false;$('dlg').querySelector('button,select')?.focus()}
function closeDlg(){$('dlg').hidden=true;$('dlg').innerHTML='';$('dlg').dataset.k=''}
function userDlg(uid){
  const x=[...hub.online,...hub.met].find(y=>y.uid===uid);if(!x)return;
  const out=hub.inv.find(i=>i.out&&i.uid===uid),on=hub.online.includes(x);
  if(out)return dialog(`<h2>${esc(x.name)}</h2><p>Boðið þitt bíður eftir svari.</p><button data-p="cancel" data-i="${esc(out.id)}">Hætta við boðið</button><button class="soft" data-p="close">Loka</button>`,'inv');
  const o=app.opts(),run=hub.open.find(g=>g.uid===uid),st=app.versus(x.name);
  if(run)return dialog(`<h2>${esc(x.name)}</h2>${st}<p>${TURN[run.turn]}.</p><button data-p="open" data-x="${esc(run.t)}">Halda áfram í leiknum</button><button class="soft" data-p="close">Loka</button>`,'inv');
  dialog(`<h2>${esc(x.name)}</h2>${st}<h3>Bjóða í leik</h3>${on?'':'<p>Er ekki á síðunni núna. Boðið fer sem tilkynning ef kveikt er á þeim, og gildir í sólarhring.</p>'}
    <div class="opts"><label for="it">Spilað upp í<select id="it">${[21,31,51].map(n=>`<option${n===o.target?' selected':''}>${n}</option>`).join('')}</select></label><label for="ib">Má byggja?<select id="ib"><option value="1">Já</option><option value="0"${o.build?'':' selected'}>Nei</option></select></label></div>
    <p id="imsg" role="status"></p><button data-p="invite" data-u="${esc(uid)}">Senda boð</button><button class="soft" data-p="close">Hætta við</button>`,'inv');
}

/* Tilkynningar */
const key=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const current=async()=>{try{return await(await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()}catch{return null}};
const share=s=>{const j=s.toJSON();return ask({a:'sub',endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth})};
async function syncPush(){
  const s=await current();pushOn=!!s&&Notification.permission==='granted';
  if(pushOn&&user){for(let i=0;i<30&&ws?.readyState!==1;i++)await new Promise(z=>setTimeout(z,200));await share(s)}
  paint();
}
async function pushStart(){
  pmsg='';
  try{
    if(await Notification.requestPermission()!=='granted'){pmsg='Tilkynningar eru ekki leyfðar. Þú getur leyft þær í stillingum símans.';return paint()}
    const reg=await navigator.serviceWorker.ready;
    let s=await reg.pushManager.getSubscription();
    if(!s)s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key(hub.vapid)});
    pmsg=await share(s);pushOn=!pmsg;
  }catch(e){console.error(e);pmsg='Ekki tókst að kveikja á tilkynningum í þessu tæki.'}
  paint();
}
async function dropPush(){
  const s=await current();pushOn=false;pmsg='';
  if(s){send({a:'unsub',endpoint:s.endpoint});try{await s.unsubscribe()}catch{}}
  paint();
}

const act={
  close:closeDlg,user:b=>userDlg(b.dataset.u),
  open:b=>{closeDlg();$('toast').dataset.k='';$('toast').hidden=true;app.open(b.dataset.x)},
  async invite(b){
    b.disabled=true;
    const e=await ask({a:'invite',uid:b.dataset.u,opts:{target:+$('it').value,build:$('ib').value==='1'}});
    if(e){b.disabled=false;$('imsg').textContent=e}else{closeDlg();note('Boðið er sent. Leikurinn opnast þegar það er þegið.')}
  },
  async cancel(b){await ask({a:'cancel',id:b.dataset.i});closeDlg()},
  async yes(b){b.disabled=true;const e=await ask({a:'answer',id:b.dataset.i,ok:true});if(e){b.disabled=false;note(esc(e))}},
  async no(b){await ask({a:'answer',id:b.dataset.i,ok:false})},
  on:pushStart,off:dropPush,async test(){pmsg='Sendi…';paint();pmsg=await ask({a:'test'})||'Send! Hún ætti að birtast eftir augnablik.';paint()},
  out:logout,
  async erase(){if(!sure){sure=true;return paint()}sure=false;await dropPush();await ask({a:'erase'});gone()},
  async install(){await prompt_?.prompt();prompt_=null;paint()},
};
export async function start(a){
  app=a;setKind('in');
  $('af').onsubmit=submit;$('aup').onclick=()=>setKind('up');$('ain').onclick=()=>setKind('in');$('arec').onclick=()=>setKind('rec');
  document.addEventListener('click',e=>{const b=e.target.closest('[data-p]');if(b&&!b.disabled)act[b.dataset.p]?.(b);if(!b||b.dataset.p!=='erase')if(sure){sure=false;paint()}});
  document.addEventListener('visibilitychange',()=>{tell();check()});addEventListener('online',check);setInterval(check,25000);setInterval(()=>{if(!document.hidden)send({a:'who'})},60000);
  addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt_=e;paint()});
  if('serviceWorker'in navigator){
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
    navigator.serviceWorker.addEventListener('message',e=>{const t=/#([0-9a-v]{20})$/.exec(e.data?.url||'')?.[1];if(t)app.open(t);else app.home()});
  }
  try{const r=await(await fetch('/api/me')).json();if(r.name)signedIn(r.name)}catch{}
}
