self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  let message = { title: 'Тандем', body: 'Тестовое уведомление', tag: 'tandem-preflight' };
  try { if (event.data) message = { ...message, ...event.data.json() }; } catch {}
  event.waitUntil(self.registration.showNotification(message.title, { body: message.body, tag: message.tag, icon: new URL('apple-icon.png', self.registration.scope).href, badge: new URL('apple-icon.png', self.registration.scope).href }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = windows.find(window => window.url.startsWith(self.registration.scope));
    if (client) await client.focus(); else await self.clients.openWindow(self.registration.scope);
  })());
});
