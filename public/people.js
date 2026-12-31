import './e2e.js';
const X=self.E2E;
// Aðgangar, hverjir eru á síðunni, boð í leik og tilkynningar
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const FAIL='Náði ekki sambandi. Athugaðu nettenginguna og reyndu aftur.';
const ERR={name:'Nafnið þarf að vera 2 til 16 stafir.',taken:'Þetta nafn er frátekið. Prófaðu annað.',pw:'Lykilorðið er ekki rétt.',login:'Nafnið eða lykilorðið er ekki rétt.',code:'Nafnið eða kóðinn er ekki réttur.',
  away:'Hann er ekki á síðunni og þið hafið ekki spilað saman.',slow:'Of margar tilraunir. Bíddu í nokkrar mínútur.',gone:'Boðið er ekki lengur í gildi.',busy:'Aðrir eru í miðjum leik við þetta borð. Reyndu aftur þegar þeir eru búnir.',push:'Tilkynningin komst ekki til skila. Slökktu og kveiktu aftur á tilkynningum.'};
const say=e=>e?ERR[e]||'Þetta var ekki hægt. Reyndu aftur.':'';
export let user=null,games=null;
let app,hub=null,ws=null,tries=0,retry=0,pong=0,seq=0,kind='in',amsg='',sure=false,pushOn=false,pmsg='',prompt_=null;
const wait=new Map();
let first=/^#s\.([0-9a-v]{20})$/.exec(location.hash)?.[1]||'';

/* Aðgangur */
async function api(path,body){
  try{
    const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})});
    return await r.json();
  }catch{return {err:'net'}}
}
const codeDlg=c=>dialog(`<h2>Geymdu þennan kóða</h2><p>Hann er eina leiðin inn ef þú gleymir lykilorðinu, og án hans tapast líka spjallið. Taktu skjáskot eða skrifaðu hann niður. Enginn annar getur fundið hann fyrir þig.</p><p class="code">${esc(c.replace(/(.{4})(?=.)/g,'$1-'))}</p><button data-p="close">Ég er búin(n) að geyma hann</button>`);
let K=null,users=null;
// Læsir einkalyklinum með lykilorðinu og með nýjum endurheimtarkóða
async function lockUp(name,pw,p){
  const code=X.newCode(),[a,b,rec]=await Promise.all([X.pwKey(name,pw),X.codeKey(name,code),X.codeAuth(name,code)]);
  return {code,rec,keys:{pub:p.pub,wrap:await X.lock(a,p.raw),rwrap:await X.lock(b,p.raw)}};
}
async function signup(name,pw){
  const p=await X.pair(),[auth,l]=await Promise.all([X.pwAuth(name,pw),lockUp(name,pw,p)]);
  const r=await api('signup',{name,pw:auth,rec:l.rec,keys:l.keys});if(r.err)return r;
  K=await X.save(r.uid,p.raw,p.pub);return {...r,code:l.code};
}
async function login(name,pw){
  const r=await api('login',{name,pw:await X.pwAuth(name,pw)});if(r.err)return r;
  try{const c=await openKeys(r.name,pw,r);if(c)r.code=c}catch(e){console.error(e)}
  return r;
}
// Opnar lyklana í þessu tæki, eða býr þá til ef þeir eru ekki til. Skilar nýjum kóða ef hann varð til.
async function openKeys(name,pw,r){
  if(r.keys){K=await X.save(r.uid,await X.open(await X.pwKey(name,pw),r.keys.wrap),r.keys.pub);return ''}
  const p=await X.pair(),l=await lockUp(name,pw,p),m=await api('unlock',{pw:await X.pwAuth(name,pw),rec:l.rec,keys:l.keys});
  if(m.err)throw Error(m.err);
  if(m.keys)return openKeys(name,pw,m);
  K=await X.save(m.uid,p.raw,p.pub);return l.code;
}
async function recover(name,pw){
  const c=$('acode').value.toLowerCase().replace(/[^0-9a-v]/g,''),old=c.length!==16,auth=old?c:await X.codeAuth(name,c);
  const s=await api('recstart',{name,code:auth});if(s.err)return s;
  // Eldri kóðar geta ekki opnað spjallið, þá verða til nýir lyklar
  const p=s.keys&&!old?{pub:s.keys.pub,raw:await X.open(await X.codeKey(name,c),s.keys.rwrap)}:await X.pair();
  const l=await lockUp(name,pw,p),r=await api('recover',{name,code:auth,pw:await X.pwAuth(name,pw),rec:l.rec,keys:l.keys});if(r.err)return r;
  K=await X.save(r.uid,p.raw,p.pub);return {...r,code:l.code};
}
// Innskráð tæki án lykils: biður einu sinni um lykilorðið
let then_='';
function unlockDlg(next=''){
  then_=next;
  dialog(`<h2>${user.pub?'Opna spjallið':'Kveikja á spjallinu'}</h2><p>Spjallið er dulkóðað svo enginn nema þið tvö getið lesið það. Skrifaðu lykilorðið þitt einu sinni til að ${user.pub?'opna það í þessu tæki':'búa til lykilinn þinn'}.</p><form id="uf"><input type="text" autocomplete="username" value="${esc(user.name)}" hidden><label for="upw">Lykilorð<input id="upw" type="password" maxlength="100" autocomplete="current-password" required></label><p id="umsg" role="status"></p><button id="ugo">Halda áfram</button></form><button class="soft" data-p="close">Seinna</button>`,'lock');
  $('upw').focus();
  $('uf').onsubmit=async e=>{
    e.preventDefault();const pw=$('upw').value;if(!pw)return;
    $('ugo').disabled=true;$('umsg').textContent='Augnablik…';let er='',c='';
    try{
      const r=await api('unlock',{pw:await X.pwAuth(user.name,pw)});
      if(r.err)er=r.err==='net'?FAIL:say(r.err);else c=await openKeys(user.name,pw,r);
    }catch(x){console.error(x);er='Ekki tókst að opna spjallið. Reyndu aftur.'}
    if(er){if($('ugo')){$('ugo').disabled=false;$('umsg').textContent=er}return}
    closeDlg();paint();const u=then_;then_='';if(c)codeDlg(c);else if(u)openChat(u);
  };
}
async function loadKey(){
  if(!user?.uid)return;
  if(!K||K.pub!==user.pub){const k=user.pub?await X.load(user.uid):null;K=k&&user&&k.pub===user.pub?k:null;paint()}
  if(first&&user){const u=first;first='';openChat(u)}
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
    let r;try{r=await({in:login,up:signup,rec:recover}[kind])(name,pw)}catch(e){console.error(e);r={err:'net'}}
    $('ago').disabled=false;
    if(r.err)amsg=r.err==='net'?FAIL:say(r.err);
    else{
      amsg='';$('apw').value='';$('acode').value='';setKind('in');signedIn(r.name,true);
      if(r.code)codeDlg(r.code);
    }
  }
  paint();
}
function signedIn(name,typed){user={name};connect();app.onUser(typed);paint();syncPush()}
async function logout(){
  await dropPush();await api('logout');gone();
}
function gone(){
  user=null;hub=null;games=null;K=null;users=null;X.clear();closeChat();closeDlg();clearTimeout(retry);if(ws){ws.onclose=null;ws.close();ws=null}
  app.onLogout();paint();
}

/* Samband við þjóninn */
function connect(){
  clearTimeout(retry);if(!user)return;
  if(ws){ws.onclose=ws.onmessage=null;ws.close()}
  const s=ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/ws/hub');
  s.onopen=()=>{tries=0;users=null;if(th)ask({a:'thread',uid:th.uid});tell();send({a:'groups',list:app.groups()})};
  s.onmessage=e=>{
    if(e.data==='pong'){clearTimeout(pong);pong=0;return}
    const m=JSON.parse(e.data);
    if(m.hub){hub=m.hub;user=hub.me;paint();app.redraw();loadKey()}
    if(m.games){games=m.games;app.onGames();paint()}
    if(m.hub?.me.admin&&!users){users=[];send({a:'users'})}
    if(m.users){users=m.users;paint()}
    if(m.thread)gotThread(m.thread);
    if(m.msg)gotMsg(m.msg);
    if(m.unmsg&&th){th.list=th.list.filter(x=>x.id!==m.unmsg);lines()}
    if(m.note)note(esc(m.note));
    if(m.go){
      $('toast').dataset.k='';$('toast').hidden=true;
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
  $('out').hidden=!!user;$('people').hidden=!user;if(!user)$('lockp').hidden=true;$('set').hidden=!user;
  if(!user)$('adm').hidden=true;
  $('home').classList.toggle('linked',!user&&app.linked());
  $('amsg').textContent=amsg;
  if(!user)return $('toast').hidden=true;
  const per=(x,on)=>{const nu=hub.unread[x.uid];const out=hub.inv.find(i=>i.out&&i.uid===x.uid);return `<button class="per${on?' on':''}" data-p="user" data-u="${esc(x.uid)}"><span class="dot"></span><strong>${esc(x.name)}</strong><em>${app.tally(x.name)}</em><small>${nu?`<mark>${nu} ný</mark>`:out?'Boð sent':on?(x.play?'Í leik':'Laus'):'Ekki á síðunni'}</small></button>`};
  const inv=hub?.inv||[];
  const run=hub?.open||[],rh=run.map(g=>`<button class="per${g.turn==='me'?' on':''}" data-p="open" data-x="${esc(g.t)}"><strong>${esc(g.name)}</strong><small>${TURN[g.turn]}</small></button>`).join('');
  $('runs').hidden=!run.length;if($('rlist').dataset.h!==rh){$('rlist').innerHTML=rh;$('rlist').dataset.h=rh}
  const h=!hub?'<p>Augnablik…</p>':(hub.online.map(x=>per(x,1)).join('')||'<p>Enginn annar er á síðunni núna.</p>')+(hub.met.length?'<h3>Hafa spilað við þig</h3>'+hub.met.map(x=>per(x,0)).join(''):'');
  if($('plist').dataset.h!==h){$('plist').innerHTML=h;$('plist').dataset.h=h}
  $('adm').hidden=!user.admin||!users?.length;
  if(user.admin&&users){
    const d=t=>{const x=new Date(t);return x.getDate()+'. '+MON[x.getMonth()]+' '+x.getFullYear()+', '+hm(t)};
    const uh=users.map(u=>`<li><strong>${esc(u.name)}</strong><span>${d(u.at)}</span></li>`).join('');
    $('admn').textContent=users.length+(users.length%10===1&&users.length%100!==11?' skráður notandi':' skráðir notendur');
    if($('adml').dataset.h!==uh){$('adml').innerHTML=uh;$('adml').dataset.h=uh}
  }
  $('me').textContent=user.name;$('lockp').hidden=!hub||!!K;$('lockt').textContent=user.pub?'Spjallið er læst í þessu tæki.':'Spjallið er nú dulkóðað. Kveiktu á því svo aðrir geti skrifað þér.';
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
function note(html,btn='',ms=0){
  $('toast').dataset.k='note';$('toast').innerHTML=`<p>${html}</p>${btn?`<div>${btn}</div>`:''}`;$('toast').hidden=false;
  clearTimeout(noteT);noteT=setTimeout(()=>{if($('toast').dataset.k==='note'){$('toast').dataset.k='';$('toast').hidden=true;paint()}},ms||(btn?15000:5000));
}
function dialog(h,k=''){$('dlg').innerHTML='<div>'+h+'</div>';$('dlg').dataset.k=k;$('dlg').hidden=false;$('dlg').querySelector('button,select')?.focus()}
function closeDlg(){$('dlg').hidden=true;$('dlg').innerHTML='';$('dlg').dataset.k=''}
function userDlg(uid){
  const x=[...hub.online,...hub.met].find(y=>y.uid===uid);if(!x)return;
  const out=hub.inv.find(i=>i.out&&i.uid===uid),on=hub.online.includes(x);
  const cb=`<button${hub.unread[uid]?'':' class="soft"'} data-p="chat" data-u="${esc(uid)}">Spjall${hub.unread[uid]?` (${hub.unread[uid]} ný)`:''}</button>`;
  if(out)return dialog(`<h2>${esc(x.name)}</h2>${cb}<p>Boðið þitt bíður eftir svari.</p><button data-p="cancel" data-i="${esc(out.id)}">Hætta við boðið</button><button class="soft" data-p="close">Loka</button>`,'inv');
  const o=app.opts(),run=hub.open.find(g=>g.uid===uid),st=app.versus(x.name);
  if(run)return dialog(`<h2>${esc(x.name)}</h2>${st}<p>${TURN[run.turn]}.</p><button data-p="open" data-x="${esc(run.t)}">Halda áfram í leiknum</button>${cb}<button class="soft" data-p="close">Loka</button>`,'inv');
  dialog(`<h2>${esc(x.name)}</h2>${st}${cb}<h3>Bjóða í leik</h3>${on?'':'<p>Er ekki á síðunni núna. Boðið fer sem tilkynning ef kveikt er á þeim, og gildir í sólarhring.</p>'}
    <div class="opts"><label for="it">Spilað upp í<select id="it">${[21,31,51].map(n=>`<option${n===o.target?' selected':''}>${n}</option>`).join('')}</select></label><label for="ib">Má byggja?<select id="ib"><option value="1">Já</option><option value="0"${o.build?'':' selected'}>Nei</option></select></label></div>
    <p id="imsg" role="status"></p><button data-p="invite" data-u="${esc(uid)}">Senda boð</button><button class="soft" data-p="close">Hætta við</button>`,'inv');
}

/* Spjall */
let th=null;
const day=t=>new Date(t).toDateString(),MON=['jan.','feb.','mars','apríl','maí','júní','júlí','ágúst','sept.','okt.','nóv.','des.'];
const dayName=t=>{const d=new Date(t);return day(t)===day(Date.now())?'Í dag':day(t)===day(Date.now()-864e5)?'Í gær':d.getDate()+'. '+MON[d.getMonth()]+(d.getFullYear()===new Date().getFullYear()?'':' '+d.getFullYear())};
const hm=t=>{const d=new Date(t);return d.getHours()+':'+String(d.getMinutes()).padStart(2,'0')};
export const unread=uid=>hub?.unread[uid]||0;
export function openChat(uid){
  if(!hub||!uid)return;
  if(!K)return unlockDlg(uid);
  closeDlg();if($('toast').dataset.k==='note'){$('toast').dataset.k='';$('toast').hidden=true}
  const x=[...hub.online,...hub.met].find(y=>y.uid===uid);
  th={uid,name:x?.name||'',list:null,more:false,pick:0,pub:'',warn:false};
  $('ctext').value=drafts[uid]||'';$('cerr').textContent='';$('chat').hidden=false;fit();lines();
  ask({a:'thread',uid}).then(e=>{if(e&&th?.uid===uid)$('cerr').textContent=e});
}
const drafts={};
function closeChat(){if(th)drafts[th.uid]=$('ctext').value;th=null;$('chat').hidden=true;$('ctext').blur()}
// Opnar skilaboð. Eldri ólæst skilaboð frá mér eru læst í leiðinni.
async function clear_(x,uid,pub){
  const me=user.uid,[f,t]=x.me?[me,uid]:[uid,me];
  if(!x.text.startsWith('e1.')){if(x.me&&pub)X.seal(K,pub,f,t,x.text).then(c=>send({a:'reseal',id:x.id,text:c}));return x}
  try{return {...x,text:await X.read(K,pub,f,t,x.text)}}catch{return {...x,text:'Ekki hægt að opna þessi skilaboð í þessu tæki.',bad:true}}
}
// Man lykil hvers og eins og lætur vita ef hann breytist
function trust(uid,pub){
  if(!pub)return false;
  try{const k='kasina-pub-'+user.uid+'-'+uid,o=localStorage.getItem(k);localStorage.setItem(k,pub);return !!o&&o!==pub}catch{return false}
}
async function gotThread(t){
  if(th?.uid!==t.uid||!K)return;
  if(trust(t.uid,t.pub))th.warn=true;
  t.list=await Promise.all(t.list.map(x=>clear_(x,t.uid,t.pub)));
  if(th?.uid!==t.uid)return;
  th.pub=t.pub;$('cerr').textContent=t.pub?'':t.name+' þarf að opna Kasínu og kveikja á spjallinu áður en þú getur skrifað.';
  const box=$('clist'),h=box.scrollHeight-box.scrollTop;
  th.name=t.name;th.more=t.more;th.list=t.old?[...t.list,...(th.list||[])]:t.list;lines();
  box.scrollTop=t.old?box.scrollHeight-h:box.scrollHeight;
}
async function gotMsg(m){
  if(K)m=await clear_(m,m.uid,m.pub);else m.text='Ný skilaboð';
  if(th?.uid===m.uid&&th.list){
    const box=$('clist'),low=box.scrollHeight-box.scrollTop-box.clientHeight<120;
    if(!th.list.some(x=>x.id===m.id))th.list.push(m);lines();if(low||m.me)box.scrollTop=box.scrollHeight;
    if(!m.me&&!document.hidden)send({a:'read',uid:m.uid});
  }else if(!m.me)note(`<strong>${esc(m.name)}</strong><br>${esc(m.text.length>120?m.text.slice(0,117)+'…':m.text)}`,`<button data-p="chat" data-u="${esc(m.uid)}">Svara</button>`,7000);
}
function lines(){
  $('cname').textContent=th.name;let d='';
  $('clist').innerHTML=!th.list?'<p class="cday">Sæki spjallið…</p>':'<p class="cday">Dulkóðað. Enginn nema þið tvö getið lesið þetta.</p>'+(th.more?'<button class="soft" data-p="older">Sýna eldri</button>':'')+(th.list.map(x=>{
    const n=day(x.at)===d?'':`<p class="cday">${dayName(x.at)}</p>`;d=day(x.at);
    const big=/^(\p{Extended_Pictographic}|\uFE0F|\u200D|\s){1,12}$/u.test(x.text);
    return n+`<div class="cm${x.me?' me':''}${big?' big':''}${x.bad?' bad':''}"${x.me?` data-p="cpick" data-i="${+x.id}" tabindex="0"`:''}><span>${esc(x.text)}</span><small>${hm(x.at)}</small></div>`+(th.pick===x.id?`<button class="link cdel" data-p="unsay" data-i="${+x.id}">Eyða skilaboðum</button>`:'');
  }).join('')||'<p class="cday">Engin skilaboð enn. Segðu eitthvað!</p>')+(th.warn?`<p class="cday">Öryggislykill breyttist: ${esc(th.name)} hefur fengið nýtt lykilorð með gömlum kóða eða nýjan aðgang.</p>`:'');
}
async function say_(e){
  e?.preventDefault();const text=$('ctext').value.trim();if(!text||!th)return;
  const u=th.uid,pub=th.pub;if(!pub||!K)return;
  $('csend').disabled=true;$('cerr').textContent='';
  const er=await ask({a:'say',uid:u,text:await X.seal(K,pub,user.uid,u,text)});$('csend').disabled=false;
  if(er){$('cerr').textContent=er;return}
  drafts[u]='';if(th?.uid===u&&$('ctext').value.trim()===text)$('ctext').value='';grow();$('ctext').focus();
}
function grow(){const t=$('ctext');t.style.height='auto';t.style.height=Math.min(130,t.scrollHeight)+'px'}
// Heldur skrifreitnum fyrir ofan lyklaborðið
function fit(){
  const v=window.visualViewport;if($('chat').hidden)return;
  $('chat').style.height=(v?v.height:innerHeight)+'px';$('chat').style.top=(v?v.offsetTop:0)+'px';
  $('clist').scrollTop=$('clist').scrollHeight;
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
  chat:b=>openChat(b.dataset.u),cclose:()=>{closeChat();app.redraw()},older:()=>ask({a:'thread',uid:th.uid,before:th.list[0]?.id}),
  cpick:b=>{const i=+b.dataset.i;th.pick=th.pick===i?0:i;lines()},async unsay(b){const e=await ask({a:'unsay',id:+b.dataset.i});if(e)$('cerr').textContent=e},
  unlock:()=>unlockDlg(),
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
  $('cform').onsubmit=say_;$('ctext').oninput=grow;$('ctext').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(pointer:fine)').matches)say_(e)};
  window.visualViewport?.addEventListener('resize',fit);window.visualViewport?.addEventListener('scroll',fit);
  document.addEventListener('visibilitychange',()=>{tell();check();if(th&&!document.hidden)ask({a:'thread',uid:th.uid})});addEventListener('online',check);setInterval(check,25000);setInterval(()=>{if(!document.hidden)send({a:'who'})},60000);
  addEventListener('beforeinstallprompt',e=>{e.preventDefault();prompt_=e;paint()});
  if('serviceWorker'in navigator){
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
    navigator.serviceWorker.addEventListener('message',e=>{const s=/#s\.([0-9a-v]{20})$/.exec(e.data?.url||'')?.[1];if(s){if(hub)openChat(s);else first=s;return}const t=/#([0-9a-v]{20})$/.exec(e.data?.url||'')?.[1];if(t)app.open(t);else app.home()});
  }
  try{const r=await(await fetch('/api/me')).json();if(r.name)signedIn(r.name)}catch{}
}
