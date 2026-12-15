import { HistoryEvents } from '../src/server/conversation/events'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { createApi } from '../src/server/api'
import { createServer } from '../src/server/app'
import { startupMs } from '../src/server/terminal/terminal'
import { seedProject, authorized, messageForm, submit } from './helpers'

let dir: string
beforeEach(async () => {
  dir = mkdtempSync(tmpdir() + '/hwcx-test-')
  await seedProject(dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('health is public', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const response = await fetch(new URL('/health', server.url))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
})

test('conversation history requires a session and returns ordered messages', async () => {
  const messages = [
    { role: 'user', text: 'first', timestampMs: 1700000000000 },
    { role: 'assistant', text: 'second', timestampMs: 1700000003000, durationMs: 3000 },
  ] as const
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [...messages],
      modelInfo: { model: 'GPT-6-Luna', id: 'gpt-6-luna', effort: 'medium' },
      threadPrefix: 'active',
      working: false,
      blocked: false,
    }),
  })
  expect((await app.request('/conversation/history?agentId=codex')).status).toBe(401)
  const response = await authorized(app, '/conversation/history?agentId=codex')
  expect(await response.json()).toEqual({
    messages,
    modelInfo: { model: 'GPT-6-Luna', id: 'gpt-6-luna', effort: 'medium' },
    threadPrefix: 'active',
    working: false,
    blocked: false,
  })
})

test('conversation history reports a pending confirmation in the TUI', async () => {
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [],
      modelInfo: null,
      threadPrefix: 'active',
      working: false,
      blocked: true,
    }),
  })
  expect(await (await authorized(app, '/conversation/history?agentId=codex')).json()).toEqual({
    modelInfo: null,
    threadPrefix: 'active',
    messages: [],
    working: false,
    blocked: true,
  })
})

test('conversation history reports work in progress before the reply arrives', async () => {
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [],
      modelInfo: null,
      threadPrefix: 'active',
      working: true,
      blocked: false,
    }),
  })
  expect(await (await authorized(app, '/conversation/history?agentId=codex')).json()).toEqual({
    modelInfo: null,
    threadPrefix: 'active',
    messages: [],
    working: true,
    blocked: false,
  })
})

for (const [cli, name] of [
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
]) {
  test(`${name} directs the user to TUI when no conversation is available`, async () => {
    const app = createApi(dir, { getHistory: async () => null })
    const response = await authorized(app, '/conversation/history?agentId=' + cli)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      tuiNotice: `TUIで${name}を開き、確認を済ませてください。`,
      stopped: false,
      switchable: false,
    })
  })

  test(`${name} asks the user to start it from TUI when its terminal is not running`, async () => {
    const app = createApi(dir, { getHistory: async () => 'stopped' as const })
    const response = await authorized(app, '/conversation/history?agentId=' + cli)
    expect(await response.json()).toEqual({
      tuiNotice: `TUIで${name}を起動してください。`,
      stopped: true,
      switchable: false,
    })
  })
}

test('a starting agent shows as starting, then asks for TUI confirmation without a terminal event', async () => {
  jest.useFakeTimers()
  let history: 'starting' | null = 'starting'
  const app = createApi(dir, {
    events: new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' })),
    getHistory: async () => history,
  })
  const response = await authorized(app, '/conversation/events?agentId=codex')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    expect((await reader.read()).value).toContain(': connected')
    expect((await reader.read()).value).toBe('data: {"starting":true}\n\n')
    history = null
    jest.advanceTimersByTime(startupMs * 2)
    expect((await reader.read()).value).toContain('"tuiNotice"')
  } finally {
    jest.useRealTimers()
    await reader.cancel()
  }
})

test('Antigravity lets the GUI start a conversation when none is open', async () => {
  const app = createApi(dir, { getHistory: async () => null })
  const response = await authorized(app, '/conversation/history?agentId=agy')
  expect(await response.json()).toEqual({
    tuiNotice: 'TUIでAntigravityの会話を開始してください。',
    stopped: false,
    switchable: true,
  })
})

test('conversation history hides Codex errors', async () => {
  const app = createApi(dir, {
    getHistory: async () => {
      throw new Error('internal')
    },
  })
  const response = await authorized(app, '/conversation/history?agentId=codex')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: '会話履歴を取得できません' })
})

test('GET /projects returns Git projects with agents and worktrees', async () => {
  const app = createApi(dir)
  const res = await authorized(app, '/projects')
  expect(res.status).toBe(200)
  const projects = await res.json()
  expect(projects).toMatchObject([
    {
      id: 'sandbox',
      name: 'sandbox',
      repository: { kind: 'local', path: dir + '/sandbox' },
      agents: expect.arrayContaining([
        expect.objectContaining({ id: 'codex', worktreeId: 'main' }),
      ]),
      worktrees: [{ id: 'main', path: dir + '/sandbox', branch: 'main', available: true }],
    },
  ])
})

test('GET /core returns only the core name and version', async () => {
  const app = createApi(dir, {
    getStatus: async () => ({
      core: { name: 'test' },
      version: '1.0',
      pid: 42,
    }),
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(dir, {
    getStatus: async () => {
      throw new Error('offline')
    },
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})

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

test('compact targets the current Codex or Claude thread and respects the agy restriction', async () => {
  const sent: string[][] = []
  const app = createApi(dir, {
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
    expect(response.status).toBe(agent === 'agy' ? 400 : 200)
  }
  expect(sent).toEqual([
    ['codex', 'active', '/compact'],
    ['claude', 'active', '/compact'],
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

test('conversation events notify both logins and stop for a logged-out session', async () => {
  let starts = 0
  let emit!: (type: string) => void
  const events = new HistoryEvents(() => {
    starts++
    const proc = Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    emit = (type) => {
      proc.stdin.write(JSON.stringify({ method: 'event', params: { type } }) + '\n')
      proc.stdin.flush()
    }
    return proc
  })
  let version = 0
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [{ role: 'user', text: String(version++), timestampMs: null }],
      modelInfo: null,
      threadPrefix: 'active',
      working: false,
      blocked: false,
    }),
    send: async () => 'sent' as const,
    events,
  })
  const path = '/conversation/events?agentId=codex'
  const updated = async (reader: ReadableStreamDefaultReader<string>) =>
    expect((await reader.read()).value).toStartWith('data: {')
  expect((await app.request(path)).status).toBe(401)
  async function open(action: 'register' | 'login') {
    const auth = await submit(app, action)
    const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
    const response = await app.request(path, { headers: { cookie } })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await reader.read()).value).toContain(': connected')
    await updated(reader)
    return { reader, cookie }
  }
  const a = await open('register')
  const b = await open('login')
  try {
    expect(starts).toBe(1)
    const sent = await app.request('/conversation/send?agentId=codex', {
      method: 'POST',
      headers: { cookie: a.cookie },
      body: messageForm({ text: 'test' }),
    })
    expect(sent.status).toBe(200)
    for (const client of [a, b]) await updated(client.reader)
    emit('title')
    for (const client of [a, b]) await updated(client.reader)
    await app.request('/auth/logout', { method: 'POST', headers: { cookie: a.cookie } })
    expect((await a.reader.read()).done).toBe(true)
    emit('turn')
    await updated(b.reader)
  } finally {
    await a.reader.cancel()
    await b.reader.cancel()
  }
})

test('agent status events send only changed statuses and clear them when reading fails', async () => {
  let emit!: () => void
  const events = new HistoryEvents(() => {
    const proc = Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    emit = () => {
      proc.stdin.write(JSON.stringify({ method: 'event', params: { type: 'status' } }) + '\n')
      proc.stdin.flush()
    }
    return proc
  })
  const statuses = [
    { codex: { state: 'done', sinceMs: 1 } },
    { codex: { state: 'done', sinceMs: 1 } },
    undefined,
    { codex: { state: 'working', sinceMs: 2 } },
    { codex: { state: 'working', sinceMs: 3 } },
  ]
  const readAgentIds: string[][] = []
  let read = Promise.withResolvers<void>()
  const app = createApi(dir, {
    events,
    getAgentStatuses: async (agents) => {
      readAgentIds.push(agents.map(({ id }) => id))
      const next = statuses.shift()
      read.resolve()
      if (!next) throw new Error('internal')
      return next
    },
  })
  expect((await app.request('/agents/statuses')).status).toBe(401)
  const response = await authorized(app, '/agents/statuses')
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  const received = async () => (await reader.read()).value
  try {
    expect(await received()).toContain(': connected')
    expect(await received()).toBe('data: {"codex":{"state":"done","sinceMs":1}}\n\n')
    read = Promise.withResolvers()
    emit()
    await read.promise
    emit()
    expect(await received()).toBe('data: {}\n\n')
    emit()
    expect(await received()).toBe('data: {"codex":{"state":"working","sinceMs":2}}\n\n')
    emit()
    expect(await received()).toBe('data: {"codex":{"state":"working","sinceMs":3}}\n\n')
    expect(readAgentIds).toEqual(Array(5).fill(['codex', 'claude', 'agy']))
  } finally {
    await reader.cancel()
  }
})

test('only listed conversation threads can be resumed by authenticated clients', async () => {
  const id = crypto.randomUUID()
  const threads = [{ id, title: 'first', updatedAt: 1700000000, turns: 3, contextTokens: 84000 }]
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

test('conversation routes history and delivery to the selected CLI', async () => {
  const calls: string[] = []
  const app = createApi(dir, {
    getHistory: async ({ cli }) => {
      calls.push('history ' + cli)
      return {
        messages: [],
        modelInfo: null,
        working: false,
        blocked: false,
        threadPrefix: 'active',
      }
    },
    send: async (_text, _events, _prefix, { cli }) => {
      calls.push('send ' + cli)
      return 'sent' as const
    },
    getThreads: async ({ cli }) => {
      calls.push('list ' + cli)
      return []
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  for (const path of [
    'history?agentId=codex',
    'history?agentId=claude',
    'history?agentId=agy',
    'threads?agentId=claude',
  ]) {
    expect((await app.request('/conversation/' + path, { headers: { cookie } })).status).toBe(200)
  }
  const post = (cli: string) =>
    app.request('/conversation/send?agentId=' + cli, {
      method: 'POST',
      headers: { cookie, origin: 'http://localhost' },
      body: messageForm({ text: 'hello', threadPrefix: 'active' }),
    })
  expect((await post('claude')).status).toBe(200)
  expect((await post('agy')).status).toBe(200)
  expect((await post('other')).status).toBe(400)
  expect(calls).toEqual([
    'history codex',
    'history claude',
    'history agy',
    'list claude',
    'send claude',
    'send agy',
  ])
})

test('stop requires a session, same origin and the current thread', async () => {
  const calls: string[] = []
  const app = createApi(dir, {
    stop: async ({ cli }, thread) => {
      calls.push(cli + '/' + thread)
      if (thread === 'old') return 'changed'
      if (thread === 'busy') return 'unconfirmed'
      return 'stopped'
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
      stop: async () => 'stopped' as const,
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
  expect((await history.json()).messages).toEqual([
    { role: 'user', text: 'first', timestampMs: start },
    { role: 'assistant', text: 'partial', timestampMs: start + 100, turnEndStatus: 'interrupted' },
    { role: 'user', text: 'next', timestampMs: expect.any(Number) },
  ])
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

test('all CLI histories expose authenticated image URLs above user text', async () => {
  const batch = crypto.randomUUID()
  const path = `${dir}/attachments/${batch}/image-1.gif`
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  await Bun.write(path, bytes)
  const pdf = `${dir}/attachments/${batch}/2-report.pdf`
  await Bun.write(pdf, '%PDF-1.7')
  const block = `<attached_files>\n- ${path}\n- ${pdf}\n</attached_files>`
  const text = '説明して\n\n' + block
  const url = `/conversation/images/${batch}/image-1.gif`
  const app = createApi(dir, {
    getHistory: async ({ cli }) => ({
      messages: [
        {
          role: 'user',
          text:
            cli === 'claude'
              ? `\n<pasted_content id="5f09">\n${text}\n</pasted_content id="5f09">\n`
              : text,
          timestampMs: null,
        },
        { role: 'user', text: block, timestampMs: null },
        { role: 'assistant', text: block, timestampMs: null },
        {
          role: 'user',
          text: '\n\n<pasted_content id="ad33">\n長い文章\n</pasted_content id="ad33">\n',
          timestampMs: null,
        },
      ],
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const generatedUrl = `/conversation/generated-images/codex/${batch}/exec-1.png`
  expect((await app.request(url)).status).toBe(401)
  expect((await app.request(generatedUrl)).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  expect((await app.request(generatedUrl, { headers })).status).toBe(404)
  for (const cli of ['codex', 'claude', 'agy']) {
    const res = await app.request('/conversation/history?agentId=' + cli, { headers })
    expect(await res.json()).toMatchObject({
      messages: [
        { text: '説明して', images: ['/api' + url], files: ['report.pdf'] },
        { text: '', images: ['/api' + url], files: ['report.pdf'] },
        { text: block },
        { text: '長い文章' },
      ],
    })
  }
  const file = await app.request(url, { headers })
  expect(file.headers.get('content-type')).toContain('image/gif')
  expect(await file.bytes()).toEqual(new Uint8Array(bytes))
  expect((await app.request(url.replace('image-1.gif', 'auth.json'), { headers })).status).toBe(404)
  expect((await app.request(url.replace('image-1.gif', '2-report.pdf'), { headers })).status).toBe(
    404,
  )
})

test('replies show only the images they mention and fall back to every generated image', async () => {
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  const cwd = dir + '/sandbox'
  await Bun.write(cwd + '/art/犬.gif', bytes)
  await Bun.write(dir + '/outside.gif', bytes)
  await Bun.write(cwd + '/secret.txt', 'secret')
  symlinkSync(dir + '/outside.gif', cwd + '/escape.gif')
  symlinkSync(cwd + '/secret.txt', cwd + '/secret.gif')
  const generated = ['/api/conversation/generated-images/codex/x/a.png', '/b.png']
  const reply = (text: string, images?: string[]) => ({
    role: 'assistant' as const,
    text,
    ...(images ? { images } : {}),
    timestampMs: null,
  })
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [
        reply(`保存しました。\n\n\`${cwd}/art/犬.gif\``, generated),
        reply('[犬](art/犬.gif) を保存しました', generated),
        reply(`[犬.gif](file://${cwd}/art/${encodeURIComponent('犬')}.gif)`),
        reply('作りました', generated),
        reply(`${cwd}/missing.gif ${dir}/outside.gif escape.gif secret.gif`, generated),
        reply('art/犬.gif を参照しています'),
      ],
      modelInfo: null,
      threadPrefix: crypto.randomUUID(),
      working: false,
      blocked: false,
    }),
  })
  const imagePath = '/conversation/workspace-images?agentId=codex&path='
  expect((await app.request(imagePath + 'art/犬.gif')).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const images = async (cli: string) => {
    const res = await app.request('/conversation/history?agentId=' + cli, { headers })
    const { messages } = (await res.json()) as { messages: { images?: string[] }[] }
    return messages.map((message) => message.images)
  }
  for (const cli of ['codex', 'agy']) {
    const [first, ...rest] = await images(cli)
    expect(first).toHaveLength(1)
    expect(rest).toEqual([first, first, generated, generated, undefined])
    const file = await app.request(first![0]!.replace('/api', ''), { headers })
    expect(file.headers.get('content-type')).toContain('image/gif')
    expect(await file.bytes()).toEqual(new Uint8Array(bytes))
  }
  expect((await images('claude'))[2]).toBeUndefined()
  for (const path of [
    '../outside.gif',
    dir + '/outside.gif',
    'escape.gif',
    'secret.gif',
    'art',
    '',
  ])
    expect((await app.request(imagePath + encodeURIComponent(path), { headers })).status).toBe(404)
})

test('agent rename requires authentication and persists only the selected display name', async () => {
  const app = createApi(dir)
  const path = '/projects/sandbox/agents/claude'
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  const patch = (name: unknown, url = path) =>
    app.request(url, { method: 'PATCH', headers, body: JSON.stringify({ name }) })
  expect((await patch('担当')).status).toBe(401)
  const session = await submit(app, 'register')
  headers.cookie = session.headers.get('set-cookie')!.split(';')[0]!
  for (const invalid of ['   ', null, 'a'.repeat(65), 'a\nb']) {
    expect((await patch(invalid)).status).toBe(400)
  }
  expect((await patch('担当', '/projects/hwcx/agents/claude')).status).toBe(404)
  expect(await (await patch('  レビュー担当  ')).json()).toEqual({ name: 'レビュー担当' })
  const res = await createApi(dir).request('/projects', { headers })
  expect(await res.json()).toContainEqual(
    expect.objectContaining({
      id: 'sandbox',
      agents: expect.arrayContaining([
        expect.objectContaining({ id: 'claude', name: 'レビュー担当' }),
        expect.objectContaining({ id: 'codex', name: 'Codex' }),
      ]),
    }),
  )
})

test('created agents persist and route requests to distinct terminals in the selected worktree', async () => {
  const opened: string[] = []
  const app = createApi(dir, {
    open: async ({ id }) => {
      opened.push(id)
      if (opened.length === 2) throw new Error('failed')
      return 't1'
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  const post = (input: object = {}) =>
    app.request('/projects/sandbox/agents', {
      method: 'POST',
      headers,
      body: JSON.stringify({ provider: 'codex', name: '  開発  ', worktreeId: 'main', ...input }),
    })
  expect((await post()).status).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  for (const invalid of [{ name: ' ' }, { worktreeId: '/tmp' }, { provider: 'other' }])
    expect((await post(invalid)).status).toBe(400)
  const a = await (await post()).json()
  const b = await (await post()).json()
  expect(a).toMatchObject({ provider: 'codex', name: '開発', worktreeId: 'main' })
  expect(a.id).not.toBe(b.id)
  expect(opened).toEqual([a.id, b.id])
  const calls: string[] = []
  const reopened = createApi(dir, {
    getHistory: async (target) => {
      expect(target.cwd).toBe(dir + '/sandbox')
      expect(target.cli).toBe('codex')
      expect(target.name.length).toBeLessThanOrEqual(32)
      calls.push(target.name)
      return null
    },
    send: async (_text, _events, _prefix, target) => {
      calls.push(target.name)
      return 'sent'
    },
  })
  const history = (id: string) =>
    reopened.request('/conversation/history?agentId=' + id, { headers })
  expect((await history('unknown')).status).toBe(400)
  for (const id of [a.id, b.id]) {
    expect((await history(id)).status).toBe(200)
    expect(
      (
        await reopened.request('/conversation/send?agentId=' + id, {
          headers: { cookie: headers.cookie },
          method: 'POST',
          body: messageForm({ text: 'hello' }),
        })
      ).status,
    ).toBe(200)
  }
  expect(calls[0]).not.toBe(calls[2])
  expect(calls[0]).toBe(calls[1])
  expect(calls[2]).toBe(calls[3])
  const renamed = await reopened.request('/projects/sandbox/agents/' + a.id, {
    headers,
    method: 'PATCH',
    body: JSON.stringify({ name: '更新' }),
  })
  expect(renamed.status).toBe(200)
  const list = await (await reopened.request('/projects', { headers })).json()
  expect(list.at(-1).agents.slice(-2)).toMatchObject([{ ...a, name: '更新' }, b])
})

test('closing needs confirmation for active work, removes the agent across restarts', async () => {
  const calls: string[] = []
  const app = createApi(dir, {
    close: async (agent, confirmed) => {
      calls.push(agent.id)
      if (agent.id === 'agy') throw new Error('failed')
      return confirmed === 'working' ? {} : { warning: 'working' }
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  const close = (id: string, confirmed?: string) =>
    app.request('/agents/' + id + '/close', {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmed }),
    })
  expect((await close('codex')).status).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  expect((await close('unknown')).status).toBe(404)
  expect((await close('codex')).status).toBe(409)
  expect((await close('agy')).status).toBe(503)
  const terminal = (id: string) =>
    createApi(dir).request('/terminal?agentId=' + id, {
      headers: { ...headers, origin: 'http://localhost' },
    })
  expect((await terminal('agy')).status).toBe(204)
  expect((await terminal('codex')).status).toBe(204)
  expect((await close('codex', 'working')).status).toBe(200)
  expect((await terminal('codex')).status).toBe(400)
  expect((await close('codex')).status).toBe(404)
  const list = await (await createApi(dir).request('/projects', { headers })).json()
  expect(
    list.flatMap((project: { agents: { id: string }[] }) =>
      project.agents.map((agent) => agent.id),
    ),
  ).not.toContain('codex')
  expect(calls).toEqual(['codex', 'agy', 'codex'])
})

test('restarting keeps the agent and refuses while it is busy', async () => {
  const app = createApi(dir, {
    restart: async ({ id }) => {
      if (id === 'agy') throw new Error('failed')
      return id === 'codex' ? 'busy' : 'restarted'
    },
  })
  const headers = { cookie: '' }
  const restart = async (id: string) =>
    (await app.request('/agents/' + id + '/restart', { method: 'POST', headers })).status
  expect(await restart('claude')).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  expect(await restart('unknown')).toBe(404)
  expect(await restart('codex')).toBe(409)
  expect(await restart('agy')).toBe(503)
  expect(await restart('claude')).toBe(200)
  const list = await (await app.request('/projects', { headers })).json()
  expect(list[0].agents.map((agent: { id: string }) => agent.id)).toEqual([
    'codex',
    'claude',
    'agy',
  ])
})

test('agent events stream a snapshot, text deltas, replacements and thread resets', async () => {
  const events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  let text = 'first'
  let threadPrefix = 'a'
  const app = createApi(dir, {
    getHistory: async ({ id }) => ({
      threadPrefix,
      modelInfo: null,
      working: true,
      blocked: false,
      messages: [
        { role: 'user', text: id, timestampMs: null },
        { role: 'assistant', text, timestampMs: null },
      ],
    }),
    events,
  })
  const response = await authorized(app, '/conversation/events?agentId=claude')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  async function read() {
    const { value } = await reader.read()
    return JSON.parse(value!.slice('data: '.length))
  }
  try {
    expect((await reader.read()).value).toContain(': connected')
    const initial = await read()
    expect(initial.keep).toBe(0)
    expect(initial.messages.map((m: { text: string }) => m.text)).toEqual(['claude', 'first'])
    text += ' 追記'
    events.changed()
    expect(await read()).toEqual({ ...initial, keep: 2, append: ' 追記', messages: [] })
    text = 'revised'
    events.changed()
    const revised = await read()
    expect(revised.keep).toBe(1)
    expect(revised.messages).toEqual([{ role: 'assistant', text, timestampMs: null }])
    threadPrefix = 'b'
    events.changed()
    const reset = await read()
    expect(reset.keep).toBe(0)
    expect(reset.messages).toHaveLength(2)
  } finally {
    await reader.cancel()
  }
})
