import { Hono } from 'hono'
import { api } from './api'

const app = new Hono()

app.get('/health', (c) => c.json({ status: 'ok' }))
app.route('/api', api)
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

export default { hostname: '0.0.0.0', port: 3000, fetch: app.fetch }
