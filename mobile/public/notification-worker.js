/* Generic notifications only. All protected content is opened inside the
 * authenticated campus application. */
self.addEventListener('push', event => {
  let notice;
  try { notice = event.data?.json(); } catch { return; }
  if (notice?.url !== '/more/notifications') return;
  event.waitUntil(self.registration.showNotification('ThatCampus', {
    body: 'You have a new campus update.',
    icon: '/apple-touch-icon.png',
    data: { path: '/more/notifications' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL('/more/notifications', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      await existing.navigate(target);
      await existing.focus();
    } else await self.clients.openWindow(target);
  })());
});
