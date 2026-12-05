/* Proqram kimi quraşdırma üçün xidmət işçisi: heç nə keşləmir (yeni versiya həmişə saytdan gəlir), internet olmayanda sadə xəbərdarlıq göstərir */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px system-ui;padding:40px;text-align:center;color:#334"><h2>İnternet yoxdur</h2><p>Bağlantı bərpa olunanda səhifəni yeniləyin.</p><button onclick="location.reload()" style="font:inherit;padding:10px 18px">Yenilə</button></body>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
