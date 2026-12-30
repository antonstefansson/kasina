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
const PW = /^[A-Za-z0-9_-]{43}$/;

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
    `);
    this.hits = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.vapid = await ctx.storage.get('vapid');
      if (!this.vapid) await ctx.storage.put('vapid', this.vapid = await newVapid());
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
  async signup({ name, pw, ip }) {
    name = cleanName(name);
    if (!name || !PW.test(pw)) return { err: 'name' };
    if (this.over('up:' + ip, 10, 36e5) || this.one('SELECT COUNT(*) n FROM users').n >= 2000) return { err: 'slow' };
    const lname = name.toLowerCase(), salt = b64u(crypto.getRandomValues(new Uint8Array(16))), hash = await stretch(pw, salt);
    if (this.one('SELECT 1 FROM users WHERE lname=?', lname)) return { err: 'taken' };
    const uid = rnd(), code = rnd(12);
    this.rows('INSERT INTO users VALUES(?,?,?,?,?,?,?)', uid, name, lname, salt, hash, await sha(code), Date.now());
    return { token: await this.session(uid), name, code };
  }
  async login({ name, pw, ip }) {
    const lname = cleanName(name).toLowerCase();
    if (!lname || !PW.test(pw)) return { err: 'login' };
    if (this.over('ip:' + ip, 40, 9e5) || this.over('in:' + lname, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE lname=?', lname);
    const h = await stretch(pw, u?.salt || 'AAAAAAAAAAAAAAAAAAAAAA');
    if (!u || !same(h, u.hash)) return { err: 'login' };
    this.hits.delete('in:' + lname);
    return { token: await this.session(u.id), name: u.name };
  }
  async recover({ name, code, pw, ip }) {
    const lname = cleanName(name).toLowerCase();
    if (!lname || !PW.test(pw)) return { err: 'code' };
    if (this.over('ip:' + ip, 40, 9e5) || this.over('re:' + lname, 12, 9e5)) return { err: 'slow' };
    const u = this.one('SELECT * FROM users WHERE lname=?', lname);
    const h = await sha(String(code ?? '').toLowerCase().replace(/[^0-9a-v]/g, ''));
    if (!u || !same(h, u.rec)) return { err: 'code' };
    const salt = b64u(crypto.getRandomValues(new Uint8Array(16))), next = rnd(12);
    this.rows('UPDATE users SET salt=?, hash=?, rec=? WHERE id=?', salt, await stretch(pw, salt), await sha(next), u.id);
    this.drop(u.id);
    return { token: await this.session(u.id), name: u.name, code: next };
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
    const shared = {};
    for (const r of this.rows('SELECT o.uid, o.t FROM groups g JOIN groups o ON o.t=g.t AND o.uid<>g.uid WHERE g.uid=? ORDER BY o.at DESC', uid)) (shared[r.uid] ||= []).push(r.t);
    const nm = id => this.one('SELECT name FROM users WHERE id=?', id)?.name || '?';
    const by = (a, b) => a.name.localeCompare(b.name);
    this.rows('DELETE FROM invites WHERE at < ?', Date.now() - DAY);
    return {
      me: { uid, name: me.name }, vapid: this.vapid.pub,
      online: [...on].filter(([id]) => id !== uid).map(([id, play]) => ({ uid: id, name: nm(id), play, g: shared[id] || [] })).sort(by),
      met: this.rows('SELECT u.id uid, u.name FROM met m JOIN users u ON u.id=m.b WHERE m.a=? ORDER BY m.at DESC LIMIT 50', uid).filter(x => !on.has(x.uid)).map(x => ({ ...x, g: shared[x.uid] || [] })).sort(by),
      inv: this.rows('SELECT * FROM invites WHERE a=? OR b=? ORDER BY at', uid, uid).map(i => ({ id: i.id, out: i.a === uid, uid: i.a === uid ? i.b : i.a, name: nm(i.a === uid ? i.b : i.a), group: i.name, opts: JSON.parse(i.opts) })),
      groups: this.rows('SELECT t, name FROM groups WHERE uid=? ORDER BY at DESC', uid),
    };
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
    if (m.a === 'groups') {
      if (!Array.isArray(m.list)) return 'bad';
      for (const g of m.list.slice(0, 50)) if (T.test(g?.t)) this.group(uid, g.t, g.name);
      return this.all();
    }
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
      for (const [q, n] of [['DELETE FROM groups WHERE uid=?', 1], ['DELETE FROM met WHERE a=? OR b=?', 2], ['DELETE FROM invites WHERE a=? OR b=?', 2], ['DELETE FROM users WHERE id=?', 1]]) this.rows(q, ...Array(n).fill(uid));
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

  /* Boð í leik */
  async invite(uid, m) {
    const to = this.one('SELECT id, name FROM users WHERE id=?', String(m.uid)), me = this.one('SELECT name FROM users WHERE id=?', uid);
    if (!to || !me || to.id === uid) return 'bad';
    if (!this.here(to.id) && !this.one('SELECT 1 FROM met WHERE a=? AND b=?', uid, to.id)) return 'gone';
    if (this.over('inv:' + uid, 30, 36e5)) return 'slow';
    let t = m.t, name;
    if (t) {
      const g = this.one('SELECT name FROM groups WHERE uid=? AND t=?', uid, String(t));
      if (!g) return 'bad';
      name = g.name;
    } else {
      const k = [uid, to.id].sort().join('.');
      t = this.one('SELECT t FROM pairs WHERE k=?', k)?.t;
      if (!t) this.rows('INSERT INTO pairs VALUES(?,?)', k, t = rnd());
      name = me.name + ' og ' + to.name;
    }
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
    for (const p of [i.a, i.b]) this.group(p, i.t, r.name);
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
