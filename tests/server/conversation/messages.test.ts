import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { SlashItems } from '../../../src/server/conversation/slash-items'
import { createSandbox, messageForm, submit, withoutIds } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('conversation send accepts only authenticated same-origin valid messages', async () => {
  const received: string[] = []
  const app = createApi(dir, {
    send: async (text) => {
      received.push(text)
      return 'sent' as const
    },
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (text: unknown, session = cookie, origin = 'http://localhost') =>
    app.request('/conversation/send?agentId=codex', {
      method: 'POST',
      headers: { cookie: session, origin },
      body: messageForm({ text }),
    })
  expect((await post('test', '')).status).toBe(401)
  expect((await post('test', cookie, 'https://example.com')).status).toBe(403)
  for (const text of [null, '  ', '\x1b[A']) expect((await post(text)).status).toBe(400)
  const message = '--test\n改行'
  expect(await (await post(message)).json()).toEqual({ ok: true })
  expect((await post('/new')).status).toBe(200)
  expect((await post('/resume')).status).toBe(400)
  expect(received).toEqual([message, '/clear'])
})

test('text that only starts with a slash is delivered as a message, not a command', async () => {
  const received: string[] = []
  const app = createApi(dir, {
    slashItems: new SlashItems(dir, () => async () => []),
    send: async (text) => {
      received.push(text)
      return 'sent' as const
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = async (text: string, files: File[] = []) =>
    (
      await app.request('/conversation/send?agentId=agy', {
        method: 'POST',
        headers: { cookie },
        body: messageForm({ text, threadPrefix: 'active', files }),
      })
    ).status
  const messages = ['/tmp/a.png を見て', '/設定画面を直して', '/notes.txt', '/', '/ から始める']
  for (const text of messages) expect(await post(text)).toBe(200)
  expect(received).toEqual(messages.map((text) => ' ' + text))
  expect(await post('/tmp/a.png と比べて', [new File(['note'], 'b.txt')])).toBe(200)
  for (const text of ['/compact extra', '/model', ' /model', '/plugin:run now', '/model\nopus'])
    expect(await post(text)).toBe(400)
  expect(received).toHaveLength(messages.length + 1)
})

test('compact targets the current thread for all providers', async () => {
  const sent: string[][] = []
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [],
      modelInfo: null,
      threadPrefix: 'active',
      working: false,
      blocked: false,
    }),
    send: async (text, events, thread, agent) => {
      sent.push([agent.cli, thread!, text])
      return 'sent' as const
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  for (const agent of ['codex', 'claude', 'agy']) {
    const response = await app.request('/conversation/send?agentId=' + agent, {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text: '/compact', threadPrefix: 'active' }),
    })
    expect(response.status).toBe(200)
  }
  expect(sent).toEqual([
    ['codex', 'active', '/compact'],
    ['claude', 'active', '/compact'],
    ['agy', 'active', '/compact'],
  ])
})

test('conversation send distinguishes busy terminals from delivery errors', async () => {
  const app = createApi(dir, {
    send: async (text) => {
      if (text === 'working' || text === 'blocked') return text
      throw new Error('internal')
    },
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (text: string) =>
    app.request('/conversation/send?agentId=codex', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text }),
    })
  const busy = await post('working')
  expect(busy.status).toBe(409)
  expect(await busy.text()).toContain('処理中')
  const blocked = await post('blocked')
  expect(blocked.status).toBe(409)
  expect(await blocked.text()).toContain('入力待ち')
  const response = await post('error')
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain('internal')
})

test('conversation send accepts any file within limits and keeps only delivered files', async () => {
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  const image = new File([gif], 'image.gif', { type: 'image/gif' })
  const report = new File(['%PDF-1.7'], 'report.pdf', { type: 'application/pdf' })
  const escaping = new File(['note'], '../evil name.txt', { type: 'text/plain' })
  const received: string[] = []
  const app = createApi(dir, {
    send: async (text) => {
      received.push(text)
      return text.startsWith('busy') ? ('working' as const) : ('sent' as const)
    },
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (files: File[], text = '') =>
    app.request('/conversation/send?agentId=codex', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text, files }),
    })
  expect((await post([report], '/new')).status).toBe(400)
  expect((await post([report], '!ls')).status).toBe(400)
  expect((await post(Array(9).fill(report))).status).toBe(400)
  expect((await post([new File([], 'empty.txt')])).status).toBe(400)
  expect((await post([new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'big.bin')])).status).toBe(
    400,
  )
  expect(received).toHaveLength(0)
  const files = [image, report, escaping, ...Array(5).fill(report)]
  expect((await post(files)).status).toBe(200)
  const lines = received[0]!.split('\n')
  expect(lines.shift()).toBe('<attached_files>')
  expect(lines.pop()).toBe('</attached_files>')
  const names = lines.map((line) => line.split('/').at(-1))
  expect(names.slice(0, 4)).toEqual([
    '1-image.gif',
    '2-report.pdf',
    '3-_evil_name.txt',
    '4-report.pdf',
  ])
  for (const [index, line] of lines.entries()) {
    expect(await Bun.file(line.slice(2)).bytes()).toEqual(await files[index]!.bytes())
  }
  expect((await post([report], 'busy')).status).toBe(409)
  expect(received[1]).toStartWith('busy\n\n<attached_files>\n- ')
  expect(await Bun.file(received[1]!.split('\n')[3]!.slice(2)).exists()).toBe(false)
})

test('referenced paths travel after the text and come back as references', async () => {
  const received: string[] = []
  const app = createApi(dir, {
    send: async (text) => {
      received.push(text)
      return 'sent'
    },
    getHistory: async () => ({
      messages: received.map((text) => ({ role: 'user' as const, text, timestampMs: null })),
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = async (text: string, references: string[], files: File[] = []) => {
    const body = messageForm({ text, files })
    for (const path of references) body.append('references', path)
    const request = { method: 'POST', headers: { cookie }, body }
    return (await app.request('/conversation/send?agentId=codex', request)).status
  }
  const report = new File(['note'], 'note.txt', { type: 'text/plain' })
  expect(await post('そろえて', ['docs/計画 1.md', 'src/'])).toBe(200)
  expect(await post('', ['src/'], [report])).toBe(200)
  expect(await post('/new', ['src/'])).toBe(400)
  expect(await post('!ls', ['src/'])).toBe(400)
  expect(await post('a', ['b\nc'])).toBe(400)
  expect(await post('a', Array(21).fill('src/'))).toBe(400)
  expect(received[0]).toBe(
    'そろえて\n\n<referenced_files>\n- docs/計画 1.md\n- src/\n</referenced_files>',
  )
  const history = await app.request('/conversation/history?agentId=codex', { headers: { cookie } })
  expect(await history.json()).toMatchObject({
    messages: [
      { text: 'そろえて', references: ['docs/計画 1.md', 'src/'] },
      { text: '', references: ['src/'], files: ['note.txt'] },
    ],
  })
})

test('stop requires a session, same origin and the current thread', async () => {
  const calls: string[] = []
  const app = createApi(dir, {
    stop: async ({ cli }, thread) => {
      calls.push(cli + '/' + thread)
      if (thread === 'old') return 'changed'
      if (thread === 'busy') return 'unconfirmed'
      return { unsent: '' }
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (threadPrefix: unknown, session = cookie, origin = 'http://localhost') =>
    app.request('/conversation/stop?agentId=claude', {
      method: 'POST',
      headers: { cookie: session, origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadPrefix }),
    })
  expect((await post('active', '')).status).toBe(401)
  expect((await post('active', cookie, 'https://example.com')).status).toBe(403)
  expect((await post('')).status).toBe(400)
  expect((await post('old')).status).toBe(409)
  expect((await post('busy')).status).toBe(503)
  expect(await (await post('active')).json()).toEqual({ ok: true })
  expect(calls).toEqual(['claude/old', 'claude/busy', 'claude/active'])
})

test('confirmed Antigravity stops survive reload and stay with the interrupted turn', async () => {
  const threadPrefix = crypto.randomUUID()
  const start = Date.now() - 1000
  const create = () =>
    createApi(dir, {
      getHistory: async () => ({
        modelInfo: null,
        threadPrefix,
        working: false,
        blocked: false,
        messages: [
          { role: 'user' as const, text: 'first', timestampMs: start },
          { role: 'assistant' as const, text: 'partial', timestampMs: start + 100 },
          { role: 'user' as const, text: 'next', timestampMs: Date.now() + 1000 },
        ],
      }),
      stop: async () => ({ unsent: '' }),
    })
  const app = create()
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const result = await app.request('/conversation/stop?agentId=agy', {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ threadPrefix }),
  })
  expect(result.status).toBe(200)
  const reopened = create()
  const session = (await submit(reopened, 'login')).headers.get('set-cookie')!.split(';')[0]!
  const history = await reopened.request('/conversation/history?agentId=agy', {
    headers: { cookie: session },
  })
  expect(withoutIds((await history.json()).messages)).toEqual([
    { role: 'user', text: 'first', timestampMs: start },
    { role: 'assistant', text: 'partial', timestampMs: start + 100, turnEndStatus: 'interrupted' },
    { role: 'user', text: 'next', timestampMs: expect.any(Number) },
  ])
})

test('only accepted compactions enter the history of the selected thread', async () => {
  let accepted = false
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [],
      modelInfo: null,
      threadPrefix: 'active',
      working: false,
      blocked: false,
    }),
    send: async () => (accepted ? ('sent' as const) : ('unavailable' as const)),
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const send = (threadPrefix: string) =>
    app.request('/conversation/send?agentId=claude', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text: '/compact', threadPrefix }),
    })
  const history = async () =>
    (await app.request('/conversation/history?agentId=claude', { headers: { cookie } })).json()
  expect((await send('active')).ok).toBe(false)
  accepted = true
  expect((await send('other')).ok).toBe(false)
  expect(await history()).toMatchObject({ messages: [] })
  const result = await (await send('active')).json()
  expect(await history()).toMatchObject({
    compactingSinceMs: result.compactingSinceMs,
    messages: [{ role: 'user', text: '/compact', timestampMs: result.compactingSinceMs }],
  })
})

test('stopping Claude restores stored attachments separately from the prompt', async () => {
  const batch = crypto.randomUUID()
  const name = '1-資料.html'
  const path = `${dir}/attachments/${batch}/${name}`
  await Bun.write(path, '<p>hello</p>')
  const block = `<attached_files>\n- ${path}\n</attached_files>`
  let unsent = block
  const app = createApi(dir, { stop: async () => ({ unsent }) })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const stop = async () =>
    (
      await app.request('/conversation/stop?agentId=claude', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadPrefix: 'active' }),
      })
    ).json()
  const attachments = [{ batch, name }]
  expect(await stop()).toEqual({ ok: true, unsent: '', attachments })
  unsent = '確認して\n\n<referenced_files>\n- README.md\n</referenced_files>\n\n' + block
  expect(await stop()).toEqual({
    ok: true,
    unsent: '確認して',
    references: ['README.md'],
    attachments,
  })
  unsent = block.replace(path, '/tmp/other.txt')
  expect(await stop()).toEqual({ ok: true, unsent })
  const url = `/conversation/attachments/${batch}/${name}`
  expect((await app.request(url)).status).toBe(401)
  const response = await app.request(url, { headers: { cookie } })
  expect(response.headers.get('Content-Disposition')).toBe('attachment')
  expect(await response.text()).toBe('<p>hello</p>')
  expect((await app.request(url + '%2Fother', { headers: { cookie } })).status).toBe(404)
})

test('trusting a folder answers the prompt only for an authenticated same-origin request', async () => {
  const trusted: string[] = []
  let asking = true
  const app = createApi(dir, {
    trust: async (agent) => {
      trusted.push(agent.cli)
      return asking
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (session = cookie, origin = 'http://localhost') =>
    app.request('/conversation/trust?agentId=claude', {
      method: 'POST',
      headers: { cookie: session, origin },
    })
  expect((await post('')).status).toBe(401)
  expect((await post(cookie, 'https://example.com')).status).toBe(403)
  expect(await (await post()).json()).toEqual({ ok: true })
  asking = false
  expect((await post()).status).toBe(409)
  expect(trusted).toEqual(['claude', 'claude'])
})
