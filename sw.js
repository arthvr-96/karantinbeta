// Офлайн-режим. После изменения файлов увеличьте номер версии.
const CACHE = 'beta-karantin-v4';
const FILES = ['./', 'index.html', 'style.css?v=beta4', 'schedule.js?v=beta4', 'app.js?v=beta4', 'config.js?v=beta1', 'exceljs.min.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('beta-karantin-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // сначала сеть (чтобы обновления приходили сразу), без связи — из кэша
  // no-cache: сверяемся с сервером, чтобы старые и новые файлы не смешивались
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
