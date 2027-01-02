importScripts('config.js?v=beta1');
// Офлайн-режим. После изменения файлов увеличьте номер версии.
const CACHE = 'beta-karantin-v10';
const FILES = ['./', 'index.html', 'loader.js?v=beta8', 'style.css?v=beta9', 'schedule.js?v=beta5', 'changelog.js?v=beta9', 'app.js?v=beta9', 'config.js?v=beta1', 'exceljs.min.js', 'manifest.webmanifest', 'rc4-180.png', 'rc4-512.png'];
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

// Уведомления: приходит пустой сигнал, текст берём из таблицы. iPhone требует показывать уведомление на каждый сигнал
self.addEventListener('push', e => e.waitUntil((async () => {
  let list = [];
  try {
    const sub = await self.registration.pushManager.getSubscription();
    const res = await fetch(SERVER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ op: 'pushLatest', endpoint: sub.endpoint }) });
    list = (await res.json()).messages || [];
  } catch (err) { console.warn(err); }
  if (!list.length) list = [{ id: 'changes', title: 'Карантин склада', body: 'Есть изменения в карантине' }];
  for (const m of list) await self.registration.showNotification(m.title, { body: m.body, tag: m.id, icon: 'rc4-180.png' });
  (await self.clients.matchAll({ type: 'window' })).forEach(c => c.postMessage('sync'));
})()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
