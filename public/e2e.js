// Dulkóðun enda á milli. Notað bæði af síðunni og af sw.js, sem getur ekki notað import.
// Hver notandi á lyklapar. Einkalykillinn fer aldrei ólæstur af tækinu.
self.E2E=(()=>{
  const S=crypto.subtle,te=new TextEncoder(),td=new TextDecoder(),EC={name:'ECDH',namedCurve:'P-256'};
  const b64=b=>{let s='';for(const x of new Uint8Array(b))s+=String.fromCharCode(x);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')};
  const un=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const low=n=>n.normalize('NFC').replace(/\s+/g,' ').trim().toLowerCase();
  const cat=(a,b)=>{const o=new Uint8Array(a.length+b.byteLength);o.set(a);o.set(new Uint8Array(b),a.length);return o};
  async function kdf(secret,salt,n){
    const k=await S.importKey('raw',te.encode(secret.normalize('NFC')),'PBKDF2',false,['deriveBits']);
    return S.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:te.encode(salt),iterations:n},k,256);
  }
  const aes=bits=>S.importKey('raw',bits,'AES-GCM',false,['encrypt','decrypt']);
  const lock=async(k,data,aad='')=>{const iv=crypto.getRandomValues(new Uint8Array(12));return b64(cat(iv,await S.encrypt({name:'AES-GCM',iv,additionalData:te.encode(aad)},k,data)))};
  const open=async(k,s,aad='')=>{const b=un(s);return S.decrypt({name:'AES-GCM',iv:b.slice(0,12),additionalData:te.encode(aad)},k,b.slice(12))};

  // Þjónninn fær bara auth. Lyklarnir sem læsa einkalyklinum eru reiknaðir með öðru salti og fara hvergi.
  const pwAuth=async(name,pw)=>b64(await kdf(pw,'kasina:'+low(name),600000));
  const pwKey=async(name,pw)=>aes(await kdf(pw,'kasina-lykill:'+low(name),600000));
  const codeAuth=async(name,c)=>b64(await kdf(c,'kasina-kodi:'+low(name),100000));
  const codeKey=async(name,c)=>aes(await kdf(c,'kasina-kodi-lykill:'+low(name),100000));
  const newCode=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(b=>(b%32).toString(32)).join('');
  async function pair(){
    const k=await S.generateKey(EC,true,['deriveBits']);
    return {pub:b64(await S.exportKey('raw',k.publicKey)),raw:await S.exportKey('pkcs8',k.privateKey)};
  }
  const priv=raw=>S.importKey('pkcs8',raw,EC,false,['deriveBits']);

  // Lykillinn er geymdur í tækinu þannig að ekki er hægt að flytja hann út
  const db=()=>new Promise((ok,no)=>{const r=indexedDB.open('kasina',1);r.onupgradeneeded=()=>r.result.createObjectStore('keys');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
  const tx=async(mode,f)=>{const d=await db();try{return await new Promise((ok,no)=>{const t=d.transaction('keys',mode),q=f(t.objectStore('keys'));t.oncomplete=()=>ok(q.result);t.onerror=()=>no(t.error)})}finally{d.close()}};
  const save=async(uid,raw,pub)=>{const k={priv:await priv(raw),pub};await tx('readwrite',s=>s.put(k,uid));return k};
  const load=uid=>tx('readonly',s=>s.get(uid)).catch(()=>null);
  const clear=()=>tx('readwrite',s=>s.clear()).catch(()=>{});

  const cache=new Map();
  async function shared(k,theirPub,a,b){
    const id=k.pub+theirPub;if(cache.has(id))return cache.get(id);
    const p=await S.importKey('raw',un(theirPub),EC,false,[]),bits=await S.deriveBits({name:'ECDH',public:p},k.priv,256);
    const h=await S.importKey('raw',bits,'HKDF',false,['deriveBits']);
    const key=await aes(await S.deriveBits({name:'HKDF',hash:'SHA-256',salt:new Uint8Array(0),info:te.encode('kasina-spjall-1:'+[a,b].sort().join('.'))},h,256));
    cache.set(id,key);return key;
  }
  // Sendandi og viðtakandi eru hluti af innsiglinu, svo ekki er hægt að færa skilaboð á milli manna
  const seal=async(k,pub,from,to,text)=>'e1.'+await lock(await shared(k,pub,from,to),te.encode(text),from+'>'+to);
  const read=async(k,pub,from,to,s)=>td.decode(await open(await shared(k,pub,from,to),s.slice(3),from+'>'+to));
  return {pwAuth,pwKey,codeAuth,codeKey,newCode,pair,lock,open,save,load,clear,seal,read};
})();
