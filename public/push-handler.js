self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = {}
  }

  const title = typeof payload.title === 'string' ? payload.title : 'Atualização no Rede'
  const body = typeof payload.body === 'string' ? payload.body : 'Abra o aplicativo para ver as novidades.'
  const commitmentId = typeof payload.commitmentId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.commitmentId)
    ? payload.commitmentId
    : null

  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: '/rede-icon-192.png',
    badge: '/rede-icon-192.png',
    tag: commitmentId ? `rede-${commitmentId}` : 'rede-update',
    renotify: true,
    data: { commitmentId },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil((async () => {
    const url = new URL('/', self.location.origin)
    const commitmentId = event.notification.data?.commitmentId
    if (typeof commitmentId === 'string') {
      url.searchParams.set('commitment', commitmentId)
    }

    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin)
    if (existing) {
      await existing.navigate(url.href)
      await existing.focus()
      return
    }
    await self.clients.openWindow(url.href)
  })())
})
