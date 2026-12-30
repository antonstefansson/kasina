export { Hub } from './hub.js';
export { Table } from './table.js';

const COOKIE = '__Host-kasina';
const hub = env => env.HUB.get(env.HUB.idFromName('hub'));
const token = req => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get('Cookie') || '')?.[1] || '';
const cookie = (v, age) => `${COOKIE}=${v}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const json = (o, status = 200, set) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(set && { 'Set-Cookie': set }) } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname;
    const api = /^\/api\/(me|signup|login|recstart|recover|unlock|logout)$/.exec(p)?.[1];
    const ws = /^\/ws\/(hub|[0-9a-v]{20})$/.exec(p)?.[1];
    if (!api && !ws) return new Response('Síðan fannst ekki', { status: 404 });

    if (api === 'me') return json({ name: (await hub(env).auth(token(req)))?.name || null });
    // Aðrar síður mega ekki nota innskráningu gesta okkar
    if (req.headers.get('Origin') !== url.origin) return json({ err: 'bad' }, 403);

    if (api) {
      if (req.method !== 'POST') return json({ err: 'bad' }, 405);
      if (api === 'logout') { await hub(env).logout(token(req)); return json({}, 200, cookie('', 0)); }
      const raw = await req.text();
      let b; try { b = raw.length < 4000 && JSON.parse(raw); } catch {}
      if (!b || typeof b !== 'object') return json({ err: 'bad' }, 400);
      const me = api === 'unlock' ? await hub(env).auth(token(req)) : null;
      if (api === 'unlock' && !me) return json({ err: 'login' }, 401);
      const r = await hub(env)[api]({ uid: me?.uid, rec: String(b.rec ?? ''), keys: b.keys && typeof b.keys === 'object' ? { pub: b.keys.pub, wrap: b.keys.wrap, rwrap: b.keys.rwrap } : null, name: String(b.name ?? ''), pw: String(b.pw ?? ''), code: String(b.code ?? ''), ip: req.headers.get('CF-Connecting-IP') || '' });
      return r.err ? json({ err: r.err }, 400) : json({ name: r.name, uid: r.uid, keys: r.keys, made: r.made }, 200, r.token && cookie(r.token, 31536000));
    }

    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Vantar WebSocket', { status: 426 });
    const me = token(req) ? await hub(env).auth(token(req)) : null;
    // Hausarnir eru alltaf skrifaðir upp á nýtt hér, svo enginn getur þóst vera annar
    const h = new Headers(req.headers);
    h.set('x-uid', me?.uid || ''); h.set('x-name', encodeURIComponent(me?.name || '')); h.set('x-h', me?.h || ''); h.set('x-origin', url.origin); h.set('x-t', ws === 'hub' ? '' : ws);
    const r = new Request(req, { headers: h });
    if (ws === 'hub') return me ? hub(env).fetch(r) : new Response('Ekki innskráður', { status: 401 });
    return env.TABLE.get(env.TABLE.idFromName(ws)).fetch(r);
  },
};
