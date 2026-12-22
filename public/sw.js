/* Shopify Catering Service — app worker.
 * 1. Push: shows alerts as system notifications, even when the site is closed.
 * 2. Speed: keeps the build's static files (JS, CSS, fonts, icons) on the device, so repeat visits and the
 *    installed app open instantly. Pages, API calls and live data always come from the network (never stale).
 */

const STATIC_CACHE = 'sc-static-v1';
const KEEP = [STATIC_CACHE];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sc-') && !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
);

/** Content-hashed or long-lived files: safe to serve from cache first. */
function isStaticAsset(url) {
  if (url.origin === self.location.origin) {
    return (
      url.pathname.startsWith('/_next/static/') ||
      url.pathname.startsWith('/pwa-icon/') ||
      url.pathname === '/icon' ||
      url.pathname === '/apple-icon' ||
      url.pathname === '/icon.svg' ||
      url.pathname === '/favicon.ico'
    );
  }
  return url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }
  if (!isStaticAsset(url)) return; // network as usual

  event.respondWith(
    caches.open(STATIC_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && (res.ok || res.type === 'opaque')) {
        cache.put(req, res.clone()).catch(() => {});
        // Keep the cache from growing without limit (old builds' chunks)
        cache.keys().then((keys) => {
          if (keys.length > 400) keys.slice(0, keys.length - 400).forEach((k) => cache.delete(k));
        });
      }
      return res;
    })
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'Shopify Catering', body: event.data ? event.data.text() : '' };
  }

  const urgent = data.priority === 'urgent';
  const title = data.title || 'Shopify Catering';
  const options = {
    body: data.body || '',
    icon: '/apple-icon',
    badge: '/icon',
    image: data.image || undefined,
    tag: data.tag || 'sc-' + Date.now(),
    renotify: true, // sound / vibrate again even if a notification with this tag is already shown
    requireInteraction: true, // stays on screen until the person clicks or closes it
    silent: false,
    vibrate: urgent ? [500, 200, 500, 200, 500, 200, 800] : [300, 120, 300],
    timestamp: data.ts || Date.now(),
    data: { url: data.url || '/' },
    actions: [
      { action: 'open', title: urgent ? 'Open duty' : 'Open' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          return w.focus().then((c) => (c && 'navigate' in c ? c.navigate(target) : c));
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(target) : undefined;
    })
  );
});
