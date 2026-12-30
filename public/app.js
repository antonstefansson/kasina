import {EMOTES,worth,val,itemVal,canTake,split,withOwn,buildVals,keeps,mustTake,play,newGame,nextDeal} from './engine.js';
import {start,user,games,hubAsk,openChat,unread,tell,syncGroups} from './people.js';
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const store={get(k){try{return JSON.parse(localStorage.getItem('kasina-'+k))}catch{return null}},set(k,v){try{localStorage.setItem('kasina-'+k,JSON.stringify(v))}catch{}}};
const SU={S:'♠',H:'♥',T:'♦',L:'♣'},SN={S:'spaði',H:'hjarta',T:'tígull',L:'lauf'},RK={1:'Á',11:'G',12:'D',13:'K'};
const RN={1:'ás',11:'gosi',12:'drottning',13:'kóngur'};
const rk=c=>RK[val(c)]||val(c),short=c=>SU[c[0]]+'\uFE0E'+rk(c),red=c=>/[HT]/.test(c[0])?' r':'';
const face=c=>`<b>${rk(c)}</b><i>${SU[c[0]]}\uFE0E</i>`,say=c=>SN[c[0]]+' '+(RN[val(c)]||val(c));

let res={},pend=store.get('pend')||{},all='',del='';
let mode='home',L=null,D=null,T='',ws=null,fresh=false,copied='',shown='',busy=false,err='',pass=false,menu=false,ask='',pick=null,sel=new Set(),key='',auto=true;
const lab=v=>RK[v]||(v===14?'Á':+v);
const svipp=n=>n+(n%10===1&&n%100!==11?' svippur':' svippir');
const seat=()=>D?D.me:-1;
const G=()=>mode==='loc'?L:D?.g;
const view=()=>mode==='loc'?(L.bot?0:L.turn):seat();
// Í símanum er pláss fyrir tvö spil: eitt á milli tveggja og eitt við tölvuna
const BOTS=['Botti litli','Botti','Botti stóri'];
const keep=()=>store.set(L.bot?'B':'L',L);
const opts=()=>({target:+$('target').value,build:$('build').value==='1'});
const nm=(i,d)=>$(i).value.trim().slice(0,16)||d;

/* Stigatafla: leikir fara fyrst í símann og svo í sameiginlegu töfluna */
const MON=['jan.','feb.','mars','apríl','maí','júní','júlí','ágúst','sept.','okt.','nóv.','des.'];
const day=t=>{const d=new Date(+t);return isNaN(d)?'':d.getDate()+'. '+MON[d.getMonth()]+' '+d.getFullYear()};
const low=n=>String(n).trim().toLocaleLowerCase('is');
function record(g){
  if(g.phase!=='done'||!g.at)return;
  pend[g.id]={names:g.names,scores:g.scores,at:g.at,...g.tot};store.set('pend',pend);flush();
}
function flush(){
  // Leikir af einum síma fara á aðganginn ef nafnið passar, annars á borðið sem er opið
  if(!fresh&&!games)return;
  for(const [id,r] of Object.entries(pend)){const mine=user&&r.names.some(n=>low(n)===low(user.name));if(!(mine?games:!user&&fresh))continue;
    (mine?hubAsk({a:'local',id,r}):ask_({a:'record',id,r})).then(e=>{if(!e){delete pend[id];store.set('pend',pend);draw()}})}
}
function duels(){
  const m=new Map();
  for(const [id,r] of Object.entries({...(user?games||{}:res),...pend})){
    if(!Array.isArray(r?.names)||!Array.isArray(r?.scores))continue;
    const f=low(r.names[0])<=low(r.names[1])?[0,1]:[1,0],k=f.map(i=>low(r.names[i])).join('|');
    if(!m.has(k))m.set(k,[]);
    m.get(k).push({id,at:+r.at,n:f.map(i=>String(r.names[i])),s:f.map(i=>+r.scores[i]),sv:r.sv&&f.map(i=>+r.sv[i]),ti:r.ti&&f.map(i=>+r.ti[i])});
  }
  return [...m].map(([k,g])=>{g.sort((a,b)=>b.at-a.at);const add=q=>{const l=g.filter(x=>x[q]);return l.length?[0,1].map(i=>l.reduce((a,x)=>a+x[q][i],0)):null};return {k,g,n:g[0].n,sv:add('sv'),ti:add('ti'),w:[0,1].map(i=>g.filter(x=>x.s[i]>x.s[1-i]).length),t:[0,1].map(i=>g.reduce((a,x)=>a+x.s[i],0))}}).sort((a,b)=>b.g[0].at-a.g[0].at);
}
function ranks(ds){
  const m=new Map();
  for(const d of ds)for(const x of d.g)for(const i of [0,1]){
    const k=low(x.n[i]),r=m.get(k)||{n:d.n[i],w:0,c:0,t:0};
    r.c++;r.t+=x.s[i];if(x.s[i]>x.s[1-i])r.w++;m.set(k,r);
  }
  if(m.size<3||user)return '';
  return '<table class="rank"><tr><th>Spilari</th><th>Sigrar</th><th>Leikir</th><th>Stig</th></tr>'+[...m.values()].sort((a,b)=>b.w-a.w||b.w/b.c-a.w/a.c||b.t-a.t).map(r=>`<tr><td>${esc(r.n)}</td><td>${r.w}</td><td>${r.c}</td><td>${r.t}</td></tr>`).join('')+'</table>';
}
/* Síminn man við hvaða borð þú hefur setið, svo eldri leikir finnist */
let gs=store.get('groups')||[];
function remember(){
  if(!T||!fresh||!(seat()>=0||Object.keys(res).length)||gs.some(x=>x.t===T))return;
  gs.push({t:T,name:''});
  store.set('groups',gs);syncGroups();
}
async function ensure(){
  if(!T){setT(rnd());connect()}
  for(let i=0;i<40&&!fresh;i++)await new Promise(z=>setTimeout(z,200));
  if(!fresh)err=FAIL;
  return fresh;
}
function board(){
  remember();
  $('btitle').textContent=user?'Leikir milli spilara':'Stigatafla';
  const ds=duels(),h=ranks(ds)+ds.map(d=>`<article class="duel"><div class="tally">${[0,1].map(i=>`<div${d.w[i]>d.w[1-i]?' class="lead"':''}><strong>${esc(d.n[i])}</strong><em>${d.w[i]}</em><small>${d.w[i]%10===1&&d.w[i]%100!==11?'sigur':'sigrar'}, ${d.t[i]} stig alls</small></div>`).join('')}</div>${d.sv||d.ti?`<p class="xtra">${d.sv?`Svippir ${d.sv.join(' – ')}`:''}${d.ti?`<br>Tígultíur ${d.ti.join(' – ')}`:''}</p>`:''}<ol>${(all===d.k?d.g:d.g.slice(0,5)).map(x=>`<li><span>${day(x.at)}<br>${esc(x.n[x.s[0]>x.s[1]?0:1])} vann</span><b>${x.s[0]} – ${x.s[1]}</b><button data-del="${esc(x.id)}">${del===x.id?'Staðfesta':'Eyða'}</button></li>`).join('')}${d.g.length>5&&all!==d.k?`<li><button data-all="${esc(d.k)}">Sýna alla ${d.g.length} leikina</button></li>`:''}</ol></article>`).join('')||'<p>Enginn leikur kláraður enn. Úrslitin birtast hér um leið og annar nær markinu.</p>';
  if($('duels').dataset.h!==h){$('duels').innerHTML=h;$('duels').dataset.h=h}
}
async function erase(id){
  if(del!==id){del=id;return board()}
  del='';delete pend[id];store.set('pend',pend);
  if(user&&games?.[id])err=await hubAsk({a:'delgame',id});
  else if(res[id])err=await ask_({a:'del',id});
  draw();
}
const standing=g=>{const k=g.names.map(low).sort().join('|'),d=duels().find(x=>x.k===k);return d?`<p><b>Staðan í leikjum: ${esc(d.n[0])} ${d.w[0]} – ${d.w[1]} ${esc(d.n[1])}</b></p>`:''};

/* Forsíða */
function home(){
  const s=seat(),seats=D?.seats||[null,null],n=seats.filter(Boolean),full=n.length===2;
  const open_=k=>{const g=store.get(k);return !!g&&g.phase!=='done'};
  $('resume').hidden=!open_('L');$('bresume').hidden=!open_('B');
  const ready=!T||fresh;
  let m;
  if(err)m=err;
  else if(!T)m='Sestu við borðið og sendu svo mótspilaranum hlekk. Hann þarf engan aðgang.';
  else if(!fresh)m='Tengist borðinu…';
  else if(s>=0)m='Þú átt sæti við borðið.';
  else if(full)m=n.map(x=>x.name).join(' og ')+' sitja við borðið.';
  else if(n.length)m=n[0].name+' bíður eftir þér.';
  else m='Borðið er laust. Sestu og bíddu eftir mótspilaranum.';
  // Innskráðir nota hlekk bara fyrir gesti, eða til að setjast hjá þeim sem bauð
  const back=s>=0&&!D.g,join=T&&fresh&&s<0&&n.length===1;
  if(user&&!err&&!back&&!join)m='Fyrir þá sem eru ekki með aðgang. Þú færð hlekk til að senda.';
  $('onmsg').textContent=m;
  btns();
  function btns(){
    const mk=user&&!back&&!join;
    $('sit').disabled=busy||(!mk&&(!ready||(full&&s<0)));$('sit').dataset.mk=mk?1:'';
    $('sit').textContent=mk?'Búa til hlekk':s>=0?'Aftur að borðinu':'Setjast við borðið';
    $('mynamel').hidden=s>=0||full||!!user;
    $('new').hidden=!!user||!T||(s<0&&!full);
    $('free').hidden=!!user||!(ready&&full&&s<0);
    $('free').textContent=ask==='free'?'Ýttu aftur til að henda spilinu':'Losa borðið';
  }
}
/* Leikur */
function draw(){
  tell();
  if(mode==='on'&&D&&seat()<0)mode='home';
  const g=G(),inGame=mode!=='home';
  $('home').hidden=inGame;board();$('game').hidden=!inGame;
  home();
  if(!inGame||mode==='loc')$('emo').hidden=true;
  if(!inGame){document.title='Kasína';$('over').hidden=true;return}
  if(mode==='on'&&!g){$('game').hidden=true;return over(waiting())}
  const p=view(),o=1-p,mine=g.phase==='play'&&g.turn===p&&(mode==='loc'||fresh)&&!busy;
  const k=g.id+g.rev+mode;if(k!==key){key=k;pick=null;sel=new Set()}
  $('bar').innerHTML=[p,o].map(i=>`<div class="pl${g.phase==='play'&&g.turn===i?' on':''}"><strong>${esc(g.names[i])}</strong><em>${+g.scores[i]}</em><small>${g.taken[i].length} spil${g.sweeps[i]?', '+svipp(g.sweeps[i]):''}</small></div>`).join('')+'<button class="soft" data-a="menu">Meira</button>';
  $('opp').innerHTML='<div aria-label="Spil mótspilara: '+g.hands[o].length+'">'+g.hands[o].map(()=>'<span class="c back"></span>').join('')+'</div><p>'+(g.deck.length?(g.deck.length/8)+(g.deck.length===8?' gjöf eftir':' gjafir eftir'):'Stokkurinn er búinn')+'</p>'+(mode==='on'?'<span class="talks"><button class="soft talk" data-a="emo">Köll</button>'+chatBtn('talk')+'</span>':'');
  $('move').innerHTML=moveText(g);showTake(g);
  $('last').hidden=g.phase!=='play'||g.deck.length>0;$('cloth').classList.toggle('end',!$('last').hidden);
  const lc=g.move&&g.move.act!=='take'?g.move.card:'';
  $('items').innerHTML=g.table.map((t,i)=>{
    const gr=t.v?split(t.cards,t.v):[t.cards],l=t.v?lab(t.v)+(gr.length>1?' × '+gr.length:''):'';
    return `<button class="it${t.v?' pile':''}${sel.has(i)?' sel':''}" data-t="${i}" aria-pressed="${sel.has(i)}" aria-label="${t.v?'Bunki '+l+': ':''}${gr.map(q=>q.map(say).join(' og ')).join(', ')}">${t.v?`<u>${l}</u>`:''}${gr.map(q=>`<span class="grp">${q.map(c=>`<span class="c${red(c)}${c===lc?' nu':''}">${face(c)}</span>`).join('')}</span>`).join('')}</button>`;
  }).join('')||'<p>Borðið er autt</p>';
  $('hand').innerHTML=pass?'':g.hands[p].slice().sort((a,b)=>val(a)-val(b)).map(c=>`<button class="c${red(c)}${pick===c?' sel':''}" data-h="${c}" aria-pressed="${pick===c}" aria-label="${say(c)}">${face(c)}</button>`).join('');
  const idx=[...sel],take=mine&&pick&&canTake(g,pick,idx),bv=mine&&pick?buildVals(g,p,pick,idx):[],must=mustTake(g,p);
  const my=g.phase==='play'&&g.turn===p&&!pass;
  $('who').textContent=my?(mode==='loc'&&!g.bot?g.names[p]+' á leik':'Þú átt leik!'):g.names[o]+' á leik';
  $('turn').classList.toggle('my',my);$('hand').classList.toggle('off',!my);
  document.title=my&&mode==='on'?'Þú átt leik! Kasína':'Kasína';
  $('items').classList.toggle('many',g.table.reduce((s,t)=>s+t.cards.length,0)>5);
  let m;
  if(err)m=err;
  else if(!mine)m=busy?'Augnablik…':g.turn===p?'Tengist…':g.bot?'Hugsar sig um…':'Bíddu eftir útspilinu';
  else if(!pick)m='Veldu spil af hendi';
  else if(!idx.length)m=must?'Þú átt bunka í borði, svo þú verður að taka eða byggja.':'Veldu spil úr borði, eða leggðu '+short(pick)+' út.';
  else if(take||bv.length)m='Valið: '+idx.map(i=>lab(itemVal(g.table[i]))).join(' + ')+(take&&withOwn(g,p,pick,idx).length>idx.length?'. Bunkinn þinn fylgir með.':'');
  else if(g.build&&!keeps(g,p,pick,idx))m='Þú þarft '+short(pick)+' til að taka bunkann þinn.';
  else m=idx.map(i=>lab(itemVal(g.table[i]))).join(' + ')+' passar ekki við '+short(pick)+(val(pick)>10?' ('+val(pick)+')':val(pick)===1?' (14)':'');
  $('hint').textContent=m;
  $('acts').innerHTML=`<div><button data-a="take"${take?'':' disabled'}>Taka</button>${g.build?(bv.length?bv.map(v=>`<button data-a="build" data-v="${v}">Byggja ${lab(v)}</button>`).join(''):'<button disabled>Byggja</button>'):''}<button data-a="lay"${mine&&pick&&!idx.length&&!must?'':' disabled'}>Leggja út</button></div>`;
  if(mode==='loc'&&g.bot)botGo();
  if(menu)over(menuHtml(g));
  else if(g.phase!=='play')over(sumHtml(g));
  else if(pass)over(`<h2>Réttu símann til: ${esc(g.names[g.turn])}</h2><p>${moveText(g)}</p><button data-a="ready">Ég er með símann, sýna spilin</button>`);
  else $('over').hidden=true;
}
function chatBtn(c=''){const u=user&&D?.seats[1-seat()]?.uid,n=u?unread(u):0;return u?`<button class="${n?'nu':'soft'} ${c}" data-a="chat">Spjall${n?' '+n:''}</button>`:''}
function over(h){$('over').innerHTML='<div>'+h+'</div>';$('over').hidden=false}
const pill=c=>`<span class="m${red(c)}${worth(c)?' top':''}" aria-label="${say(c)}">${short(c)}</span>`;
function moveText(g){
  const m=g.move;if(!m)return esc(g.names[g.dealer])+' gaf';
  const n=esc(g.names[m.p]),c=pill(m.card);
  return m.act==='take'?`${n} tók ${m.cs.map(pill).join(' ')} með ${c}${m.sweep?' og fékk svipp':''}`:m.act==='build'?`${n} byggði ${lab(m.v)} með ${c}`:`${n} lagði út ${c}`;
}
/* Sýnir stórt hvað var tekið og með hverju */
let seen='',showT=0;
function showTake(g){
  const k=g.id+':'+g.rev,m=g.move,first=!seen.startsWith(g.id);
  if(k===seen)return;seen=k;
  clearTimeout(showT);$('show').hidden=true;
  if(first||!m||m.act!=='take'||g.phase!=='play'||(mode==='loc'&&!g.bot))return;
  const big=c=>`<span class="c${red(c)}${worth(c)?' top':''}">${face(c)}${worth(c)?`<s>${worth(c)} stig</s>`:''}</span>`;
  $('show').innerHTML=`<p>${m.p===view()?'Þú tókst':esc(g.names[m.p])+' tók'}</p><div class="row"><div class="got">${m.cs.map(big).join('')}</div><p>með</p><div class="used">${big(m.card)}</div></div>${m.sweep?'<p class="sv">Svippur!</p>':''}`;
  $('show').hidden=false;
  showT=setTimeout(()=>{$('show').hidden=true},m.p===view()?1800:3500);
}
/* Tölvan */
let think='',brain=null;
const answers=new Map();
async function ponder(g){
  const q={k:g.id+g.rev,g,p:1,level:g.bot-1};
  try{
    if(!brain){brain=new Worker('/bot-worker.js',{type:'module'});brain.onmessage=e=>{answers.get(e.data.k)?.(e.data.m);answers.delete(e.data.k)}}
    return await new Promise((ok,no)=>{answers.set(q.k,ok);brain.onerror=no;setTimeout(no,6000);brain.postMessage(q)});
  }catch{brain?.terminate();brain=null;return (await import('./bot.js')).choose(g,1,q.level,300)}
}
async function botGo(){
  const g=L,k=g.id+g.rev;
  if(g.phase!=='play'||g.turn!==1||think===k)return;
  think=k;
  // Bíður á meðan þú sérð hvað þú tókst, svo útspilin renni ekki saman
  const [m]=await Promise.all([ponder(g),new Promise(z=>setTimeout(z,g.move?.act==='take'&&g.move.p===0?2100:1300))]);
  think='';
  if(L!==g)return;
  const n=play(g,1,...m);if(!n)return;
  save(n);
  const v=n.move,got=v.act==='take'?[v.card,...v.cs]:[];
  if(v.sweep||got.includes('T10'))botSay('Takk fyrir mig!');
}
function botSay(e){if(mode!=='loc'||!L?.bot)return;pop('sayop',L.names[1]+': '+e)}
/* Skilaboð */
$('emo').innerHTML=EMOTES.map((e,i)=>`<button data-e="${i}"${/^\p{L}/u.test(e)?'':' class="moji"'}>${e}</button>`).join('');
const said={};
function bubble({p,i}){
  if(mode!=='on'||!EMOTES[i])return;
  pop(p===seat()?'sayme':'sayop',(p===seat()?'':(D.seats[p]?.name||'')+': ')+EMOTES[i]);
}
function pop(id,t){
  const b=$(id);b.hidden=true;b.textContent=t;
  void b.offsetWidth;b.hidden=false;
  clearTimeout(said[b.id]);said[b.id]=setTimeout(()=>{b.hidden=true},3200);
}
const waiting=()=>`<h2>Beðið eftir mótspilara</h2><p>Sendu hlekkinn á mótspilarann. Hann skrifar nafnið sitt og sest, þá byrjar spilið. Þú mátt loka síðunni á meðan.</p><button data-a="invite">${copied==='inv'?'Hlekkurinn er afritaður':'Senda hlekk'}</button>${linkBox()}${err?`<p>${esc(err)}</p>`:''}<button class="soft" data-a="leave">${ask==='leave'?'Ýttu aftur til að staðfesta':'Standa upp frá borðinu'}</button><button class="soft" data-a="home">Á forsíðu</button>`;
function sumHtml(g){
  const w=g.scores[0]>g.scores[1]?0:1,d=g.phase==='done';
  return `<h2>${d?esc(g.names[w])+' vinnur!':'Gjöfinni er lokið'}</h2><p>${moveText(g)}</p><table><tr><th></th><th>${esc(g.names[0])}</th><th>${esc(g.names[1])}</th></tr>${g.sum.rows.map(r=>`<tr><td>${esc(r[0])}</td><td>${+r[1]}</td><td>${+r[2]}</td></tr>`).join('')}<tr><td>Þessi gjöf</td><td>${+g.sum.tot[0]}</td><td>${+g.sum.tot[1]}</td></tr><tr class="sum"><td>Alls</td><td>${+g.scores[0]}</td><td>${+g.scores[1]}</td></tr></table>${err?`<p>${esc(err)}</p>`:''}<button data-a="${d?'again':'next'}"${busy?' disabled':''}>${d?'Spila aftur':'Gefa næst'}</button>${d&&mode==='on'&&!D.seats.every(x=>x?.acct)?`<button class="soft" data-a="leave">${ask==='leave'?'Ýttu aftur til að staðfesta':'Losa borðið fyrir aðra'}</button>`:''}${d?standing(g):`<p>Spilað upp í ${+g.target} stig.</p>`}${mode==='on'?'<button class="soft" data-a="emo">Köll</button>'+chatBtn():''}<button class="soft" data-a="home">Á forsíðu</button>`;
}
const menuHtml=g=>`<h2>Reglurnar</h2><ul><li>Spil af hendi tekur spil með sama gildi, eða spil sem leggjast saman í það. Gosi er 11, drottning 12 og kóngur 13.</li><li>Ás á hendi tekur ás eða spil sem eru samtals 14, t.d. 7 + 7. Ás í borði telur 1 í summu.</li><li>Það má taka fleiri en einn hóp í einu, t.d. 8 og 5 + 3 með áttu.</li>${g.build?'<li>Byggja: leggðu spil við spil í borði ef þú átt á hendi spilið sem tekur bunkann. Mótspilarinn má líka taka hann, eða byggja ofan á hann og hækka.</li><li>Ekki má hækka bunka með tvennu eða fleiru, t.d. 8 og 5 + 3.</li><li>Bunkar með sama gildi sameinast í einn.</li><li>Þú mátt ekki byggja með spilinu sem þú þarft til að taka bunkann þinn.</li><li>Sá sem á bunka í borði má ekki leggja út laust spil á meðan.</li>':''}<li>Sá sem tók síðast fær afganginn af borðinu.</li></ul><h3>Stigin</h3><p>Tígultía 5, spaðatvistur 2, hver ás 1, flest spil 1, flestir spaðar 1, síðustu spilin 1 og 1 fyrir hvern svipp, þegar borðið er hreinsað. Ef spilin eru jafnmörg fær hvorugur stig fyrir þau. Spilað er upp í ${+g.target}.</p><button data-a="menu">Aftur í spilið</button>${mode==='on'?`<button class="soft" data-a="mine">${copied==='me'?'Hlekkurinn er afritaður':'Opna mitt sæti í öðru tæki'}</button>${linkBox()}`:''}<button class="soft" data-a="home">Á forsíðu</button><button class="soft" data-a="leave">${ask==='leave'?'Ýttu aftur til að henda spilinu':'Hætta og henda spilinu'}</button>`;

const linkBox=()=>shown?`<label for="lnk">Afritaðu hlekkinn<input id="lnk" readonly value="${esc(shown)}"></label>`:'';

/* Vistun */
const FAIL='Náði ekki sambandi. Athugaðu nettenginguna og reyndu aftur.';
const ERR={full:'Borðið er fullt.',stale:'Borðið breyttist á meðan. Reyndu aftur.',bad:'Þetta var ekki hægt. Reyndu aftur.'};
const wait=new Map();let seq=0;
// Sendir skipun á þjóninn og skilar villutexta, eða '' ef allt gekk
function ask_(m){
  return new Promise(ok=>{
    if(ws?.readyState!==1)return ok(FAIL);
    const n=++seq,t=setTimeout(()=>{wait.delete(n);ok(FAIL);connect()},8000);
    wait.set(n,e=>{clearTimeout(t);ok(e?ERR[e]||ERR.bad:'')});
    ws.send(JSON.stringify({...m,n}));
  });
}
async function cmd(m){
  if(busy)return;busy=true;err='';draw();
  err=await ask_(m);busy=false;draw();return !err;
}
function save(ng){
  if(!ng)return;
  err='';L=ng;if(ng.phase==='done'){ng.at=Date.now();if(!ng.bot||user)record(ng)}keep();pass=ng.phase==='play'&&!ng.bot;draw();
  const v=ng.move;if(ng.bot&&v?.p===0&&v.act==='take'&&[v.card,...v.cs].includes('T10'))botSay(['Úff!','Heppni!','Pungur!'][Math.random()*3|0]);
}
const move=(a,idx=[],v)=>{const g=G();mode==='loc'?save(play(g,view(),pick,a,idx,v)):cmd({a:'play',card:pick,act:a,idx,v,rev:g.rev,id:g.id})};
async function give(url,title,k){
  shown='';
  try{if(navigator.share){await navigator.share({title,url});return}}catch(e){if(e.name==='AbortError')return}
  try{await navigator.clipboard.writeText(url);copied=k;setTimeout(()=>{copied='';draw()},2500)}catch{shown=url}
  draw();
}
const base=()=>location.origin+location.pathname+'#'+T;
const act={
  invite(){give(base(),'Spilum kasínu','inv')},mine(){give(base()+'.'+key_(),'Kasína, mitt sæti','me')},
  chat(){openChat(D.seats[1-seat()].uid)},
  emo(){$('emo').hidden=!$('emo').hidden},
  menu(){menu=!menu;ask='';shown=''},ready(){pass=false},home(){mode='home';menu=false;ask=''},
  take(){move('take',[...sel])},
  lay(){move('lay')},
  build(b){move('build',[...sel],+b.dataset.v)},
  next(){mode==='loc'?save(nextDeal(L)):cmd({a:'next',rev:D.g.rev,id:D.g.id})},
  again(){mode==='loc'?save({...newGame(L.names,L),...(L.bot&&{bot:L.bot})}):cmd({a:'again',id:D.g.id})},
  leave(){
    if(ask!=='leave'){ask='leave';return}
    ask='';menu=false;
    if(mode==='loc'){store.set(L.bot?'B':'L',null);L=null}
    else cmd({a:'free'});
    mode='home';
  }
};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b||b.disabled)return;
  const {a,t,h}=b.dataset;
  if(b.dataset.e){$('emo').hidden=true;ask_({a:'emote',i:+b.dataset.e});return}
  if(!a||a!=='emo')$('emo').hidden=true;
  if(b.dataset.del)return erase(b.dataset.del);
  if(b.dataset.all){all=b.dataset.all;return board()}
  if(a){act[a](b);draw()}
  else if(h||t){
    const g=G();if(g.turn!==view()||pass||busy||g.phase!=='play')return;
    err='';
    if(h)pick=pick===h?null:h;else sel.has(+t)?sel.delete(+t):sel.add(+t);
    draw();
    document.querySelector(h?`[data-h="${h}"]`:`[data-t="${t}"]`)?.focus({preventScroll:true});
  }
});
$('sit').onclick=async()=>{
  auto=true;
  if($('sit').dataset.mk){setT(rnd());D=null;res={};fresh=false;connect()}
  else if(seat()>=0){mode='on';return draw()}
  const name=user?.name||nm('myname','Spilari '+((D?.seats||[]).filter(Boolean).length+1));
  if(!user)store.set('name',name);
  if(!T||!fresh){
    busy=true;draw();const ok=await ensure();busy=false;
    if(!ok)return draw();
  }
  if(await cmd({a:'sit',name,opts:opts()})){mode='on';draw()}
};
$('new').onclick=()=>{setT(rnd());D=null;res={};mode='home';auto=true;connect();draw()};
$('free').onclick=()=>{if(ask!=='free'){ask='free';return home()}ask='';cmd({a:'free'})};
$('local').onclick=()=>{L=newGame([nm('n0','Spilari 1'),nm('n1','Spilari 2')],opts());keep();mode='loc';pass=true;err='';menu=false;draw()};
$('bot').onclick=()=>{
  const lv=+$('level').value,me=user?.name||$('myname').value.trim().slice(0,16)||'Þú';
  store.set('level',lv);L={...newGame([me,BOTS[lv]],opts()),bot:lv+1};keep();mode='loc';pass=false;err='';menu=false;draw();
};
$('bresume').onclick=()=>{L=store.get('B');mode='loc';pass=false;err='';menu=false;think='';draw()};
$('resume').onclick=()=>{L=store.get('L');mode='loc';pass=L.phase==='play';err='';draw()};

/* Tenging: hlekkurinn #borð opnar borðið, #borð.lykill opnar líka sætið */
const rnd=()=>[...crypto.getRandomValues(new Uint8Array(20))].map(b=>(b%32).toString(32)).join('');
const key_=()=>memKey;
let memKey='';
function setT(t,k){T=t;store.set('T',t);if(k)store.set('key-'+t,k);memKey=k||store.get('key-'+t)||rnd();store.set('key-'+t,memKey);history.replaceState(null,'','#'+t)}
function fromHash(){
  const m=/^#([0-9a-v]{20})(?:\.([0-9a-v]{20}))?$/.exec(location.hash);
  if(m){if(m[1]!==T||m[2]){setT(m[1],m[2]);return true}return false}
  if(!T){const t=store.get('T');if(/^[0-9a-v]{20}$/.test(t||'')){setT(t);return true}}
  return false;
}
let tries=0,retry=0,pong=0;
function connect(){
  clearTimeout(retry);
  if(!T)return;
  if(ws){ws.onclose=ws.onmessage=ws.onopen=null;ws.close()}
  fresh=false;
  const s=ws=new WebSocket(location.origin.replace(/^http/,'ws')+'/ws/'+T);
  s.onopen=()=>s.send(JSON.stringify({a:'hello',key:memKey,vis:!document.hidden,n:0}));
  s.onmessage=e=>{
    if(e.data==='pong'){clearTimeout(pong);pong=0;return}
    const m=JSON.parse(e.data);
    if(m.emote)return bubble(m.emote);
    if(m.res)res=m.res;
    if(m.state){
      D=m.state;
      if(!fresh){fresh=true;tries=0;if(err===FAIL)err='';flush()}
      if(auto&&mode==='home'&&seat()>=0)mode='on';
      auto=false;
    }
    if(m.n){wait.get(m.n)?.(m.err);wait.delete(m.n)}
    draw();
  };
  s.onclose=()=>{fresh=false;draw();retry=setTimeout(connect,Math.min(10000,500*2**tries++))};
}
// Símar slíta tenginguna þegar síðan er í bakgrunni, svo við athugum hana reglulega
function check(){
  if(!T||document.hidden)return;
  if(ws?.readyState===1){if(!pong){ws.send('ping');pong=setTimeout(()=>{pong=0;connect()},4000)}}
  else if(ws?.readyState!==0){tries=0;connect()}
}
document.addEventListener('visibilitychange',()=>{if(ws?.readyState===1)ws.send(JSON.stringify({a:'vis',v:!document.hidden}));check()});addEventListener('online',check);setInterval(check,25000);
addEventListener('hashchange',()=>{if(fromHash()){D=null;res={};mode='home';auto=true;connect()}draw()});

$('myname').value=store.get('name')||'';
{const v=store.get('level');if(v!==null)$('level').value=v}
fromHash();
function openT(t){
  menu=false;ask='';err='';
  if(t===T&&fresh){if(seat()>=0)mode='on';else{mode='home';auto=true}}
  else{setT(t);D=null;res={};mode='home';auto=true;connect()}
  draw();
}
// Staðan milli mín og annars spilara, mín megin fyrst
function pairOf(n){
  const k=[low(user.name),low(n)].sort().join('|'),d=duels().find(x=>x.k===k);if(!d)return null;
  const f=a=>a&&(low(d.n[0])===low(user.name)?a:[a[1],a[0]]);
  return {w:f(d.w),t:f(d.t),sv:f(d.sv),ti:f(d.ti)};
}
start({
  open:openT,opts,groups:()=>gs,
  home(){mode='home';draw()},
  free:()=>mode==='home'||(mode==='on'&&!D?.g),
  playing:()=>mode!=='home'&&G()?.phase==='play',
  linked:()=>!!T&&!gs.some(x=>x.t===T)&&location.hash.length>1,
  redraw:draw,onGames(){flush();draw()},
  tally(n){const w=pairOf(n);return w?w.w.join(' – '):''},
  versus(n){const w=pairOf(n);return w?`<div class="tally vs"><div><strong>Þú</strong><em>${w.w[0]}</em></div><div><strong>${esc(n)}</strong><em>${w.w[1]}</em></div></div><p>Stig ${w.t.join(' – ')}${w.sv?`, svippir ${w.sv.join(' – ')}`:''}${w.ti?`, tígultíur ${w.ti.join(' – ')}`:''}</p>`:'<p>Þið hafið ekki klárað leik saman enn.</p>'},
  onUser(typed){D=null;auto=!typed;connect();draw()},
  onLogout(){gs=[];store.set('groups',gs);T='';store.set('T','');D=null;res={};mode='home';if(ws){ws.onclose=null;ws.close();ws=null}fresh=false;history.replaceState(null,'',location.pathname);draw()},
});
draw();connect();
