/* Shopify Catering Service — push notification worker.
 * Shows alerts as system notifications (outside the browser tab), even when the site is closed.
 * It does not cache pages or intercept requests. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
