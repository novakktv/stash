// Offline support for Stash. Caches the lock screen and the encrypted app; nothing readable.
const CACHE = 'stash-7e1111de76', LOGOS = 'stash-logos2';
const SHELL = ['./', 'index.html', 'app.enc', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  // only Stash's own old caches: other apps may share this origin
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('stash-') && k !== CACHE && k !== LOGOS).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Notifications sent by the GitHub prize check (end-to-end encrypted Web Push): a win opens Bonds, the monthly
// "review is ready" one (go: 'home') opens Portfolio
const goTo = e => '#' + ((e.notification.data && e.notification.data.go) === 'home' ? 'home' : 'bonds');
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Stash', { body: d.body || 'Premium Bonds results are in.', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || 'stash', data: { go: d.go === 'home' ? 'home' : 'bonds' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    if (c) { c.navigate && c.navigate(c.url.split('#')[0] + goTo(e)).catch(() => {}); return c.focus(); }
    return self.clients.openWindow('./' + goTo(e));
  }));
});
self.addEventListener('fetch', e => {
  if (e.request.method === 'GET' && LOGO_URL.test(e.request.url)) return e.respondWith(logo(e, LOGOS));
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(race(e.request));
});
function race(req) {
  const cached = () => caches.match(req, { ignoreSearch: true, cacheName: CACHE }).then(r => r || caches.match('index.html', { cacheName: CACHE }));
  const net = fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)).catch(() => {}); } return r; });
  return new Promise(resolve => {
    let done = false;
    const give = r => { if (!done && r) { done = true; resolve(r); } };
    const t = setTimeout(() => cached().then(give), 3000);
    net.then(r => { if (r.ok) { clearTimeout(t); give(r); } else cached().then(c => { clearTimeout(t); give(c || r); }); })
      .catch(() => cached().then(c => { clearTimeout(t); give(c || Response.error()); }));
  });
}

const LOGO_URL = /^https:\/\/glasses-apps\.vercel\.app\/api\/stash\?action=logo&sym=[A-Z0-9.%-]{1,40}&v=2$/, LOGO_MAX = 300, LOGO_AGE = 7 * 864e5;
function logo(e, name) {
  const u = e.request.url;
  const get = c => fetch(u, { mode: 'cors', credentials: 'omit' }).then(r => {
    const type = r.headers.get('content-type') || '';
    if (r.status === 200 && /^image\/(png|jpeg|webp)$/.test(type)) {
      // kept with the time it was fetched (a CORS reply doesn't show its Date header)
      r.clone().blob().then(b => c.put(u, new Response(b, { headers: { 'content-type': type, 'x-stash-at': String(Date.now()) } })))
        .then(() => c.keys()).then(ks => Promise.all(ks.slice(0, Math.max(0, ks.length - LOGO_MAX)).map(k => c.delete(k)))).catch(() => {});
    }
    return r;
  });
  return caches.open(name).then(c => c.match(u).then(hit => {
    if (!hit) return get(c);
    if (!(Date.now() - (+hit.headers.get('x-stash-at') || 0) < LOGO_AGE)) { try { e.waitUntil(get(c).catch(() => {})); } catch {} }
    return hit;
  })).catch(() => fetch(e.request));
}
