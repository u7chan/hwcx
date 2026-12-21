self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.mode !== 'navigate' || request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || url.pathname !== '/') return
  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(
          `<!doctype html><html lang="ja"><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>HWCX</title>
          <style>
            :root { color-scheme: light dark; font: 16px system-ui }
            body { margin: 0; display: grid; place-content: center; min-height: 100dvh; text-align: center }
            a { display: inline-block; padding: 14px 24px }
          </style>
          <h1>HWCX</h1><p>サーバーに接続できません</p><a href="/">再試行</a></html>`,
          { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
        ),
    ),
  )
})

self.addEventListener('push', (event) => {
  const { title, body, agentId, hash } = event.data.json()
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag: agentId,
      renotify: true,
      icon: '/static/icon-192.png',
      data: { hash },
    }),
  )
})

async function openConversation(hash) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const app = windows.find(({ url }) => new URL(url).pathname === '/')
  if (!app) return self.clients.openWindow('/' + hash)
  app.postMessage({ hash })
  return app.focus()
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openConversation(event.notification.data.hash))
})
