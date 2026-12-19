self.addEventListener('push', (event) => {
  const message = {
    title: 'SchoolLane',
    body: 'You have a transport update.',
    path: '/?view=notifications',
  };
  try {
    Object.assign(message, event.data?.json() ?? {});
  } catch {
    /* Keep generic text. */
  }
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: message.id,
      data: { path: message.path },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.path || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.length) {
        await windows[0].navigate(url.href);
        await windows[0].focus();
      } else await self.clients.openWindow(url.href);
    })(),
  );
});
