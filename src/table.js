import { DurableObject } from 'cloudflare:workers';
import { EMOTES, play, merge, moveLine, newGame, nextDeal } from '../public/engine.js';
import { cleanOpts } from './hub.js';

const ID = /^[0-9a-v]{20}$/, GAME = /^[0-9a-z]{4,20}$/, MAX_RESULTS = 2000;
const name = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Spilari';

// Einn hópur: nafn, tvö sæti, einn leikur í gangi og stigatafla.
export class Table extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('state')) || { seats: [null, null], opts: null, g: null };
      this.name = (await ctx.storage.get('name')) || '';
      this.t = (await ctx.storage.get('t')) || '';
      // Eldri leikir: ásabunki var skráður sem 1 en er nú 14
      for (const t of this.s.g?.table || []) if (t.v === 1) t.v = 14;
      if (this.s.g) this.s.g.table = merge(this.s.g.table);
      this.res = Object.fromEntries([...(await ctx.storage.list({ prefix: 'r:' }))].map(([k, v]) => [k.slice(2), v]));
    });
  }

  async fetch(req) {
    await this.setT(req.headers.get('x-t'));
    if (this.ctx.getWebSockets().length >= 20) return new Response('Of margir tengdir', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ uid: req.headers.get('x-uid') || '', name: decodeURIComponent(req.headers.get('x-name') || ''), vis: true, at: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async setT(t) { if (t && this.t !== t) { this.t = t; await this.ctx.storage.put('t', t); } }

  // Sæti innskráðs notanda fylgir aðganginum, sæti gests fylgir lyklinum í símanum
  seat(a) { return this.s.seats.findIndex(x => x && (x.uid ? x.uid === a.uid : x.key === a.key)); }

  // Er spilarinn með borðið opið fyrir framan sig?
  present(i) {
    return this.ctx.getWebSockets().some(ws => {
      const a = ws.deserializeAttachment();
      if (!a?.key || !a.vis || ws.readyState !== 1 || this.seat(a) !== i) return false;
      return Date.now() - Math.max(a.at || 0, +(this.ctx.getWebSocketAutoResponseTimestamp(ws) || 0)) < 75e3;
    });
  }
  hub() { return this.env.HUB.get(this.env.HUB.idFromName('hub')); }
  // Lætur hinn vita í símann ef hann er ekki við borðið
  nudge(me) {
    const o = 1 - me, g = this.s.g, x = this.s.seats[o];
    if (!g || !x?.uid || !this.t || (g.phase === 'play' && g.turn !== o) || this.present(o)) return;
    const title = g.phase === 'play' ? 'Þú átt leik!' : g.phase === 'done' ? g.names[g.scores[0] > g.scores[1] ? 0 : 1] + ' vinnur!' : 'Gjöfinni er lokið';
    const body = g.phase === 'play' ? moveLine(g) : g.names.map((n, i) => n + ' ' + g.scores[i]).join(', ');
    this.ctx.waitUntil(this.hub().push(x.uid, { title, body, url: '/#' + this.t, tag: 't' + this.t }));
  }
  // Boð var þegið: setur báða við borðið, nema aðrir séu í miðjum leik
  async start({ t, name, players, opts }) {
    await this.setT(t);
    const { seats, g } = this.s, uids = players.map(p => p.uid);
    const ours = seats.every(x => x && uids.includes(x.uid));
    if (!this.name && name) await this.ctx.storage.put('name', this.name = name);
    if (ours && g && g.phase !== 'done') return { name: this.name };
    if (!ours && seats.some(x => x && !uids.includes(x.uid)) && g?.phase !== 'done') return { err: 'busy' };
    await this.put({ seats: players.map(p => ({ key: '', uid: p.uid, name: p.name })), opts, g: newGame(players.map(p => p.name), opts) });
    return { name: this.name };
  }

  // Hver spilari sér bara sína hönd. Stokkurinn og teknu spilin fara aldrei út, bara fjöldinn.
  view(a) {
    const me = this.seat(a), g = this.s.g, hide = a => a.map(() => 0);
    return {
      me, name: this.name, seats: this.s.seats.map(x => x && { name: x.name, acct: !!x.uid, ...(me >= 0 && a.uid && x.uid && { uid: x.uid }) }),
      g: g && { ...g, deck: hide(g.deck), taken: g.taken.map(hide), hands: g.hands.map((h, i) => (i === me ? h : hide(h))) },
    };
  }

  send(ws, m) { try { ws.send(JSON.stringify(m)); } catch {} }
  all(withRes) {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment();
      if (a?.key) this.send(ws, { state: this.view(a), ...(withRes && { res: this.res }) });
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4000) return ws.close(1009, 'of stórt');
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.a === 'hello') {
      if (!ID.test(m.key)) return ws.close(1008, 'lykill');
      const a = { ...ws.deserializeAttachment(), key: m.key, vis: m.vis !== false, at: Date.now() };
      ws.serializeAttachment(a);
      // Gestur sem skráir sig inn heldur sætinu sínu
      const i = a.uid ? this.s.seats.findIndex(x => x && !x.uid && x.key === m.key) : -1;
      if (i >= 0 && !this.s.seats.some(x => x?.uid === a.uid)) {
        const s = JSON.parse(JSON.stringify(this.s));
        s.seats[i] = { key: m.key, uid: a.uid, name: a.name };
        if (s.g) s.g.names[i] = a.name;
        await this.put(s);
      }
      return this.send(ws, { state: this.view(a), res: this.res });
    }
    const key = ws.deserializeAttachment();
    if (!key?.key) return;
    if (m.a === 'vis') return ws.serializeAttachment({ ...key, vis: !!m.v, at: Date.now() });
    let err;
    try { err = await this.run(m, key); } catch (e) { console.error(e); err = 'bad'; }
    this.send(ws, { n: m.n, err });
  }

  async run(m, key) {
    const s = this.s, me = this.seat(key), g = s.g;
    if (m.a === 'sit') {
      if (me >= 0) return;
      const i = s.seats.findIndex(x => !x);
      if (i < 0) return 'full';
      const seats = s.seats.slice(); seats[i] = { key: key.key, uid: key.uid || '', name: key.name || name(m.name) };
      const both = seats[0] && seats[1];
      const opts = s.seats[1 - i] && s.opts ? s.opts
        : cleanOpts(m.opts);
      await this.put({ seats, opts, g: both ? newGame(seats.map(x => x.name), opts) : null });
      if (both) {
        if (seats[0].uid && seats[1].uid) this.ctx.waitUntil(this.hub().meet(seats[0].uid, seats[1].uid));
        this.nudge(i);
      }
      return;
    }
    if (m.a === 'name') {
      const n = String(m.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 24);
      if (!n) return 'bad';
      await this.ctx.storage.put('name', n); this.name = n;
      return this.all();
    }
    if (m.a === 'free') return this.put({ seats: [null, null], opts: null, g: null });
    if (m.a === 'record') {
      const r = m.r;
      if (!GAME.test(m.id) || !Array.isArray(r?.names) || !Array.isArray(r?.scores)) return 'bad';
      const scores = r.scores.slice(0, 2).map(Number), at = Number(r.at);
      if (scores.length !== 2 || !scores.every(x => Number.isInteger(x) && x >= 0 && x < 1000) || !Number.isFinite(at)) return 'bad';
      return this.record(m.id, { names: [name(r.names[0]), name(r.names[1])], scores, at });
    }
    if (m.a === 'del') {
      if (!GAME.test(m.id)) return 'bad';
      await this.ctx.storage.delete('r:' + m.id); delete this.res[m.id];
      return this.all(true);
    }
    if (m.a === 'emote') {
      if (me < 0 || !Number.isInteger(m.i) || !EMOTES[m.i]) return 'bad';
      const now = Date.now(); this.said ||= {};
      if (now - (this.said[me] || 0) < 800) return 'bad';
      this.said[me] = now;
      for (const w of this.ctx.getWebSockets()) if (w.deserializeAttachment()?.key) this.send(w, { emote: { p: me, i: m.i } });
      return;
    }
    if (me < 0 || !g) return 'bad';
    if (m.id !== g.id) return 'stale';
    if (m.a === 'again') {
      if (g.phase !== 'done') return 'stale';
      await this.put({ ...s, g: newGame(g.names, g) });
      return this.nudge(me);
    }
    if (m.rev !== g.rev) return 'stale';
    if (m.a === 'next') {
      if (g.phase !== 'sum') return 'stale';
      await this.put({ ...s, g: nextDeal(g) });
      return this.nudge(me);
    }
    if (m.a === 'play') {
      const idx = Array.isArray(m.idx) ? m.idx : [];
      if (!['take', 'build', 'lay'].includes(m.act) || new Set(idx).size !== idx.length || !idx.every(i => Number.isInteger(i) && i >= 0 && i < g.table.length)) return 'bad';
      const ng = play(g, me, m.card, m.act, idx, m.v);
      if (!ng) return 'bad';
      await this.put({ ...s, g: ng });
      this.nudge(me);
      if (ng.phase === 'done') await this.record(ng.id, { names: ng.names, scores: ng.scores, at: Date.now(), ...ng.tot });
      return;
    }
    return 'bad';
  }

  async put(s) {
    // Líka þegar borðið er losað: þá voru það þeir sem sátu áður sem þurfa að vita af því
    const tell = [...this.s.seats, ...s.seats].some(x => x?.uid);
    await this.ctx.storage.put('state', s); this.s = s; this.all();
    if (tell && this.t) this.ctx.waitUntil(this.hub().tick(this.status()));
  }

  status() {
    const { seats, g } = this.s;
    return { t: this.t, uids: seats.map(x => x?.uid || ''), names: g ? g.names : seats.map(x => x?.name || ''), turn: g?.phase === 'play' ? g.turn : -1, on: !!g && g.phase !== 'done' };
  }
  async info(t) { await this.setT(t); return { status: this.status(), res: this.res }; }

  async record(id, r) {
    if (this.res[id]) return;
    if (Object.keys(this.res).length >= MAX_RESULTS) return 'bad';
    await this.ctx.storage.put('r:' + id, r); this.res[id] = r; this.all(true);
    const uids = this.s.seats.map(x => x?.uid || '');
    if (this.s.g?.id === id && uids.some(Boolean)) this.ctx.waitUntil(this.hub().result(id, r, uids));
  }

  webSocketClose(ws) { try { ws.close(); } catch {} }
  webSocketError() {}
}
