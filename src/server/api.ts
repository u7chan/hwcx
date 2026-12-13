import { validator } from 'hono/validator'
import { sendMessage } from './terminal'
import { createAuth } from './auth'
import { readHistory } from './history'
import { projects } from './sample-projects'

function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  return Bun.$`hc server status --json`.quiet().json()
}

export function createApi(
  dir: string,
  getStatus = readCoreStatus,
  getHistory = readHistory,
  send = sendMessage,
) {
  return createAuth(dir)
    .get('/terminal', (c) => {
      if (c.req.header('Origin') !== new URL(c.req.url).origin)
        return c.json({ error: 'forbidden' }, 403)
      return c.body(null, 204)
    })
    .get('/projects', (c) => c.json(projects))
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
          if (!(await send(c.req.valid('json').text)))
            return c.json({ error: '送信できません。TUIで状態を確認してください' }, 409)
          return c.json({ ok: true }, 200)
        } catch {
          return c.json({ error: '送信結果を確認できません。TUIを確認してください' }, 503)
        }
      },
    )
    .get('/sandbox/history', async (c) => {
      try {
        const messages = await getHistory()
        if (!messages)
          return c.json({ error: '会話を特定できません。TUIで確認してください。' }, 409)
        return c.json({ messages }, 200)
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
