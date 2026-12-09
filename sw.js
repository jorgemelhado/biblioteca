// Service worker: deixa o app abrir rápido e funcionar sem internet para consulta
const VERSAO = 'v4';
const APP = `app-${VERSAO}`;
const CAPAS = 'capas-v1';
const ARQUIVOS = [
  './', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/db.js', 'js/config.js', 'js/isbn.js', 'js/lookup.js', 'js/scanner.js', 'js/photo.js',
  'vendor/supabase.js', 'vendor/barcode-detector.js', 'vendor/zxing_reader.wasm',
  'icons/icone-192.png', 'icons/icone-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== APP && k !== CAPAS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // fotos de capa guardadas no Supabase: cache primeiro
  if (url.pathname.includes('/storage/v1/object/public/capas/')) {
    e.respondWith(
      caches.open(CAPAS).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const r = await fetch(req);
        if (r.ok) c.put(req, r.clone());
        return r;
      })
    );
    return;
  }

  if (url.origin !== location.origin) return;

  // arquivos do app: busca a versão mais nova na internet; sem internet, usa a cópia guardada
  e.respondWith(
    caches.open(APP).then(async (c) => {
      try {
        const r = await fetch(req, { cache: 'no-cache' });
        if (r.ok) c.put(req, r.clone());
        return r;
      } catch {
        return (await c.match(req, { ignoreSearch: true })) || Response.error();
      }
    })
  );
});
