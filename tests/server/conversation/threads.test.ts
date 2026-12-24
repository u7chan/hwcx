import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { replyExcerpt, threadTitle } from '../../../src/server/conversation/threads'
import { authorized, createSandbox, messageForm, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('only listed conversation threads can be resumed by authenticated clients', async () => {
  const id = crypto.randomUUID()
  const threads = [
    {
      id,
      title: 'first',
      updatedAt: 1700000000,
      turns: 3,
      contextTokens: 84000,
      lastReply: 'done',
    },
  ]
  const sent: string[] = []
  const app = createApi(dir, {
    send: async (text) => {
      sent.push(text)
      return 'sent' as const
    },
    getThreads: async () => threads,
  })
  const path = '/conversation/threads?agentId=codex'
  expect((await app.request(path)).status).toBe(401)
  const auth = await submit(app, 'register')
  const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
  expect(await (await app.request(path, { headers: { cookie } })).json()).toEqual({ threads })
  const resume = (target: string) =>
    app.request('/conversation/send?agentId=codex', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text: '/resume ' + target }),
    })
  expect((await resume('bad')).status).toBe(400)
  expect((await resume(crypto.randomUUID())).status).toBe(404)
  expect((await resume(id)).status).toBe(200)
  const agy = (text: string) =>
    app.request('/conversation/send?agentId=agy', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text }),
    })
  expect((await agy('/new')).status).toBe(200)
  expect((await agy('/resume ' + id)).status).toBe(200)
  expect((await agy('/resume ' + crypto.randomUUID())).status).toBe(404)
  expect((await agy('/clear')).status).toBe(400)
  expect(sent).toEqual(['/resume ' + id, '/new', '/resume ' + id])
})

test('project threads are refused for unknown conversations and other CLIs', async () => {
  const app = createApi(dir)
  const auth = await submit(app, 'register')
  const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
  const copy = (agentId: string) =>
    app.request(`/conversation/threads/${crypto.randomUUID()}/copy?agentId=${agentId}`, {
      method: 'POST',
      headers: { cookie },
    })
  expect((await copy('claude')).status).toBe(404)
  expect((await copy('codex')).status).toBe(400)
  const list = await app.request('/conversation/threads?agentId=codex&scope=project', {
    headers: { cookie },
  })
  expect(list.status).toBe(400)
})

test('thread list hides Codex errors', async () => {
  const app = createApi(dir, {
    getThreads: async () => {
      throw new Error('internal')
    },
  })
  const result = await authorized(app, '/conversation/threads?agentId=codex')
  expect(result.status).toBe(503)
  expect(await result.text()).not.toContain('internal')
})

test('thread titles drop pasted content tags and attached files', () => {
  const files = '<attached_files>\n- /tmp/attachments/a/1-image.png\n</attached_files>'
  expect(
    threadTitle(
      '\n\n<pasted_content id="4c43">\nボタン\n\n' + files + '\n</pasted_content id="4c43">\n',
    ),
  ).toBe('ボタン')
  expect(threadTitle(files)).toBe('添付ファイル')
  const references = '<referenced_files>\n- src/a.ts\n</referenced_files>'
  expect(threadTitle('直して\n\n' + references + '\n\n' + files)).toBe('直して')
  expect(threadTitle('<attached_files> の書き方')).toBe('<attached_files> の書き方')
})

test('reply excerpts drop Markdown syntax and line breaks', () => {
  const reply =
    '## 結果\n\n**直しました**（`a.ts`）。[PR](https://example.com/1) を確認\n\n- 1つ目\n1. 2つ目\n\n```ts\nconst a = 1\n```'
  expect(replyExcerpt(reply)).toBe('結果 直しました（a.ts）。PR を確認 1つ目 2つ目 const a = 1')
  expect(replyExcerpt('あ'.repeat(500))).toHaveLength(240)
  expect(replyExcerpt('```\n```')).toBeNull()
  expect(replyExcerpt()).toBeNull()
})
