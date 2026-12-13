import { Hono } from 'hono'

const app = new Hono()

app.get('/api/core', async (c) => {
  try {
    const status = await Bun.$`hc server status --json`.quiet().json()
    return c.json({ name: status.core.name, version: status.version })
  } catch {
    return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
  }
})

app.get('/static/index.js', () => new Response(Bun.file('static/index.js')))
app.get('/', (c) => c.html(
  <html lang="ja">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>orc</title>
      <script type="module" src="/static/index.js"></script>
    </head>
    <body><main id="root" /></body>
  </html>
))

export default { hostname: '127.0.0.1', port: 3000, fetch: app.fetch }
