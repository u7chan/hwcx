import { TerminalSession, websocket } from './terminal/websocket'
import { Hono } from 'hono'
import { createApi } from './api'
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
  if (dev) app.get('/dev/version', (c) => c.text(version()))

  app.get('/health', (c) => c.json({ status: 'ok' }))
  app.route('/api', createApi(dir))
  app.get('/static/index.js', () => new Response(Bun.file('static/index.js')))
  app.get('/static/index.css', () => new Response(Bun.file('static/index.css')))
  app.get('/', (c) =>
    c.html(
      <html lang="ja">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>hwcx</title>
          <link rel="stylesheet" href="/static/index.css" />
          <script type="module" src="/static/index.js"></script>
        </head>
        <body>
          <main id="root" />
          {dev && (
            <script
              dangerouslySetInnerHTML={{
                __html: `
              setInterval(async () => {
                try {
                  const response = await fetch('/dev/version', { cache: 'no-store' })
                  if (response.ok && await response.text() !== '${version()}') location.reload()
                } catch {
                  // Retry while the server restarts.
                }
              }, 1000)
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
    websocket: websocket(sockets),
    async fetch(req: Request, server: Bun.Server<TerminalSession>) {
      const path = new URL(req.url).pathname
      if (path === '/api/sandbox/events') server.timeout(req, 30)
      if (path === '/api/sandbox/send') server.timeout(req, 75)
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
