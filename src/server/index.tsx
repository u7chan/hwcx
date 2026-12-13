import { Hono } from 'hono'
import { api } from './api'

const app = new Hono()

app.get('/health', (c) => c.json({ status: 'ok' }))
app.route('/api', api)
app.get('/static/index.js', () => new Response(Bun.file('static/index.js')))
app.get('/', (c) => c.html(
  <html lang="ja">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>orc</title>
      <style>{`
        @media (hover: hover) {
          .agent:hover, .add-agent:hover { background-color: #eaf2ff; }
          .add-agent:hover { cursor: pointer; }
        }
      `}</style>
      <script type="module" src="/static/index.js"></script>
    </head>
    <body><main id="root" /></body>
  </html>
))

export default { hostname: '0.0.0.0', port: 3000, fetch: app.fetch }
