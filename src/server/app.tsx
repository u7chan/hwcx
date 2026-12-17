import { logo } from './logo'
import { version as notoVersion } from '@fontsource-variable/noto-sans-jp/package.json'
import { streamSSE } from 'hono/streaming'
import { TerminalSession, websocket } from './terminal/websocket'
import { Hono } from 'hono'
import { createApi } from './api'
import { PagePreviews, previewRoutes } from './conversation/page-previews'
import { maxAttachmentBytes, maxAttachments } from '../shared/attachments'
import type { AuthBindings } from './auth/auth'

export function createServer(dir: string) {
  const app = new Hono<{ Bindings: AuthBindings }>()

  const dev = process.env.HWCX_DEV === '1'
  const started = Date.now()
  function version() {
    return [
      started,
      Bun.file('static/index.js').lastModified,
      Bun.file('static/index.css').lastModified,
    ].join('-')
  }
  if (dev)
    app.get('/dev/reload', (c) =>
      streamSSE(c, async (stream) => {
        while (!stream.aborted) {
          await stream.writeSSE({ data: version(), retry: 500 })
          await stream.sleep(500)
        }
      }),
    )

  app.get('/health', (c) => c.json({ status: 'ok' }))
  const previews = new PagePreviews()
  app.route('/api', createApi(dir, { previews }))
  app.route('/preview', previewRoutes(previews))
  app.get(
    '/manifest.webmanifest',
    () =>
      new Response(
        Bun.file('src/client/pwa/manifest.webmanifest', { type: 'application/manifest+json' }),
      ),
  )
  app.get('/sw.js', () => new Response(Bun.file('src/client/pwa/sw.js')))
  for (const name of ['icon-192', 'icon-512', 'maskable-512', 'apple-touch-icon']) {
    app.get(
      '/static/' + name + '.png',
      () => new Response(Bun.file('src/client/pwa/' + name + '.png')),
    )
  }
  app.get('/static/logo.svg', (c) =>
    c.body(logo(c.req.query('status')), 200, { 'Content-Type': 'image/svg+xml' }),
  )
  app.get('/static/index.js', () => new Response(Bun.file('static/index.js')))
  app.get('/static/index.css', () => new Response(Bun.file('static/index.css')))
  const noto = '/static/noto-' + notoVersion
  const notoDir = 'node_modules/@fontsource-variable/noto-sans-jp'
  const fontHeaders = { 'Cache-Control': 'public, max-age=31536000, immutable' }
  app.get(
    noto + '/index.css',
    () => new Response(Bun.file(notoDir + '/index.css'), { headers: fontHeaders }),
  )
  for (const [path, dir] of [
    ['/static', 'static'],
    [noto + '/files', notoDir + '/files'],
  ]) {
    app.get(path + '/:font', async (c) => {
      const name = c.req.param('font')
      if (!name || !/^[a-zA-Z0-9_-]+\.woff2$/.test(name)) return c.notFound()
      const file = Bun.file(dir + '/' + name)
      if (!(await file.exists())) return c.notFound()
      return new Response(file, { headers: fontHeaders })
    })
  }
  app.get('/', (c) =>
    c.html(
      <html lang="ja">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="theme-color" content="#ffffff" />
          <meta name="apple-mobile-web-app-status-bar-style" content="default" />
          <meta name="apple-mobile-web-app-capable" content="yes" />
          <link rel="manifest" href="/manifest.webmanifest" />
          <link rel="apple-touch-icon" href="/static/apple-touch-icon.png" />
          <title>HWCX</title>
          <link rel="icon" type="image/svg+xml" href="/static/logo.svg" />
          <link rel="stylesheet" href={noto + '/index.css'} />
          <link rel="stylesheet" href="/static/index.css" />
          <script type="module" src="/static/index.js"></script>
        </head>
        <body>
          <main id="root" />
          {dev && (
            <script
              dangerouslySetInnerHTML={{
                __html: `
              const reload = new EventSource('/dev/reload')
              reload.onmessage = ({data}) => {
                if (data !== '${version()}') {
                  reload.close()
                  location.reload()
                }
              }
            `,
              }}
            />
          )}
        </body>
      </html>,
    ),
  )

  const sockets = new Set<Bun.ServerWebSocket<TerminalSession>>()
  function disconnect(id: string) {
    for (const ws of sockets) {
      if (ws.data.session.id === id) ws.close(1008, 'Logged out')
    }
  }

  return {
    hostname: '0.0.0.0',
    port: 3000,
    maxRequestBodySize: maxAttachments * maxAttachmentBytes + 1024 * 1024,
    websocket: websocket(sockets),
    async fetch(req: Request, server: Bun.Server<TerminalSession>) {
      const path = new URL(req.url).pathname
      if (path === '/api/projects/clone') server.timeout(req, 150)
      if (path === '/api/conversation/events' || path === '/api/agents/statuses')
        server.timeout(req, 30)
      if (path === '/api/conversation/send') server.timeout(req, 75)
      const env: AuthBindings = { disconnect }
      const response = await app.fetch(req, env)
      if (env.session && response.status === 204 && path === '/api/terminal') {
        if (
          server.upgrade(req, {
            data: new TerminalSession(env.session, env.target!),
          })
        )
          return
        return new Response('WebSocket required', { status: 426 })
      }
      return response
    },
  }
}
