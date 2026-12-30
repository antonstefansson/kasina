// Reglurnar. Bæði vafrinn og þjónninn nota þessa skrá.
export const val=c=>+c.slice(1), clone=o=>JSON.parse(JSON.stringify(o));
export const itemVal=t=>t.v||val(t.cards[0]);
export const EMOTES=['Hæ!','Hey!','Vel gert!','Píka!','Pungur!','Heppni!','Úff!','Takk fyrir mig!','Hehe!','😁','😂','😭','😪','😡','🤯'];
// Stig sem spilið sjálft gefur
export const worth=c=>c==='T10'?5:c==='S2'?2:val(c)===1?1:0;
// Er hægt að skipta tölunum í hópa sem hver er nákvæmlega v?
export function part(a,v){
  if(!a.length)return true;
  const [f,...r]=a;
  if(f>v)return false;
  const go=(left,i,rest)=>{
    if(!left)return part(rest.concat(r.slice(i)),v);
    if(i>=r.length)return false;
    return r[i]<=left&&go(left-r[i],i+1,rest)||go(left,i+1,rest.concat(r[i]));
  };
  return go(v-f,0,[]);
}
export function shuffle(){
  const d=[];for(const s of 'SHTL')for(let i=1;i<=13;i++)d.push(s+i);
  for(let i=51;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[d[i],d[j]]=[d[j],d[i]]}
  return d;
}
export function deal(g){
  const d=shuffle();
  return {...g,phase:'play',deck:d.slice(12),hands:[d.slice(0,4),d.slice(4,8)],table:d.slice(8,12).map(c=>({cards:[c]})),taken:[[],[]],sweeps:[0,0],last:null,turn:1-g.dealer,move:null,sum:null,rev:g.rev+1};
}
export const newGame=(names,o)=>deal({id:Math.random().toString(36).slice(2),names,target:o.target,build:o.build,scores:[0,0],dealer:Math.random()<.5?0:1,rev:0});
export const nextDeal=g=>deal({...g,dealer:1-g.dealer});
// Ás á hendi tekur 14. Ás í borði telur 1 í summu, eða 14 einn og sér.
export const tgt=c=>val(c)===1?14:val(c);
// Fjöldi hópa þegar tölurnar skiptast í hópa upp á v, annars 0
export function groups(a,v){
  const ones=v===14?a.filter(x=>x===1).length:0;
  for(let k=0;k<=ones;k++){
    let left=k;const rest=a.filter(x=>!(x===1&&left>0&&left--));
    if(part(rest,v))return k+rest.reduce((s,x)=>s+x,0)/v;
  }
  return 0;
}
const pair=q=>q.every(c=>val(c)===val(q[0]));
// Raðar spilum bunka í hópana sem hann er gerður úr, t.d. [[7,7],[9,5]] fyrir ás
export function split(cards,v){
  const go=a=>{
    if(!a.length)return [];
    const [f,...r]=a,fits=(left,i,grp,rest)=>{
      if(!left){const t=go([...rest,...r.slice(i)]);return t&&[[f,...grp],...t]}
      if(i>=r.length)return null;
      return val(r[i])<=left&&fits(left-val(r[i]),i+1,[...grp,r[i]],rest)||fits(left,i+1,grp,[...rest,r[i]]);
    };
    return val(f)<=v&&fits(v-val(f),0,[],[])||(v===14&&val(f)===1&&(t=>t&&[[f],...t])(go(r)))||null;
  };
  const s=go(cards.slice().sort((a,b)=>val(b)-val(a)));
  return s?s.sort((a,b)=>a.length-b.length||pair(b)-pair(a)):[cards];
}
export function canTake(g,card,idx){
  const v=tgt(card),its=idx.map(i=>g.table[i]);
  return its.length>0&&its.every(t=>!t.v||t.v===v)&&groups(its.map(itemVal),v)>0;
}
// Á spilarinn enn spil fyrir alla bunkana sína ef hann notar þetta spil?
export const keeps=(g,p,card,idx)=>g.table.every((t,i)=>!t.v||t.o!==p||idx.includes(i)||g.hands[p].some(c=>c!==card&&tgt(c)===t.v));
export function buildVals(g,p,card,idx){
  if(!g.build||!idx.length||!keeps(g,p,card,idx))return [];
  const its=idx.map(i=>g.table[i]),vs=[...new Set(g.hands[p].filter(c=>c!==card).map(tgt))];
  // Stakan bunka má hækka, en ekki bunka með tvennu eða fleiru (m)
  return vs.filter(v=>its.every(t=>!t.v||t.v===v||!t.m)&&groups([val(card),...its.map(itemVal)],v)).sort((a,b)=>a-b);
}
export const mustTake=(g,p)=>g.table.some(t=>t.v&&t.o===p&&g.hands[p].some(c=>tgt(c)===t.v));
export function score(taken,sweeps,last){
  const n=f=>taken.map(t=>t.filter(f).length),win=([a,b])=>[a>b?1:0,b>a?1:0];
  const cards=n(()=>true),sp=n(c=>c[0]==='S');
  const rows=[
    ['Flest spil ('+cards.join('–')+')',...win(cards)],
    ['Flestir spaðar ('+sp.join('–')+')',...win(sp)],
    ['Síðustu spilin',last===0?1:0,last===1?1:0],
    ['Ásar',...n(c=>val(c)===1)],
    ['Spaðatvistur',...n(c=>c==='S2').map(x=>x*2)],
    ['Tígultía',...n(c=>c==='T10').map(x=>x*5)],
    ['Svippir',...sweeps]];
  return {rows,tot:[1,2].map(i=>rows.reduce((s,r)=>s+r[i],0))};
}
// Bunkar með sama gildi verða að einum. Sá sem byggði síðast á hann.
export function merge(table){
  const out=[];
  for(const t of table){
    const i=t.v?out.findIndex(x=>x.v===t.v):-1;
    if(i<0)out.push(t);
    else{const x=out.splice(i,1)[0];out.push({cards:[...x.cards,...t.cards],v:t.v,m:true,o:t.o})}
  }
  return out;
}
// Ef þetta er síðasta spilið sem tekur eigin bunka fylgir bunkinn með
export const withOwn=(g,p,card,idx)=>keeps(g,p,card,idx)?idx:[...idx,...g.table.flatMap((t,i)=>t.o===p&&t.v===tgt(card)&&!idx.includes(i)?[i]:[])];
export function play(g0,p,card,act,idx=[],v){
  const g=clone(g0);
  if(g.phase!=='play'||g.turn!==p||!g.hands[p].includes(card))return null;
  if(act==='take'&&canTake(g,card,idx))idx=withOwn(g,p,card,idx);
  const its=idx.map(i=>g.table[i]),cs=its.flatMap(t=>t.cards),rest=g.table.filter((_,i)=>!idx.includes(i));
  let sweep=false;
  if(act==='take'){
    if(!canTake(g,card,idx))return null;
    g.taken[p].push(card,...cs);g.table=rest;g.last=p;
    if(!rest.length){sweep=true;g.sweeps[p]++}
  }else if(act==='build'){
    if(!buildVals(g,p,card,idx).includes(v))return null;
    const m=its.some(t=>t.m)||groups([val(card),...its.map(itemVal)],v)>1;
    g.table=merge([...rest,{cards:[...cs,card],v,m,o:p}]);
  }else{
    if(mustTake(g,p))return null;
    g.table.push({cards:[card]});
  }
  g.hands[p]=g.hands[p].filter(c=>c!==card);
  g.move={p,act,card,cs,v:v||null,sweep};
  g.turn=1-p;g.rev++;
  if(!g.hands[0].length&&!g.hands[1].length){
    if(g.deck.length){g.hands=[g.deck.slice(0,4),g.deck.slice(4,8)];g.deck=g.deck.slice(8)}
    else{
      if(g.last!==null)g.taken[g.last].push(...g.table.flatMap(t=>t.cards));
      g.table=[];
      g.sum=score(g.taken,g.sweeps,g.last);
      g.scores=g.scores.map((s,i)=>s+g.sum.tot[i]);
      const [a,b]=g.scores;
      const z=g.tot||{sv:[0,0],ti:[0,0]};
      g.tot={sv:z.sv.map((x,i)=>x+g.sweeps[i]),ti:z.ti.map((x,i)=>x+(g.taken[i].includes('T10')?1:0))};
      g.phase=Math.max(a,b)>=g.target&&a!==b?'done':'sum';
    }
  }
  return g;
}

// Síðasta útspil í einni línu, fyrir tilkynningar
export function moveLine(g){
  const m=g.move;if(!m)return g.names[g.dealer]+' gaf';
  const S={S:'♠',H:'♥',T:'♦',L:'♣'},R={1:'Á',11:'G',12:'D',13:'K',14:'Á'},c=x=>S[x[0]]+(R[val(x)]||val(x)),n=g.names[m.p];
  return m.act==='take'?`${n} tók ${m.cs.map(c).join(' ')} með ${c(m.card)}${m.sweep?' og fékk svipp':''}`:m.act==='build'?`${n} byggði ${R[m.v]||m.v} með ${c(m.card)}`:`${n} lagði út ${c(m.card)}`;
}
