import { DurableObject } from 'cloudflare:workers';
import { b64u, unb64u, newVapid, okSub, sendPush } from './push.js';

const T = /^[0-9a-v]{20}$/, YEAR = 365 * 864e5, DAY = 864e5;
const enc = new TextEncoder();
export const rnd = (n = 20) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => (b % 32).toString(32)).join('');
const sha = async s => b64u(await crypto.subtle.digest('SHA-256', typeof s === 'string' ? enc.encode(s) : s));
const same = (a, b) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1)); return d === 0; };
export const cleanName = s => {
  const n = String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  return /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,14}[\p{L}\p{N}]$/u.test(n) ? n : '';
};
export const cleanOpts = o => ({ target: [21, 31, 51].includes(o?.target) ? o.target : 21, build: o?.build !== false });

// Vafrinn teygir lykilorðið (PBKDF2, 600.000 umferðir) og sendir bara útkomuna.
// Hér er hún söltuð og teygð aftur, svo gagnagrunnurinn geymir aldrei neitt sem hægt er að skrá sig inn með.
async function stretch(pw, salt) {
  const k = await crypto.subtle.importKey('raw', unb64u(pw), 'PBKDF2', false, ['deriveBits']);
  return b64u(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64u(salt), iterations: 5000 }, k, 256));
}
const PW = /^[A-Za-z0-9_-]{43}$/, B64 = /^[A-Za-z0-9_-]+$/, SEALED = /^e1\.[A-Za-z0-9_-]{38,8000}$/;
// Opinber lykill og læstar útgáfur af einkalyklinum. Þjónninn getur ekki opnað þær.
const okKeys = k => /^[A-Za-z0-9_-]{87}$/.test(k?.pub) && [k.wrap, k.rwrap].every(x => typeof x === 'string' && x.length > 100 && x.length < 600 && B64.test(x));
// Nýir kóðar koma sem afleidd tala úr vafranum. Eldri kóðar voru 12 stafir.
const recHash = c => sha(PW.test(c) ? c : String(c ?? '').toLowerCase().replace(/[^0-9a-v]/g, ''));

// Einn staður fyrir alla: aðgangar, hverjir eru á síðunni, boð og tilkynningar.
export class Hub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT, lname TEXT UNIQUE, salt TEXT, hash TEXT, rec TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS sessions(h TEXT PRIMARY KEY, uid TEXT, exp INTEGER);
      CREATE TABLE IF NOT EXISTS subs(endpoint TEXT PRIMARY KEY, uid TEXT, h TEXT, p256dh TEXT, auth TEXT);
      CREATE TABLE IF NOT EXISTS groups(uid TEXT, t TEXT, name TEXT, at INTEGER, PRIMARY KEY(uid, t));
      CREATE TABLE IF NOT EXISTS met(a TEXT, b TEXT, at INTEGER, PRIMARY KEY(a, b));
      CREATE TABLE IF NOT EXISTS pairs(k TEXT PRIMARY KEY, t TEXT);
      CREATE TABLE IF NOT EXISTS invites(id TEXT PRIMARY KEY, a TEXT, b TEXT, t TEXT, name TEXT, opts TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY, a TEXT, an TEXT, b TEXT, bn TEXT, sa INTEGER, sb INTEGER, va INTEGER, vb INTEGER, ta INTEGER, tb INTEGER, at INTEGER, del INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS games_a ON games(a, at);
      CREATE INDEX IF NOT EXISTS games_b ON games(b, at);
      CREATE TABLE IF NOT EXISTS active(t TEXT PRIMARY KEY, a TEXT, an TEXT, b TEXT, bn TEXT, turn INTEGER, at INTEGER);
      CREATE TABLE IF NOT EXISTS msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, k TEXT, a TEXT, b TEXT, text TEXT, at INTEGER, seen INTEGER DEFAULT 0);
      CREATE INDEX IF NOT EXISTS msgs_k ON msgs(k, id);
      CREATE INDEX IF NOT EXISTS msgs_b ON msgs(b, seen);
      CREATE TABLE IF NOT EXISTS ekeys(uid TEXT PRIMARY KEY, pub TEXT, wrap TEXT, rwrap TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS seen(t TEXT, uid TEXT, PRIMARY KEY(t, uid));
    `);
    this.hits = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.vapid = await ctx.storage.get('vapid');
      if (!this.vapid) await ctx.storage.put('vapid', this.vapid = await newVapid());
      // Eigandinn er bundinn við aðganginn sjálfan, ekki nafnið, svo enginn geti tekið nafnið seinna
      this.admin = await ctx.storage.get('admin');
      const own = !this.admin && this.one('SELECT id FROM users WHERE lname=?', 'anton');
      if (own) await ctx.storage.put('admin', this.admin = own.id);
      this.contact = (await ctx.storage.get('contact')) || 'https://github.com/antonstefansson/kasina';
    });
  }

  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  one(q, ...a) { return this.rows(q, ...a)[0]; }
  // Hámark á tilraunir. Skilar true þegar farið er yfir.
  over(key, max, ms) {
    const now = Date.now();
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.end < now) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || h.end < now) { this.hits.set(key, { n: 1, end: now + ms }); return false; }
    return ++h.n > max;
  }

  /* Aðgangar */
  async session(uid) {
    const token = b64u(crypto.getRandomValues(new Uint8Array(32)));
    this.rows('DELETE FROM sessions WHERE exp < ?', Date.now());
    this.rows('INSERT INTO sessions VALUES(?,?,?)', await sha(token), uid, Date.now() + YEAR);
    return token;
  }
  // Listi yfir skráða notendur, bara fyrir eigandann
  users() { return this.rows('SELECT name, at FROM users ORDER BY at DESC'); }
  pub(uid) { return this.one('SELECT pub FROM ekeys WHERE uid=?', uid)?.pub || ''; }
  setKeys(uid, k) { this.rows('INSERT OR REPLACE INTO ekeys VALUES(?,?,?,?,?)', uid, k.pub, k.wrap, k.rwrap, Date.now()); }
  async signup({ name, pw, rec, keys, ip }) {
    name = cleanName(name);
    if (!name) return { err: 'name' };
    if (!PW.test(pw) || !PW.test(rec) || !okKeys(keys)) return { err: 'bad' };
    if (this.over('up:' + ip, 10, 36e5) || this.one('SELECT COUNT(*) n FROM users').n >= 2000) return { err: 'slow' };
    if (/^botti( litli| stóri)?$/.test(name.toLowerCase())) return { err: 'taken' };
    const lname = name.toLowerCase(), salt = b64u(crypto.getRandomValues(new Uint8Array(16))), hash = await stretch(pw, salt);
    if (this.one('SELECT 1 FROM users WHERE lname=?', lname)) return { err: 'taken' };
    const uid = rnd();
    this.rows('INSERT INTO users VALUES(?,?,?,?,?,?,?)', uid, name, lname, salt, hash, await sha(rec), Date.now());
    this.setKeys(uid, keys);
    if (this.admin) this.to(this.admin, { users: this.users() });
    return { token: await this.session(uid), name, uid };
  }
  async login({ name, pw, ip }) {
    const lname = cleanName(name).toLowerCase();
    if (!lname || !PW.test(pw)) return { err: 'login' };
    if (this.over('ip:' + ip, 40, 9e5) || this.over('in:' + lname, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE lname=?', lname);
    const h = await stretch(pw, u?.salt || 'AAAAAAAAAAAAAAAAAAAAAA');
    if (!u || !same(h, u.hash)) return { err: 'login' };
    this.hits.delete('in:' + lname);
    return { token: await this.session(u.id), name: u.name, uid: u.id, keys: this.one('SELECT pub, wrap FROM ekeys WHERE uid=?', u.id) || null };
  }
  // Innskráður notandi opnar spjallið í nýju tæki, eða kveikir á því í fyrsta sinn (keys)
  async unlock({ uid, pw, rec, keys }) {
    if (this.over('un:' + uid, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE id=?', uid);
    if (!u || !PW.test(pw) || !same(await stretch(pw, u.salt), u.hash)) return { err: 'pw' };
    const have = this.one('SELECT pub, wrap FROM ekeys WHERE uid=?', uid);
    if (have || !keys) return { uid, keys: have || null };
    if (!okKeys(keys) || !PW.test(rec)) return { err: 'bad' };
    this.setKeys(uid, keys);
    this.rows('UPDATE users SET rec=? WHERE id=?', await sha(rec), uid);
    this.all();
    return { uid, made: true };
  }
  async recstart({ name, code, ip }) {
    const lname = cleanName(name).toLowerCase();
    if (!lname) return { err: 'code' };
    if (this.over('ip:' + ip, 40, 9e5) || this.over('re:' + lname, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE lname=?', lname), h = await recHash(code);
    if (!u || !same(h, u.rec)) return { err: 'code' };
    return { keys: this.one('SELECT pub, rwrap FROM ekeys WHERE uid=?', u.id) || null };
  }
  async recover({ name, code, pw, rec, keys, ip }) {
    const lname = cleanName(name).toLowerCase();
    if (!lname || !PW.test(pw) || !PW.test(rec) || !okKeys(keys)) return { err: 'code' };
    if (this.over('ip:' + ip, 40, 9e5) || this.over('re:' + lname, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE lname=?', lname);
    const h = await recHash(code);
    if (!u || !same(h, u.rec)) return { err: 'code' };
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
    this.rows('UPDATE users SET salt=?, hash=?, rec=? WHERE id=?', salt, await stretch(pw, salt), await sha(rec), u.id);
    this.setKeys(u.id, keys);
    this.drop(u.id);
    return { token: await this.session(u.id), name: u.name, uid: u.id };
  }
  async auth(token) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token || '')) return null;
    const h = await sha(token);
    const u = this.one('SELECT u.id uid, u.name FROM sessions s JOIN users u ON u.id=s.uid WHERE s.h=? AND s.exp>?', h, Date.now());
    return u ? { ...u, h } : null;
  }
  async logout(token) {
    const h = await sha(token || '');
    this.rows('DELETE FROM sessions WHERE h=?', h);
    this.rows('DELETE FROM subs WHERE h=?', h);
    for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment()?.h === h) ws.close(4001, 'út');
    this.all();
  }
  // Skráir út öll tæki notandans
  drop(uid) {
    this.rows('DELETE FROM sessions WHERE uid=?', uid);
    this.rows('DELETE FROM subs WHERE uid=?', uid);
    for (const ws of this.ctx.getWebSockets(uid)) ws.close(4001, 'út');
  }

  /* Hverjir eru á síðunni */
  async fetch(req) {
    const uid = req.headers.get('x-uid');
    if (this.ctx.getWebSockets(uid).length >= 10) return new Response('Of margir tengdir', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [uid]);
    server.serializeAttachment({ uid, h: req.headers.get('x-h'), vis: true, play: false, at: Date.now() });
    const o = req.headers.get('x-origin');
    if (o?.startsWith('https://') && o !== this.contact) { this.contact = o; await this.ctx.storage.put('contact', o); }
    this.all();
    return new Response(null, { status: 101, webSocket: client });
  }
  live(ws) {
    const a = ws.deserializeAttachment(), seen = Math.max(a?.at || 0, +(this.ctx.getWebSocketAutoResponseTimestamp(ws) || 0));
    return !!a?.vis && ws.readyState === 1 && Date.now() - seen < 75e3;
  }
  here(uid) { return this.ctx.getWebSockets(uid).some(ws => this.live(ws)); }
  online() {
    const m = new Map();
    for (const ws of this.ctx.getWebSockets()) if (this.live(ws)) { const a = ws.deserializeAttachment(); m.set(a.uid, m.get(a.uid) || a.play); }
    return m;
  }
  view(uid, on) {
    const me = this.one('SELECT name FROM users WHERE id=?', uid);
    if (!me) return null;
    const nm = id => this.one('SELECT name FROM users WHERE id=?', id)?.name || '?';
    const by = (a, b) => a.name.localeCompare(b.name);
    this.rows('DELETE FROM invites WHERE at < ?', Date.now() - DAY);
    return {
      me: { uid, name: me.name, pub: this.pub(uid), ...(uid === this.admin && { admin: true }) }, vapid: this.vapid.pub,
      online: [...on].filter(([id]) => id !== uid).map(([id, play]) => ({ uid: id, name: nm(id), play })).sort(by),
      unread: Object.fromEntries(this.rows('SELECT a, COUNT(*) n FROM msgs WHERE b=? AND seen=0 GROUP BY a', uid).map(r => [r.a, r.n])),
      met: this.rows('SELECT id uid, name FROM users WHERE id IN (SELECT b FROM met WHERE a=?1 UNION SELECT a FROM msgs WHERE b=?1 UNION SELECT b FROM msgs WHERE a=?1) LIMIT 100', uid).filter(x => !on.has(x.uid)).sort(by),
      inv: this.rows('SELECT * FROM invites WHERE a=? OR b=? ORDER BY at', uid, uid).map(i => ({ id: i.id, out: i.a === uid, uid: i.a === uid ? i.b : i.a, name: nm(i.a === uid ? i.b : i.a), opts: JSON.parse(i.opts) })),
      open: this.rows('SELECT * FROM active WHERE a=? OR b=? ORDER BY at DESC LIMIT 30', uid, uid).map(r => { const i = r.a === uid ? 0 : 1; return { t: r.t, uid: i ? r.a : r.b, name: i ? r.an : r.bn, turn: r.turn < 0 ? 'sum' : r.turn === i ? 'me' : 'them' }; }),
    };
  }
  // Allir kláraðir leikir notandans, á sama sniði og stigatafla borðsins
  games(uid) {
    const nm = {}, name = (id, n) => (id ? (nm[id] ??= this.one('SELECT name FROM users WHERE id=?', id)?.name || n) : n);
    return Object.fromEntries(this.rows('SELECT * FROM games WHERE (a=? OR b=?) AND del=0 ORDER BY at DESC LIMIT 1000', uid, uid).map(r => [r.id,
      { names: [name(r.a, r.an), name(r.b, r.bn)], scores: [r.sa, r.sb], at: r.at, ...(r.va !== null && { sv: [r.va, r.vb], ti: [r.ta, r.tb] }) }]));
  }
  pushGames(...uids) { for (const u of new Set(uids)) if (u && this.ctx.getWebSockets(u).length) this.to(u, { games: this.games(u) }); }
  save(id, r, uids) {
    const n = i => String(r.names[i]).slice(0, 16), k = x => (x ? x : [null, null]);
    this.rows(`INSERT INTO games VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET a=CASE WHEN a='' THEN excluded.a ELSE a END, b=CASE WHEN b='' THEN excluded.b ELSE b END`,
      id, uids[0], n(0), uids[1], n(1), r.scores[0], r.scores[1], ...k(r.sv), ...k(r.ti), r.at);
  }
  result(id, r, uids) { this.save(id, r, uids); this.pushGames(...uids); }
  tick(s) {
    const old = this.one('SELECT a, b FROM active WHERE t=?', s.t);
    if (!s.on || !s.uids.some(Boolean)) this.rows('DELETE FROM active WHERE t=?', s.t);
    else this.rows('INSERT OR REPLACE INTO active VALUES(?,?,?,?,?,?,?)', s.t, s.uids[0], s.names[0], s.uids[1], s.names[1], s.turn, Date.now());
    const on = this.online();
    for (const u of new Set([...s.uids, old?.a, old?.b])) if (u && this.ctx.getWebSockets(u).length) this.to(u, { hub: this.view(u, on) });
  }
  // Sækir eldri leiki af borðum sem notandinn hefur spilað við. Nafnið í leiknum þarf að passa við aðganginn.
  async collect(uid, ts) {
    const me = this.one('SELECT name FROM users WHERE id=?', uid), eq = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    if (!me) return;
    for (const t of ts) {
      if (this.one('SELECT 1 FROM seen WHERE t=? AND uid=?', t, uid)) continue;
      const { status, res } = await this.env.TABLE.get(this.env.TABLE.idFromName(t)).info(t);
      const mates = this.rows('SELECT u.id, u.name FROM groups g JOIN users u ON u.id=g.uid WHERE g.t=?', t);
      const who = n => mates.find(x => eq(x.name, n))?.id || '';
      for (const [id, r] of Object.entries(res)) if (r.names.some(n => eq(n, me.name))) {
        const u = r.names.map(who);
        this.save(id, r, u);
        if (u[0] && u[1] && u[0] !== u[1]) this.meet(u[0], u[1]);
      }
      if (status.uids.includes(uid)) this.tick(status);
      this.rows('INSERT OR IGNORE INTO seen VALUES(?,?)', t, uid);
      this.pushGames(...mates.map(x => x.id));
    }
  }

  send(ws, m) { try { ws.send(JSON.stringify(m)); } catch {} }
  to(uid, m) { for (const ws of this.ctx.getWebSockets(uid)) this.send(ws, m); }
  all() {
    const on = this.online(), seen = new Map();
    for (const ws of this.ctx.getWebSockets()) {
      const { uid } = ws.deserializeAttachment();
      if (!seen.has(uid)) seen.set(uid, this.view(uid, on));
      if (seen.get(uid)) this.send(ws, { hub: seen.get(uid) });
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 12000) return ws.close(1009, 'of stórt');
    let m; try { m = JSON.parse(raw); } catch { return; }
    const a = ws.deserializeAttachment();
    if (!m || typeof m !== 'object' || !a) return;
    let err;
    try { err = await this.run(m, a, ws); } catch (e) { console.error(e); err = 'bad'; }
    if (m.n) this.send(ws, { n: m.n, err });
  }
  async run(m, a, ws) {
    const uid = a.uid;
    if (m.a === 'vis') {
      ws.serializeAttachment({ ...a, vis: !!m.v, play: !!m.play, at: Date.now() });
      return this.all();
    }
    if (m.a === 'who') return this.send(ws, { hub: this.view(uid, this.online()) });
    if (m.a === 'users') { if (!this.admin || uid !== this.admin) return 'bad'; return this.send(ws, { users: this.users() }); }
    if (m.a === 'groups') {
      if (!Array.isArray(m.list)) return 'bad';
      const ts = m.list.slice(0, 50).map(g => g?.t).filter(t => T.test(t));
      for (const t of ts) this.group(uid, t, '');
      await this.collect(uid, this.rows('SELECT t FROM groups WHERE uid=?', uid).map(g => g.t));
      // Athugar hvort leikirnir á listanum séu enn í gangi
      for (const { t } of this.rows('SELECT t FROM active WHERE a=? OR b=?', uid, uid)) this.tick((await this.env.TABLE.get(this.env.TABLE.idFromName(t)).info(t)).status);
      this.send(ws, { games: this.games(uid) });
      return this.all();
    }
    // Leikur spilaður á einum síma
    if (m.a === 'local') {
      const r = m.r, me = this.one('SELECT name FROM users WHERE id=?', uid)?.name.toLowerCase();
      if (!/^[0-9a-z]{4,20}$/.test(m.id) || !Array.isArray(r?.names) || !Array.isArray(r?.scores)) return 'bad';
      const names = [0, 1].map(i => String(r.names[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 16)), scores = [0, 1].map(i => Number(r.scores[i])), at = Number(r.at);
      const i = names.findIndex(n => n.toLowerCase() === me), pair = a => Array.isArray(a) && a.length === 2 && a.every(x => Number.isInteger(x) && x >= 0 && x < 1000);
      if (i < 0 || !names[1 - i] || names[0].toLowerCase() === names[1].toLowerCase() || !pair(scores) || !Number.isFinite(at) || this.one('SELECT 1 FROM games WHERE id=?', m.id)) return 'bad';
      const other = this.one('SELECT u.id FROM met m JOIN users u ON u.id=m.b WHERE m.a=? AND u.lname=?', uid, names[1 - i].toLowerCase())?.id || '';
      return this.result(m.id, { names, scores, at, ...(pair(r.sv) && pair(r.ti) && { sv: r.sv, ti: r.ti }) }, i ? [other, uid] : [uid, other]);
    }
    if (['thread', 'say', 'read', 'unsay', 'reseal'].includes(m.a)) return this.chat(uid, m, ws);
    if (m.a === 'invite') return this.invite(uid, m);
    if (m.a === 'cancel') { this.rows('DELETE FROM invites WHERE id=? AND a=?', String(m.id), uid); return this.all(); }
    if (m.a === 'answer') return this.answer(uid, m);
    if (m.a === 'sub') {
      if (!okSub(m)) return 'bad';
      this.rows('INSERT OR REPLACE INTO subs VALUES(?,?,?,?,?)', m.endpoint, uid, a.h, m.p256dh, m.auth);
      this.rows('DELETE FROM subs WHERE uid=? AND endpoint NOT IN (SELECT endpoint FROM subs WHERE uid=? ORDER BY rowid DESC LIMIT 10)', uid, uid);
      return;
    }
    if (m.a === 'unsub') { this.rows('DELETE FROM subs WHERE endpoint=? AND uid=?', String(m.endpoint), uid); return; }
    if (m.a === 'test') {
      if (this.over('test:' + uid, 10, 6e5)) return 'slow';
      return (await this.push(uid, { title: 'Kasína', body: 'Tilkynningar virka!', url: '/', tag: 'test' })) ? undefined : 'push';
    }
    if (m.a === 'erase') {
      for (const [q, n] of [['DELETE FROM groups WHERE uid=?', 1], ['DELETE FROM met WHERE a=? OR b=?', 2], ['DELETE FROM invites WHERE a=? OR b=?', 2], ['DELETE FROM seen WHERE uid=?', 1], ['DELETE FROM ekeys WHERE uid=?', 1], ['DELETE FROM msgs WHERE a=? OR b=?', 2], ['DELETE FROM users WHERE id=?', 1]]) this.rows(q, ...Array(n).fill(uid));
      this.rows("UPDATE games SET a='' WHERE a=?", uid); this.rows("UPDATE games SET b='' WHERE b=?", uid); this.rows("DELETE FROM games WHERE a='' AND b=''");
      this.drop(uid);
      return this.all();
    }
    return 'bad';
  }
  webSocketClose(ws) { try { ws.close(); } catch {} this.all(); }
  webSocketError() { this.all(); }

  group(uid, t, name) {
    this.rows('INSERT INTO groups VALUES(?,?,?,?) ON CONFLICT(uid,t) DO UPDATE SET name=CASE WHEN excluded.name<>\'\' THEN excluded.name ELSE name END', uid, t, String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 36), Date.now());
    this.rows('DELETE FROM groups WHERE uid=? AND t NOT IN (SELECT t FROM groups WHERE uid=? ORDER BY at DESC LIMIT 50)', uid, uid);
  }

  /* Spjall milli tveggja */
  knows(a, b) { return !!this.one('SELECT 1 FROM met WHERE a=?1 AND b=?2 UNION ALL SELECT 1 FROM msgs WHERE a=?2 AND b=?1 LIMIT 1', a, b); }
  chat(uid, m, ws) {
    // Eldri skilaboð voru ólæst. Sá sem sendi þau læsir þeim eftir á.
    if (m.a === 'reseal') {
      const x = this.one("SELECT b FROM msgs WHERE id=? AND a=? AND text NOT LIKE 'e1.%'", Number(m.id) || 0, uid);
      if (!x || typeof m.text !== 'string' || !SEALED.test(m.text)) return 'bad';
      this.rows('UPDATE msgs SET text=? WHERE id=?', m.text, Number(m.id));
      return;
    }
    if (m.a === 'unsay') {
      const x = this.one('SELECT a, b FROM msgs WHERE id=? AND a=?', Number(m.id) || 0, uid);
      if (!x) return 'bad';
      this.rows('DELETE FROM msgs WHERE id=?', Number(m.id));
      this.to(x.a, { unmsg: Number(m.id) }); this.to(x.b, { unmsg: Number(m.id) });
      return this.fresh(x.b);
    }
    const to = this.one('SELECT id, name FROM users WHERE id=?', String(m.uid));
    if (!to || to.id === uid) return 'bad';
    const k = [uid, to.id].sort().join('.'), out = (x, me) => ({ id: x.id, me: x.a === me, text: x.text, at: x.at });
    if (m.a === 'say') {
      // Aðeins læstur texti er geymdur
      const text = m.text, mine = this.pub(uid);
      if (typeof text !== 'string' || !SEALED.test(text) || !mine || !this.pub(to.id)) return 'bad';
      if (!this.here(to.id) && !this.knows(uid, to.id)) return 'away';
      if (this.over('say:' + uid, 40, 6e4)) return 'slow';
      const at = Date.now();
      const { id } = this.one('INSERT INTO msgs(k, a, b, text, at) VALUES(?,?,?,?,?) RETURNING id', k, uid, to.id, text, at);
      // Geymir síðustu 500 skilaboðin í hverjum þræði
      this.rows('DELETE FROM msgs WHERE k=? AND id <= COALESCE((SELECT id FROM msgs WHERE k=? ORDER BY id DESC LIMIT 1 OFFSET 500), 0)', k, k);
      const name = this.one('SELECT name FROM users WHERE id=?', uid).name, x = { id, a: uid, text, at };
      this.to(uid, { msg: { uid: to.id, name: to.name, pub: this.pub(to.id), ...out(x, uid) } });
      this.to(to.id, { msg: { uid, name, pub: mine, ...out(x, to.id) } });
      this.fresh(to.id);
      if (!this.here(to.id)) this.ctx.waitUntil(this.push(to.id, { title: name, body: 'Ný skilaboð', url: '/#s.' + uid, tag: 's' + uid, ...(text.length < 2400 && { e: { c: text, f: uid, t: to.id, p: mine } }) }));
      return;
    }
    if (m.a === 'thread') {
      const before = Number(m.before) || Number.MAX_SAFE_INTEGER, l = this.rows('SELECT * FROM msgs WHERE k=? AND id<? ORDER BY id DESC LIMIT 51', k, before);
      this.send(ws, { thread: { uid: to.id, name: to.name, pub: this.pub(to.id), old: !!m.before, more: l.length > 50, list: l.slice(0, 50).reverse().map(x => out(x, uid)) } });
    }
    this.rows('UPDATE msgs SET seen=1 WHERE k=? AND b=? AND seen=0', k, uid);
    this.fresh(uid);
  }
  fresh(uid) { if (this.ctx.getWebSockets(uid).length) this.to(uid, { hub: this.view(uid, this.online()) }); }

  /* Boð í leik */
  async invite(uid, m) {
    const to = this.one('SELECT id, name FROM users WHERE id=?', String(m.uid)), me = this.one('SELECT name FROM users WHERE id=?', uid);
    if (!to || !me || to.id === uid) return 'bad';
    if (!this.here(to.id) && !this.knows(uid, to.id)) return 'gone';
    if (this.over('inv:' + uid, 30, 36e5)) return 'slow';
    const k = [uid, to.id].sort().join('.'), name = me.name + ' og ' + to.name;
    let t = this.one('SELECT t FROM pairs WHERE k=?', k)?.t;
    if (!t) this.rows('INSERT INTO pairs VALUES(?,?)', k, t = rnd());
    this.rows('DELETE FROM invites WHERE a=? AND b=?', uid, to.id);
    this.rows('INSERT INTO invites VALUES(?,?,?,?,?,?,?)', rnd(), uid, to.id, t, name, JSON.stringify(cleanOpts(m.opts)), Date.now());
    this.all();
    if (!this.here(to.id)) this.ctx.waitUntil(this.push(to.id, { title: 'Kasína', body: me.name + ' býður þér í leik', url: '/', tag: 'bod' }));
  }
  async answer(uid, m) {
    const i = this.one('SELECT * FROM invites WHERE id=? AND b=?', String(m.id), uid);
    if (!i) return 'gone';
    const who = id => ({ uid: id, name: this.one('SELECT name FROM users WHERE id=?', id)?.name });
    const from = who(i.a), me = who(uid);
    if (!m.ok) {
      this.rows('DELETE FROM invites WHERE id=?', i.id);
      this.to(i.a, { note: me.name + ' kemst ekki núna' });
      return this.all();
    }
    const r = await this.env.TABLE.get(this.env.TABLE.idFromName(i.t)).start({ t: i.t, name: i.name, players: [from, me], opts: JSON.parse(i.opts) });
    if (r.err) return r.err;
    this.rows('DELETE FROM invites WHERE (a=? AND b=?) OR (a=? AND b=?)', i.a, i.b, i.b, i.a);
    for (const p of [i.a, i.b]) { this.group(p, i.t, r.name); this.rows('INSERT OR IGNORE INTO seen VALUES(?,?)', i.t, p); }
    this.meet(i.a, i.b);
    this.to(uid, { go: i.t });
    this.to(i.a, { go: i.t, by: me.name });
    this.all();
    if (!this.here(i.a)) this.ctx.waitUntil(this.push(i.a, { title: 'Kasína', body: me.name + ' þáði boðið og leikurinn er byrjaður', url: '/#' + i.t, tag: 't' + i.t }));
  }
  meet(a, b) { for (const [x, y] of [[a, b], [b, a]]) this.rows('INSERT OR REPLACE INTO met VALUES(?,?,?)', x, y, Date.now()); }

  /* Tilkynningar. Skilar fjölda tækja sem tóku við. */
  async push(uid, data) {
    const subs = this.rows('SELECT * FROM subs WHERE uid=?', uid);
    if (this.env.LOG_PUSH) console.log('PUSH', this.one('SELECT name FROM users WHERE id=?', uid)?.name, JSON.stringify(data));
    const ok = await Promise.all(subs.map(async s => {
      try {
        const r = await sendPush(s, data, this.vapid, this.contact);
        if (r.status === 404 || r.status === 410) this.rows('DELETE FROM subs WHERE endpoint=?', s.endpoint);
        else if (!r.ok) console.error('push', r.status, new URL(s.endpoint).hostname, (await r.text()).slice(0, 200));
        return r.ok;
      } catch (e) { console.error('push', String(e)); return false; }
    }));
    return ok.filter(Boolean).length;
  }
}
