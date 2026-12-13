import { TerminalSession, websocket } from './terminal'
import { Hono } from 'hono'
import { createApi } from './api'
import { authDir } from './credentials'

const app = new Hono()

app.get('/health', (c) => c.json({ status: 'ok' }))
app.route('/api', createApi(authDir))
app.get('/static/index.js', () => new Response(Bun.file('static/index.js')))
app.get('/static/index.css', () => new Response(Bun.file('static/index.css')))
app.get('/', (c) =>
  c.html(
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>orc</title>
        <link rel="stylesheet" href="/static/index.css" />
        <script type="module" src="/static/index.js"></script>
      </head>
      <body>
        <main id="root" />
      </body>
    </html>,
  ),
)

export default {
  hostname: '0.0.0.0',
  port: 3000,
  websocket,
  async fetch(req: Request, server: Bun.Server<TerminalSession>) {
    const response = await app.fetch(req)
    if (response.status === 204 && new URL(req.url).pathname === '/api/terminal') {
      if (server.upgrade(req, { data: new TerminalSession() })) return
      return new Response('WebSocket required', { status: 426 })
    }
    return response
  },
}
