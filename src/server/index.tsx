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
        .agents { list-style: none; padding: 0; }
        .agent {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          width: 100%;
          min-height: 44px;
          margin-block: 6px;
          padding: 10px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          background: white;
          color: #1e293b;
          font: inherit;
          text-align: left;
          overflow-wrap: anywhere;
          cursor: pointer;
        }
        .agent [aria-hidden] { font-size: 1.5em; }
        @media (hover: hover) {
          .agent:hover, .add-agent:hover { background-color: #eaf2ff; }
          .add-agent:hover { cursor: pointer; }
        }
        .agent:active { background-color: #dbeafe; }
      `}</style>
      <script type="module" src="/static/index.js"></script>
    </head>
    <body><main id="root" /></body>
  </html>
))

export default { hostname: '0.0.0.0', port: 3000, fetch: app.fetch }
