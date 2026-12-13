import { HistoryEvents } from './events'
import { validator } from 'hono/validator'
import { findTerminal, sendMessage } from './terminal'
import { createAuth } from './auth'
import { readHistory } from './history'
import { projects } from './sample-projects'

function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  return Bun.$`hc server status --json`.quiet().json()
}

async function readConversation() {
  const terminal = await findTerminal()
  if (terminal && !terminal.threadPrefix) return null
  const messages = await readHistory(terminal?.threadPrefix)
  return messages && { messages, working: terminal?.status === 'working' }
}

export function createApi(
  dir: string,
  getStatus = readCoreStatus,
  getHistory = readConversation,
  send = sendMessage,
  events = new HistoryEvents(),
) {
  return createAuth(dir, (id) => events.disconnect(id))
    .get('/terminal', (c) => {
      if (c.req.header('Origin') !== new URL(c.req.url).origin)
        return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .get('/projects', (c) => c.json(projects))
    .get('/sandbox/events', (c) => events.subscribe(c.env.session!, c.req.raw.signal))
    .post(
      '/sandbox/send',
      validator('json', (body: { text: string }, c) => {
        if (
          typeof body?.text !== 'string' ||
          !body.text.trim() ||
          /[^\P{Cc}\t\n\r]/u.test(body.text)
        )
          return c.json({ error: 'メッセージを確認してください' }, 400)
        return body
      }),
      async (c) => {
        try {
          const text = c.req.valid('json').text
          // Codex /clear starts a fresh conversation in the current worktree.
          const result = await send(text.trim() === '/new' ? '/clear' : text, events)
          if (result === 'sent') {
            events.changed()
            return c.json({ ok: true }, 200)
          }
          const errors = {
            working: '処理中です。完了後にもう一度送信してください',
            blocked: '確認待ちです。TUIで内容を確認してください',
            unavailable: 'Codexが送信を受け付けられません。TUIで状態を確認してください',
            changed: '送信前に状態が変わりました。もう一度送信してください',
          }
          return c.json({ error: errors[result] }, 409)
        } catch {
          return c.json({ error: '送信結果を確認できません。TUIを確認してください' }, 503)
        }
      },
    )
    .get('/sandbox/history', async (c) => {
      try {
        const history = await getHistory()
        if (!history) return c.json({ error: '会話を特定できません。TUIで確認してください。' }, 409)
        return c.json(history, 200)
      } catch {
        return c.json({ error: '会話履歴を取得できません' }, 503)
      }
    })
    .get('/core', async (c) => {
      try {
        const status = await getStatus()
        return c.json({ name: status.core.name, version: status.version }, 200)
      } catch {
        return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
      }
    })
}

export type Api = ReturnType<typeof createApi>
