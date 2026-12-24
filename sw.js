// Service Worker – macht die App vollständig offline nutzbar.
// Bei jeder Änderung an den App-Dateien VERSION erhöhen, damit das iPhone die neue Fassung lädt.
const VERSION = 'v1.8.0';
const CACHE = `notvorrat-${VERSION}`;
const EXPORT_CACHE = 'notvorrat-export'; // vorbereitete Kalenderdateien (siehe js/calendar-delivery.js)

const ASSETS = [
  './',
  './index.html',
  './kalender.html',
  './anleitung.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/theme.js',
  './js/db.js',
  './js/dates.js',
  './js/ics.js',
  './js/share.js',
  './js/bbk.js',
  './js/calendar-delivery.js',
  './js/kalender.js',
  // optionaler Barcode-Scanner
  './css/scanner.css',
  './js/scanner.js',
  './js/product-lookup.js',
  './js/vendor/zxing-reader.js',
  './js/vendor/zxing_reader.wasm',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' umgeht den HTTP-Cache, damit wirklich die neue Version gespeichert wird
    await cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('notvorrat-') && k !== CACHE && k !== EXPORT_CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function serveCalendarFile(request) {
  const cache = await caches.open(EXPORT_CACHE);
  const hit = await cache.match(request.url);
  if (hit) {
    const body = await hit.text();
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="notvorrat-erinnerungen.ics"',
        'Cache-Control': 'no-store',
      },
    });
  }
  return new Response(
    '<!DOCTYPE html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Notvorrat</title><body style="font:20px -apple-system,sans-serif;padding:24px">' +
    '<h1>Diese Kalenderdatei ist nicht mehr da.</h1><p>Bitte in der App Notvorrat noch einmal auf ' +
    '„Neue Erinnerungen zum Kalender hinzufügen“ tippen.</p><p><a href="./">Zur App</a></p></body></html>',
    { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith('/kalender.ics')) {
    event.respondWith(serveCalendarFile(req));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Seitenaufrufe (auch mit ?… oder #…): passende HTML-Datei aus dem Cache
    if (req.mode === 'navigate') {
      const page = await cache.match(req, { ignoreSearch: true });
      if (page) return page;
      try {
        return await fetch(req);
      } catch {
        // Unbekannte Adresse ohne Internet: zur App wechseln, damit Design und Code gefunden werden
        const home = new URL('./', self.registration.scope);
        if (url.pathname !== home.pathname) return Response.redirect(home.href, 302);
        return (await cache.match('./index.html')) || Response.error();
      }
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());
      return res;
    } catch {
      return Response.error();
    }
  })());
});
