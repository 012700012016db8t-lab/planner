/* Planner — PWA cache and Firebase Cloud Messaging Service Worker. */
importScripts(
  'https://www.gstatic.com/firebasejs/13.3.0/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/13.3.0/firebase-messaging-compat.js',
);

const APP_BASE = new URL('./', self.location.href).pathname.replace(/\/$/, '');
const CACHE = 'planner-v2';
const PRECACHE = [
  `${APP_BASE || ''}/`,
  `${APP_BASE || ''}/index.html`,
  `${APP_BASE || ''}/manifest.webmanifest`,
  `${APP_BASE || ''}/image/logo.png`,
];

try {
  firebase.initializeApp({
    apiKey: 'AIzaSyCRFXXPRrulSDQ4FzkOsicNfHTc5BKXUtQ',
    authDomain: 'planner-267b2.firebaseapp.com',
    projectId: 'planner-267b2',
    storageBucket: 'planner-267b2.firebasestorage.app',
    messagingSenderId: '998139685902',
    appId: '1:998139685902:web:0cca9a42568d925cb7605f',
  });
} catch (error) {
  console.warn('[planner] Firebase Service Worker initialization failed', error);
}

const messaging = typeof firebase !== 'undefined' && firebase.messaging ? firebase.messaging() : null;

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destination = event.notification.data?.url || new URL(`${APP_BASE || ''}/`, self.location.origin).toString();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const existing = clients.find((client) => client.url.startsWith(new URL(`${APP_BASE || ''}/`, self.location.origin).toString()));
      if (existing && 'focus' in existing) {
        await existing.focus();
        if ('navigate' in existing && existing.url !== destination) await existing.navigate(destination);
        return;
      }
      if (self.clients.openWindow) await self.clients.openWindow(destination);
    }),
  );
});

if (messaging) {
  messaging.onBackgroundMessage((payload) => {
    const data = payload.data || {};
    const title = data.title || payload.notification?.title || 'Planner';
    const body = data.body || payload.notification?.body || '新しい予定があります。';
    return self.registration.showNotification(title, {
      body,
      icon: `${APP_BASE || ''}/image/logo.png`,
      badge: `${APP_BASE || ''}/image/logo.png`,
      tag: data.planId ? `planner-plan-${data.planId}` : 'planner-plan',
      data: {
        url: data.url || new URL(`${APP_BASE || ''}/`, self.location.origin).toString(),
      },
    });
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PRECACHE.map(async (url) => {
          try {
            const response = await fetch(url, { cache: 'reload' });
            if (response.ok) await cache.put(url, response);
          } catch {
            /* オフライン時に取得できなくてもインストールは続行します。 */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 画面遷移はネットワーク優先（更新をすぐ反映）。失敗時はキャッシュした index.html。
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          const cache = await caches.open(CACHE);
          await cache.put(`${APP_BASE || ''}/index.html`, response.clone());
          return response;
        } catch {
          const cached = await caches.match(`${APP_BASE || ''}/index.html`);
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // 家族の CSV は更新される可能性があるのでネットワーク優先。
  if (url.pathname.endsWith('/user/users.csv')) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cached = await caches.match(request);
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // ハッシュ付きの静的アセットはキャッシュ優先。
  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    })(),
  );
});
