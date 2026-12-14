// __BUILD_ID__ wird beim Deploy durch den echten Commit-SHA ersetzt (siehe
// deploy-production.yml) - garantiert, dass service-worker.js bei JEDEM Deploy tatsächlich
// bytegenau anders ist, damit der Browser eine neue Version zuverlässig erkennt (sonst bleibt
// eine alte, installierte SW-Version u.U. unbegrenzt aktiv, weil "kein Unterschied" erkannt
// wird - genau das führte am 02.09.2026 dazu, dass Updates ohne manuelles Cache-Leeren nicht
// mehr ankamen).
const CACHE_NAME = 'zeiterfassung-__BUILD_ID__';
// Per Android-"Teilen" empfangene Belege (Web Share Target, siehe src/lib/geteilteBelege.ts).
// Eigener Cache, der beim Aufräumen alter App-Versionen NICHT gelöscht werden darf - sonst
// ginge ein geteiltes PDF, das noch auf die Zuordnung wartet, bei einem Update verloren.
const GETEILT_CACHE = 'geteilte-belege';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // { cache: 'reload' } zwingt jede Anfrage, den HTTP-Cache zu umgehen und wirklich frisch vom
      // Netz zu laden – sonst könnte GitHub Pages' ~10-min Cache-Control auch hier veraltete
      // Dateien in unseren eigenen Service-Worker-Cache einschleusen.
      Promise.all(APP_SHELL.map((url) =>
        fetch(url, { cache: 'reload' }).then((resp) => cache.put(url, resp))
      ))
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== GETEILT_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// GEÄNDERT (02.09.2026): Network-first statt Cache-first. Vorher: bereits gecachte Anfragen
// wurden SOFORT aus dem Cache beantwortet, das Netzwerk lief nur im Hintergrund für die
// NÄCHSTE Anfrage mit - dadurch waren Updates immer einen ganzen Ladevorgang "hinterher" und
// bei installierten PWAs (Homescreen-App) teils gar nicht mehr sichtbar, ohne den Cache manuell
// zu leeren. Jetzt: Netzwerk hat immer Vorrang, sobald online - der Cache dient nur noch als
// Fallback für echten Offline-Betrieb (siehe test/offline-test.js). { cache: 'reload' } umgeht
// zusätzlich GitHub Pages' eigenen kurzen HTTP-Cache-Header, damit "online" auch wirklich
// "frisch vom Server" bedeutet. Nur Anfragen an den eigenen Origin werden abgefangen - Anfragen
// an Appwrite (anderer Origin, z.B. Beleg-Downloads) laufen unverändert direkt durch, statt in
// diesem Cache zu landen.
// Web Share Target: Android schickt geteilte Dateien als POST (multipart/form-data) an
// ./share-target (manifest.json). GitHub Pages kann keinen POST beantworten - deshalb nimmt
// der Service Worker die Dateien hier selbst an, legt sie im Cache ab und leitet in die App
// weiter, die dann Tag + Kostenfeld abfragt.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.origin !== self.location.origin || !url.pathname.endsWith('/share-target')) return;
  event.respondWith((async () => {
    const ziel = new URL('./index.html?geteilt=1', self.registration.scope).href;
    try {
      const form = await event.request.formData();
      const dateien = form.getAll('belege').filter((f) => f && typeof f !== 'string' && f.size > 0);
      const cache = await caches.open(GETEILT_CACHE);
      const stempel = Date.now();
      await Promise.all(dateien.map((datei, i) => cache.put(
        new Request(new URL(`./__geteilt/${stempel}-${String(i).padStart(3, '0')}`, self.registration.scope).href),
        new Response(datei, { headers: {
          'Content-Type': datei.type || 'application/octet-stream',
          'X-Dateiname': encodeURIComponent(datei.name || 'Beleg'),
        } }),
      )));
    } catch (e) {
      // Nicht lautlos verlieren: App öffnet trotzdem, findet dann nur nichts zum Zuordnen.
      console.error('Geteilter Beleg konnte nicht angenommen werden', e);
    }
    return Response.redirect(ziel, 303);
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request, { cache: 'reload' })
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
