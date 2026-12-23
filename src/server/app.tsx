import { AgentMessages } from './messaging/messages'
import { DelegationReservations } from './messaging/delegation-reservations'
import { PullRequests } from './conversation/pull-request'
import { createLauncher } from './projects/launch'
import { openTerminal } from './terminal/terminal'
import { handleMcp } from './messaging/mcp'
import { HistoryEvents } from './conversation/events'
import { localAddress, serverPort } from './local-address'
import { logo } from './logo'
import { version as notoVersion } from '@fontsource-variable/noto-sans-jp/package.json'
import { streamSSE } from 'hono/streaming'
import { TerminalSession, websocket, type SocketData } from './terminal/websocket'
import { UpdateStream } from './update-stream'
import { Hono } from 'hono'
import { createApi } from './api'
import { ScheduledMessages } from './conversation/scheduled'
import { Notifier } from './notifications/notifier'
import { PagePreviews, previewRoutes } from './conversation/page-previews'
import { maxAttachmentBytes, maxAttachments } from '../shared/attachments'
import type { AuthBindings } from './auth/auth'
import { startedRevision } from './self-restart/revision'

const updatePaths = [
  '/api/approval',
  '/api/conversation/events',
  '/api/agents/statuses',
  '/dev/reload',
]

export function createServer(dir: string, events = new HistoryEvents()) {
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
          await stream.writeSSE({ data: version() })
          await stream.sleep(500)
        }
      }),
    )

  app.get('/health', (c) => c.json({ status: 'ok' }))
  const previews = new PagePreviews()
  const messages = new AgentMessages(dir, events)
  const scheduled = new ScheduledMessages(dir, events, messages.queues)
  scheduled.start()
  const pullRequests = new PullRequests()
  const launch = createLauncher(dir, openTerminal, events)
  const reservations = new DelegationReservations(
    dir,
    events,
    launch,
    messages,
    pullRequests,
    scheduled,
  )
  reservations.watchWhilePending()
  const notifier = new Notifier(dir, events, messages.exchanges, pullRequests)
  notifier.watchWhileSubscribed()
  app.route(
    '/api',
    createApi(dir, {
      previews,
      events,
      messages,
      scheduled,
      notifier,
      pullRequests,
      reservations,
    }),
  )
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
      <html lang="ja" data-revision={startedRevision}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
          <meta name="theme-color" content="#ffffff" />
          <meta name="apple-mobile-web-app-status-bar-style" content="default" />
          <meta name="mobile-web-app-capable" content="yes" />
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
              function watchVersion() {
                const socket = new WebSocket(location.origin.replace('http', 'ws') + '/dev/reload')
                socket.onmessage = ({data}) => {
                  if (data !== '${version()}') {
                    socket.onclose = null
                    location.reload()
                  }
                }
                socket.onclose = () => setTimeout(watchVersion, 500)
              }
              watchVersion()
            `,
              }}
            />
          )}
        </body>
      </html>,
    ),
  )

  const sockets = new Set<Bun.ServerWebSocket<SocketData>>()
  function disconnect(id: string) {
    for (const ws of sockets) {
      if (ws.data instanceof TerminalSession && ws.data.session.id === id)
        ws.close(1008, 'Logged out')
    }
  }

  return {
    hostname: '0.0.0.0',
    port: serverPort,
    maxRequestBodySize: maxAttachments * maxAttachmentBytes + 1024 * 1024,
    websocket: websocket(sockets),
    async fetch(req: Request, server: Bun.Server<SocketData>) {
      const path = new URL(req.url).pathname
      if (path.startsWith('/mcp/')) {
        const ip = server.requestIP(req)?.address
        if (ip !== '127.0.0.1' || req.headers.get('host') !== localAddress)
          return new Response(null, { status: 403 })
        server.timeout(req, 130)
        return handleMcp(req, dir, messages)
      }
      if (path === '/api/projects/clone') server.timeout(req, 150)
      if (/^\/api\/projects\/[^/]+\/agents$/.test(path)) server.timeout(req, 120)
      if (path === '/api/conversation/send') server.timeout(req, 75)
      if (path === '/api/conversation/pull-request') server.timeout(req, 45)
      if (path === '/api/self-restart/failure') server.timeout(req, 0)
      if (path === '/api/docker-cache') server.timeout(req, 30)
      if (path === '/api/docker-cache/prune') server.timeout(req, 0)
      if (path.startsWith('/api/mcp/')) server.timeout(req, 30)
      const env: AuthBindings = { disconnect }
      const response = await app.fetch(req, env)
      if (
        updatePaths.includes(path) &&
        req.headers.get('upgrade') === 'websocket' &&
        server.upgrade(req, { data: new UpdateStream(response) })
      )
        return
      if (env.session && response.status === 204 && path === '/api/terminal') {
        if (
          server.upgrade(req, {
            data: new TerminalSession(env.session, env.target!, dir),
          })
        )
          return
        return new Response('WebSocket required', { status: 426 })
      }
      return response
    },
  }
}
