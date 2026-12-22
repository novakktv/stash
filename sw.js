// Offline support for Stash. Caches the lock screen and the encrypted app; nothing readable.
const CACHE = 'stash-9b8b51caf1', LOGOS = 'stash-logos2';
const SHELL = ['./', 'index.html', 'app.enc', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png', ...["font-a420b521ec0debe5.enc","font-62ccfb5c8b128cf7.enc","font-a30974761aaf760e.enc","font-a8d156f3d3141500.enc","font-8035434fb18396f5.enc","font-cfcf953518fcca4c.enc","font-3b5468206ebd9f9d.enc","font-d2cca6a87fcbf8c4.enc","font-8bbe7f77eed24c87.enc","font-52eda92df3b19546.enc","font-c52bf708a08a11e0.enc","font-0f99d774c5f2bfba.enc","font-e80ccc2ecb5b4b59.enc","font-31079785adeef8a5.enc","font-b14c27f475c69ae6.enc","font-5da96f708cf3ef64.enc","font-b432043a35c1014f.enc","font-e4f0352c2ead59f4.enc","font-eaa4d9f4fc132c40.enc","font-147376ac9321a5e8.enc","font-b7570750927f7318.enc","font-eb3d51a1c8001c53.enc","font-aab35eae702922a6.enc","font-6441235cf7069e1e.enc","font-a7fbb021a363f990.enc"]];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => /^font-[0-9a-f]{16}\.enc$/.test(u) ? caches.match(u).then(r => r ? c.put(u, r) : c.add(u)) : c.add(u))))); self.skipWaiting(); }); // a font chunk already cached (same name = same bytes) is copied, not downloaded again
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
  e.respondWith(FONT.test(url.pathname) ? font(e.request) : race(e.request));
});
// a cached answer says so (x-stash-cache: 1): its Date header is from when it was cached, so the app never takes
// it for the server's clock (js/core.js serverClock)
function mark(r) {
  if (!r) return r;
  try { const h = new Headers(r.headers); h.set('x-stash-cache', '1'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); } catch (e) { return r; }
}
function race(req) {
  const cached = () => caches.match(req, { ignoreSearch: true, cacheName: CACHE }).then(r => r || caches.match('index.html', { cacheName: CACHE })).then(mark);
  const net = fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)).catch(() => {}); } return r; });
  return new Promise(resolve => {
    let done = false;
    const give = r => { if (!done && r) { done = true; resolve(r); } };
    const t = setTimeout(() => cached().then(give), 3000);
    net.then(r => { if (r.ok) { clearTimeout(t); give(r); } else cached().then(c => { clearTimeout(t); give(c || r); }); })
      .catch(() => cached().then(c => { clearTimeout(t); give(c || Response.error()); }));
  });
}
// a theme font's chunk (font-<hash>.enc) never changes under its name: the cache first, else the network
const FONT = /\/font-[0-9a-f]{16}\.enc$/;
function font(req) {
  return caches.match(req, { ignoreSearch: true, cacheName: CACHE }).then(hit => hit || fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(req, c)).catch(() => {}); } return r; }));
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
