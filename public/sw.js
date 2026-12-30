// Tekur við tilkynningum. Geymir engar síður, svo appið er alltaf nýjasta útgáfan.
importScripts('/e2e.js');
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil((async () => {
    let body = d.body || '';
    // Skilaboð koma læst. Síminn opnar þau sjálfur, þjónninn getur það ekki.
    if (d.e) try { const k = await E2E.load(d.e.t), t = await E2E.read(k, d.e.p, d.e.f, d.e.t, d.e.c); body = t.length > 160 ? t.slice(0, 157) + '…' : t; } catch {}
    await self.registration.showNotification(d.title || 'Kasína', { body, icon: '/icon-192.png', tag: d.tag, renotify: !!d.tag, data: { url: d.url || '/' } });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil((async () => {
    const [c] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!c) return self.clients.openWindow(url);
    await c.focus(); c.postMessage({ url });
  })());
});
