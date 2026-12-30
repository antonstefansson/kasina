// Tölvuspilari. Hann sér bara það sem spilari sæi: sína hönd, borðið og spilin sem eru farin.
import {val,tgt,itemVal,worth,canTake,buildVals,mustTake,play} from './engine.js';

const ALL=[...'SHTL'].flatMap(s=>Array.from({length:13},(_,i)=>s+(i+1)));
const value=c=>worth(c)+.05+(c[0]==='S'?.1:0);
const sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
const shuffled=a=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};

// Allt sem má gera: [spil, aðgerð, hvað er tekið úr borði, gildi bunka]
export function moves(g,p){
  let ix=g.table.map((_,i)=>i);
  if(ix.length>11)ix=ix.sort((a,b)=>sum(g.table[b].cards,value)-sum(g.table[a].cards,value)).slice(0,11);
  const out=[],n=ix.length,v=ix.map(i=>itemVal(g.table[i]));
  const done=new Set();
  for(const c of g.hands[p]){
    const t=tgt(c),bt=g.build?[...new Set(g.hands[p].filter(x=>x!==c).map(tgt))]:[];
    for(let m=1;m<1<<n;m++){
      let s=0,k=0;for(let i=0;i<n;i++)if(m>>i&1){s+=v[i];if(v[i]===1)k++}
      // Fljótleg sía: summan verður að ganga upp í gildið (ás má líka telja 14)
      const fit=(s,k,t)=>t===14?Array.from({length:k+1},(_,j)=>s-j).some(x=>x%14===0):s%t===0;
      const pick=()=>ix.filter((_,i)=>m>>i&1);
      if(fit(s,k,t)){const q=pick();if(canTake(g,c,q))out.push([c,'take',q])}
      if(bt.some(b=>fit(s+val(c),k+(val(c)===1?1:0),b))){const q=pick();for(const b of buildVals(g,p,c,q))out.push([c,'build',q,b])}
    }
    // Spil sem stærri borð myndu annars fela
    if(g.table.length>n)g.table.forEach((x,i)=>{if(!ix.includes(i)&&canTake(g,c,[i]))out.push([c,'take',[i]])});
    if(!mustTake(g,p)&&!done.has(c)){done.add(c);out.push([c,'lay',[]])}
  }
  return out;
}

// Hvað fæst beint út úr útspilinu, án þess að hugsa um svarið
function gain(g,p,[c,act,ix,v]){
  const got=sum(ix.flatMap(i=>g.table[i].cards),value);
  if(act==='take')return value(c)+got+(ix.length===g.table.length?1:0)+(g.deck.length?0:.15);
  if(act==='build')return .35*(got+value(c))-(g.hands[p].filter(x=>tgt(x)===v).length>1?0:.05);
  const left=sum(g.table,itemVal)+val(c);
  return -.8*worth(c)-.02*val(c)-(left<=14?.35:0);
}
function best(g,p){let b=null,s=-1e9;for(const m of moves(g,p)){const x=gain(g,p,m)+Math.random()*.02;if(x>s){s=x;b=m}}return b}

// Hvað mótspilarinn gæti grætt á borðinu eins og það er, að meðaltali yfir spilin sem hann gæti átt
function danger(g,o,unseen){
  if(!g.hands[o].length)return 0;
  let t=0;const seen=new Map();
  for(const c of unseen){
    const k=val(c)+(worth(c)?c:'');
    if(!seen.has(k)){const h={...g,hands:o?[[],[c]]:[[c],[]]};seen.set(k,Math.max(0,...moves(h,o).filter(m=>m[1]==='take').map(m=>gain(h,o,m))))}
    t+=seen.get(k);
  }
  return Math.min(1,g.hands[o].length/3)*t/unseen.length;
}
const worthOf=(g,p)=>{
  if(g.phase!=='play')return g.sum.tot[p]-g.sum.tot[1-p];
  const s=i=>sum(g.taken[i],value)+g.sweeps[i],own=sum(g.table.filter(t=>t.v&&t.o===p),t=>sum(t.cards,value))-sum(g.table.filter(t=>t.v&&t.o!==p),t=>sum(t.cards,value));
  return s(p)-s(1-p)+.4*own;
};

export function choose(g,p,level,ms=700){
  const list=moves(g,p);if(list.length<2)return list[0];
  if(level===0)return Math.random()<.3?list[Math.random()*list.length|0]:best(g,p);
  const known=new Set([...g.hands[p],...g.table.flatMap(t=>t.cards),...g.taken.flat()]),unseen=ALL.filter(c=>!known.has(c)),o=1-p;
  const scored=list.map(m=>{const n=play(g,p,...m);return {m,s:gain(g,p,m)-(n.phase==='play'?.8*danger(n,o,unseen):0),t:0,n:0}}).sort((a,b)=>b.s-a.s);
  if(level===1)return scored[0].m;
  // Sterkasti: giskar á hönd mótspilarans aftur og aftur og spilar höndina til enda
  const top=scored.slice(0,8),end=Date.now()+ms,hn=g.hands[o].length;
  for(let r=0;r<400&&(r<4||Date.now()<end);r++){
    const u=shuffled(unseen),w={...g,hands:p?[u.slice(0,hn),g.hands[p]]:[g.hands[p],u.slice(0,hn)],deck:u.slice(hn)};
    for(const x of top){
      let s=play(w,p,...x.m),k=s.hands[0].length+s.hands[1].length;
      if(s.deck.length!==w.deck.length)k=0;
      while(k-->0&&s.phase==='play')s=play(s,s.turn,...best(s,s.turn));
      x.t+=worthOf(s,p);x.n++;
    }
  }
  return top.sort((a,b)=>b.t/b.n+.1*b.s-a.t/a.n-.1*a.s)[0].m;
}
