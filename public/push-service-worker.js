self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || '' };
  }

  const title = typeof payload.title === 'string' ? payload.title : 'GetBuy';
  const options = {
    body: typeof payload.body === 'string' ? payload.body : 'You have a new GetBuy alert.',
    icon: '/favicon.ico',
    badge: '/favicon.ico',
    tag: typeof payload.order_id === 'string' && payload.event_type === 'order_progress'
      ? `getbuy-order-${payload.order_id}`
      : undefined,
    requireInteraction: payload.event_type === 'order_progress'
      && !['completed', 'cancelled'].includes(payload.status),
    data: {
      url: typeof payload.order_id === 'string' ? `/?openOrder=${encodeURIComponent(payload.order_id)}` : '/',
      order_id: typeof payload.order_id === 'string' ? payload.order_id : null,
    },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if (typeof event.notification.data?.order_id === 'string') {
          client.postMessage({ type: 'open-order', orderId: event.notification.data.order_id });
        } else {
          client.postMessage({ type: 'open-notifications' });
        }
        return;
      }
    }
    const targetUrl = event.notification.data?.url || '/?openNotifications=1';
    await self.clients.openWindow(targetUrl);
  })());
});
