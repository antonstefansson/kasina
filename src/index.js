import { DurableObject } from 'cloudflare:workers';
import { EMOTES, play, merge, newGame, nextDeal } from '../public/engine.js';

const ID = /^[0-9a-v]{20}$/, GAME = /^[0-9a-z]{4,20}$/, MAX_RESULTS = 2000;
const name = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Spilari';

export default {
  async fetch(req, env) {
    const m = /^\/ws\/([0-9a-v]{20})$/.exec(new URL(req.url).pathname);
    if (!m) return new Response('Síðan fannst ekki', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Vantar WebSocket', { status: 426 });
    return env.TABLE.get(env.TABLE.idFromName(m[1])).fetch(req);
  },
};

// Einn hópur: nafn, tvö sæti, einn leikur í gangi og stigatafla.
export class Table extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get('state')) || { seats: [null, null], opts: null, g: null };
      this.name = (await ctx.storage.get('name')) || '';
      // Eldri leikir: ásabunki var skráður sem 1 en er nú 14
      for (const t of this.s.g?.table || []) if (t.v === 1) t.v = 14;
      if (this.s.g) this.s.g.table = merge(this.s.g.table);
      this.res = Object.fromEntries([...(await ctx.storage.list({ prefix: 'r:' }))].map(([k, v]) => [k.slice(2), v]));
    });
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= 20) return new Response('Of margir tengdir', { status: 429 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  seat(key) { return this.s.seats.findIndex(x => x && x.key === key); }

  // Hver spilari sér bara sína hönd. Stokkurinn og teknu spilin fara aldrei út, bara fjöldinn.
  view(key) {
    const me = this.seat(key), g = this.s.g, hide = a => a.map(() => 0);
    return {
      me, name: this.name, seats: this.s.seats.map(x => x && { name: x.name }),
      g: g && { ...g, deck: hide(g.deck), taken: g.taken.map(hide), hands: g.hands.map((h, i) => (i === me ? h : hide(h))) },
    };
  }

  send(ws, m) { try { ws.send(JSON.stringify(m)); } catch {} }
  all(withRes) {
    for (const ws of this.ctx.getWebSockets()) {
      const key = ws.deserializeAttachment()?.key;
      if (key) this.send(ws, { state: this.view(key), ...(withRes && { res: this.res }) });
    }
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4000) return ws.close(1009, 'of stórt');
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.a === 'hello') {
      if (!ID.test(m.key)) return ws.close(1008, 'lykill');
      ws.serializeAttachment({ key: m.key });
      return this.send(ws, { state: this.view(m.key), res: this.res });
    }
    const key = ws.deserializeAttachment()?.key;
    if (!key) return;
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
      const seats = s.seats.slice(); seats[i] = { key, name: name(m.name) };
      const both = seats[0] && seats[1];
      const opts = s.seats[1 - i] && s.opts ? s.opts
        : { target: [21, 31, 51].includes(m.opts?.target) ? m.opts.target : 21, build: m.opts?.build !== false };
      return this.put({ seats, opts, g: both ? newGame(seats.map(x => x.name), opts) : null });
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
    if (m.a === 'again') return g.phase === 'done' ? this.put({ ...s, g: newGame(g.names, g) }) : 'stale';
    if (m.rev !== g.rev) return 'stale';
    if (m.a === 'next') return g.phase === 'sum' ? this.put({ ...s, g: nextDeal(g) }) : 'stale';
    if (m.a === 'play') {
      const idx = Array.isArray(m.idx) ? m.idx : [];
      if (!['take', 'build', 'lay'].includes(m.act) || new Set(idx).size !== idx.length || !idx.every(i => Number.isInteger(i) && i >= 0 && i < g.table.length)) return 'bad';
      const ng = play(g, me, m.card, m.act, idx, m.v);
      if (!ng) return 'bad';
      await this.put({ ...s, g: ng });
      if (ng.phase === 'done') await this.record(ng.id, { names: ng.names, scores: ng.scores, at: Date.now() });
      return;
    }
    return 'bad';
  }

  async put(s) { await this.ctx.storage.put('state', s); this.s = s; this.all(); }

  async record(id, r) {
    if (this.res[id]) return;
    if (Object.keys(this.res).length >= MAX_RESULTS) return 'bad';
    await this.ctx.storage.put('r:' + id, r); this.res[id] = r; this.all(true);
  }

  webSocketClose(ws) { try { ws.close(); } catch {} }
  webSocketError() {}
}
