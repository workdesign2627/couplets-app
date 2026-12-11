'use strict';

// Empty Web Push messages carry no player, room or game data.
self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('The Last Word', {
    body: 'You have a new Live Play invitation.',
    icon: new URL('assets/icon.png', self.registration.scope).href,
    tag: 'live-invite'
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find(client => client.url.startsWith(scope));
    if (!app) return self.clients.openWindow(scope);
    await app.focus();
    app.postMessage('check-live-invites');
  })());
});
