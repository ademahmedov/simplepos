/* Xidmət işçisi: fayllar həmişə saytdan götürülür (yeni versiya dərhal gəlir), son nüsxə cihazda saxlanılır —
   internet olmayanda proqram həmin nüsxədən açılır ki, satış dayanmasın. Supabase sorğularına toxunulmur. */
const KES = 'facts-v1';
const CDN = /^https:\/\/(cdn\.jsdelivr\.net\/npm\/@supabase\/|fonts\.googleapis\.com\/|fonts\.gstatic\.com\/)/;
const acar = req => { const u = new URL(req.url); return u.origin === self.location.origin ? u.origin + u.pathname : req.url; };
const SUPA = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
// ilk quraşdırmada proqramın əsas faylları dərhal saxlanır
self.addEventListener('install', e => { self.skipWaiting();
  e.waitUntil(caches.open(KES).then(c => Promise.all([
    ...['./', 'style.css', 'config.js', 'app.js', 'ver.txt', 'manifest.webmanifest'].map(u => { const r = new Request(new URL(u, self.location).href);
      return fetch(r, { cache: 'no-store' }).then(x => x.ok ? c.put(acar(r).replace(/index\.html$/, ''), x) : 0).catch(() => {}); }),
    fetch(SUPA, { mode: 'no-cors' }).then(x => c.put(SUPA, x)).catch(() => {})]))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const BOS = () => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px system-ui;padding:40px;text-align:center;color:#334"><h2>İnternet yoxdur</h2><p>Bağlantı bərpa olunanda səhifəni yeniləyin.</p><button onclick="location.reload()" style="font:inherit;padding:10px 18px">Yenilə</button></body>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

async function getir(req, nav) {
  const c = await caches.open(KES), k = nav ? acar(req).replace(/index\.html$/, '') : acar(req);
  const kohne = await c.match(k);
  const sebeke = fetch(req).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(k, r.clone()).catch(() => {}); return r; });
  if (!kohne) return sebeke.catch(() => nav ? BOS() : Response.error());
  // zəif bağlantıda uzun gözləmə olmasın: 6 saniyəyə cavab gəlməsə, saxlanmış nüsxə verilir (şəbəkə cavabı sonra keşə yazılır)
  return new Promise(ok => {
    const t = setTimeout(() => ok(kohne), 6000);
    sebeke.then(r => { clearTimeout(t); ok(r.ok || r.type === 'opaque' ? r : kohne); }, () => { clearTimeout(t); ok(kohne); });
  });
}

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (r.mode === 'navigate') { if (u.origin === self.location.origin) e.respondWith(getir(r, true)); return; }
  if (u.origin === self.location.origin || CDN.test(r.url)) e.respondWith(getir(r, false));
});
