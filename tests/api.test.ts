import { HistoryEvents } from '../src/server/conversation/events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../src/server/api'
import { createServer } from '../src/server/app'
import { authorized, submit } from './helpers'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-test-')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('health is public', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const response = await fetch(new URL('/health', server.url))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
})

test('sandbox history requires a session and returns ordered messages', async () => {
  const messages = [
    { role: 'user', text: 'first', timestampMs: 1700000000000 },
    { role: 'assistant', text: 'second', timestampMs: 1700000003000, durationMs: 3000 },
  ] as const
  const app = createApi(dir, undefined, async () => ({
    messages: [...messages],
    modelInfo: { model: 'GPT-6-Luna', id: 'gpt-6-luna', effort: 'medium' },
    threadPrefix: 'active',
    working: false,
  }))
  expect((await app.request('/sandbox/history')).status).toBe(401)
  const response = await authorized(app, '/sandbox/history')
  expect(await response.json()).toEqual({
    messages,
    modelInfo: { model: 'GPT-6-Luna', id: 'gpt-6-luna', effort: 'medium' },
    threadPrefix: 'active',
    working: false,
  })
})

test('sandbox history reports work in progress before the reply arrives', async () => {
  const app = createApi(dir, undefined, async () => ({
    messages: [],
    modelInfo: null,
    threadPrefix: 'active',
    working: true,
  }))
  expect(await (await authorized(app, '/sandbox/history')).json()).toEqual({
    modelInfo: null,
    threadPrefix: 'active',
    messages: [],
    working: true,
  })
})

for (const [cli, name] of [
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
]) {
  test(`${name} directs the user to TUI when no conversation is available`, async () => {
    const app = createApi(dir, undefined, async () => null)
    const response = await authorized(app, '/sandbox/history?cli=' + cli)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      tuiNotice: `TUIで${name}を開き、確認を済ませてください。`,
    })
  })
}

test('sandbox history hides Codex errors', async () => {
  const app = createApi(dir, undefined, async () => {
    throw new Error('internal')
  })
  const response = await authorized(app, '/sandbox/history')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: '会話履歴を取得できません' })
})

test('GET /projects returns Git projects with agents and worktrees', async () => {
  const app = createApi(dir)
  const res = await authorized(app, '/projects')
  expect(res.status).toBe(200)
  const projects = await res.json()
  const string = expect.any(String)
  expect(projects).toContainEqual({
    id: string,
    name: string,
    repository: { kind: 'remote', url: string },
    agents: expect.arrayContaining([{ id: string, name: string, worktreeId: string }]),
    worktrees: expect.arrayContaining([
      { id: string, path: string, branch: string, available: expect.any(Boolean) },
    ]),
  })
  expect(projects).toContainEqual(
    expect.objectContaining({
      repository: { kind: 'local', path: string },
    }),
  )
})

test('GET /core returns only the core name and version', async () => {
  const app = createApi(dir, async () => ({
    core: { name: 'test' },
    version: '1.0',
    pid: 42,
  }))
  const res = await authorized(app, '/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(dir, async () => {
    throw new Error('offline')
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})

test('sandbox send accepts only authenticated same-origin valid messages', async () => {
  const received: string[] = []
  const app = createApi(dir, undefined, undefined, async (text) => {
    received.push(text)
    return 'sent' as const
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (text: unknown, session = cookie, origin = 'http://localhost') =>
    app.request('/sandbox/send', {
      method: 'POST',
      headers: { cookie: session, origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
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

test('sandbox send distinguishes busy terminals from delivery errors', async () => {
  const app = createApi(dir, undefined, undefined, async (text) => {
    if (text === 'working' || text === 'blocked') return text
    throw new Error('internal')
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (text: string) =>
    app.request('/sandbox/send', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
  const busy = await post('working')
  expect(busy.status).toBe(409)
  expect(await busy.text()).toContain('処理中')
  const blocked = await post('blocked')
  expect(blocked.status).toBe(409)
  expect(await blocked.text()).toContain('確認待ち')
  const response = await post('error')
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain('internal')
})

test('sandbox events notify both logins and stop for a logged-out session', async () => {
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
  const app = createApi(dir, undefined, undefined, async () => 'sent' as const, events)
  const path = '/sandbox/events'
  expect((await app.request(path)).status).toBe(401)
  async function open(action: 'register' | 'login') {
    const auth = await submit(app, action)
    const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
    const response = await app.request(path, { headers: { cookie } })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await reader.read()).value).toContain(': connected')
    return { reader, cookie }
  }
  const a = await open('register')
  const b = await open('login')
  try {
    expect(starts).toBe(1)
    const sent = await app.request('/sandbox/send', {
      method: 'POST',
      headers: { cookie: a.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'test' }),
    })
    expect(sent.status).toBe(200)
    for (const client of [a, b])
      expect((await client.reader.read()).value).toBe('data: refresh\n\n')
    emit('title')
    for (const client of [a, b])
      expect((await client.reader.read()).value).toBe('data: refresh\n\n')
    await app.request('/auth/logout', { method: 'POST', headers: { cookie: a.cookie } })
    expect((await a.reader.read()).done).toBe(true)
    emit('turn')
    expect((await b.reader.read()).value).toBe('data: refresh\n\n')
  } finally {
    await a.reader.cancel()
    await b.reader.cancel()
  }
})

test('only listed sandbox threads can be resumed by authenticated clients', async () => {
  const id = crypto.randomUUID()
  const threads = [{ id, title: 'first', updatedAt: 1700000000 }]
  const sent: string[] = []
  const app = createApi(
    dir,
    undefined,
    undefined,
    async (text) => {
      sent.push(text)
      return 'sent' as const
    },
    undefined,
    async () => threads,
  )
  const path = '/sandbox/threads'
  expect((await app.request(path)).status).toBe(401)
  const auth = await submit(app, 'register')
  const cookie = auth.headers.get('set-cookie')!.split(';')[0]!
  expect(await (await app.request(path, { headers: { cookie } })).json()).toEqual({ threads })
  const resume = (target: string) =>
    app.request('/sandbox/send', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '/resume ' + target }),
    })
  expect((await resume('bad')).status).toBe(400)
  expect((await resume(crypto.randomUUID())).status).toBe(404)
  expect((await resume(id)).status).toBe(200)
  const agy = (text: string) =>
    app.request('/sandbox/send?cli=agy', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
  expect((await agy('/new')).status).toBe(200)
  expect((await agy('/resume ' + id)).status).toBe(200)
  expect((await agy('/resume ' + crypto.randomUUID())).status).toBe(404)
  expect((await agy('/clear')).status).toBe(400)
  expect(sent).toEqual(['/resume ' + id, '/new', '/resume ' + id])
})

test('thread list hides Codex errors', async () => {
  const app = createApi(dir, undefined, undefined, undefined, undefined, async () => {
    throw new Error('internal')
  })
  const result = await authorized(app, '/sandbox/threads')
  expect(result.status).toBe(503)
  expect(await result.text()).not.toContain('internal')
})

test('sandbox routes history and delivery to the selected CLI', async () => {
  const calls: string[] = []
  const app = createApi(
    dir,
    undefined,
    async ({ cli }) => {
      calls.push('history ' + cli)
      return { messages: [], modelInfo: null, working: false, threadPrefix: 'active' }
    },
    async (_text, _events, _prefix, { cli }) => {
      calls.push('send ' + cli)
      return 'sent' as const
    },
    undefined,
    async ({ cli }) => {
      calls.push('list ' + cli)
      return []
    },
  )
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  for (const path of ['history', 'history?cli=claude', 'history?cli=agy', 'threads?cli=claude']) {
    expect((await app.request('/sandbox/' + path, { headers: { cookie } })).status).toBe(200)
  }
  const post = (cli: string) =>
    app.request('/sandbox/send?cli=' + cli, {
      method: 'POST',
      headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello', threadPrefix: 'active' }),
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
  const app = createApi(
    dir,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async ({ cli }, thread) => {
      calls.push(cli + '/' + thread)
      if (thread === 'old') return 'changed'
      if (thread === 'busy') return 'unconfirmed'
      return 'stopped'
    },
  )
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (threadPrefix: unknown, session = cookie, origin = 'http://localhost') =>
    app.request('/sandbox/stop?cli=claude', {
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
    createApi(
      dir,
      undefined,
      async () => ({
        modelInfo: null,
        threadPrefix,
        working: false,
        messages: [
          { role: 'user' as const, text: 'first', timestampMs: start },
          { role: 'assistant' as const, text: 'partial', timestampMs: start + 100 },
          { role: 'user' as const, text: 'next', timestampMs: Date.now() + 1000 },
        ],
      }),
      undefined,
      undefined,
      undefined,
      async () => 'stopped' as const,
    )
  const app = create()
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const result = await app.request('/sandbox/stop?cli=agy', {
    method: 'POST',
    headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify({ threadPrefix }),
  })
  expect(result.status).toBe(200)
  const reopened = create()
  const session = (await submit(reopened, 'login')).headers.get('set-cookie')!.split(';')[0]!
  const history = await reopened.request('/sandbox/history?cli=agy', {
    headers: { cookie: session },
  })
  expect((await history.json()).messages).toEqual([
    { role: 'user', text: 'first', timestampMs: start },
    { role: 'assistant', text: 'partial', timestampMs: start + 100, turnStatus: 'interrupted' },
    { role: 'user', text: 'next', timestampMs: expect.any(Number) },
  ])
})

test('sandbox send validates pasted images and keeps only delivered files', async () => {
  const image = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='
  const received: string[] = []
  const app = createApi(dir, undefined, undefined, async (text) => {
    received.push(text)
    return text.startsWith('busy') ? ('working' as const) : ('sent' as const)
  })
  const register = await submit(app, 'register')
  const cookie = register.headers.get('set-cookie')!.split(';')[0]!
  const post = (images: string[], text = '') =>
    app.request('/sandbox/send', {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, images }),
    })
  expect((await post([image], '/new')).status).toBe(400)
  expect((await post([image.replace('gif', 'png')])).status).toBe(400)
  expect((await post(Array(5).fill(image))).status).toBe(400)
  expect(received).toHaveLength(0)
  expect((await post(Array(4).fill(image))).status).toBe(200)
  const lines = received[0]!.split('\n')
  expect(lines.shift()).toBe('<attached_files>')
  expect(lines.pop()).toBe('</attached_files>')
  expect(new Set(lines).size).toBe(4)
  for (const line of lines) {
    const file = Bun.file(line.slice(2))
    expect((await file.bytes()).toBase64()).toBe(image.split(',')[1]!)
  }
  expect((await post([image], 'busy')).status).toBe(409)
  expect(received[1]).toStartWith('busy\n\n<attached_files>\n- ')
  expect(await Bun.file(received[1]!.split('\n')[3]!.slice(2)).exists()).toBe(false)
})

test('all CLI histories expose authenticated image URLs above user text', async () => {
  const batch = crypto.randomUUID()
  const path = `${dir}/attachments/${batch}/image-1.gif`
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')
  await Bun.write(path, bytes)
  const block = `<attached_files>\n- ${path}\n</attached_files>`
  const text = '説明して\n\n' + block
  const url = `/sandbox/images/${batch}/image-1.gif`
  const app = createApi(dir, undefined, async ({ cli }) => ({
    messages: [
      {
        role: 'user',
        text:
          cli === 'claude'
            ? `\n<pasted_content id="6116">\n${text}\n</pasted_content id="6116">\n`
            : text,
        timestampMs: null,
      },
      { role: 'user', text: block, timestampMs: null },
      { role: 'assistant', text: block, timestampMs: null },
    ],
    modelInfo: null,
    threadPrefix: crypto.randomUUID(),
    working: false,
  }))
  expect((await app.request(url)).status).toBe(401)
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  for (const cli of ['codex', 'claude', 'agy']) {
    const res = await app.request('/sandbox/history?cli=' + cli, { headers })
    expect(await res.json()).toMatchObject({
      messages: [
        { text: '説明して', images: ['/api' + url] },
        { text: '', images: ['/api' + url] },
        { text: block },
      ],
    })
  }
  const file = await app.request(url, { headers })
  expect(file.headers.get('content-type')).toContain('image/gif')
  expect(await file.bytes()).toEqual(new Uint8Array(bytes))
  expect((await app.request(url.replace('image-1.gif', 'auth.json'), { headers })).status).toBe(404)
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
        expect.objectContaining({ id: 'claude', name: 'レビュー担当', terminal: true }),
        expect.objectContaining({ id: 'codex', name: 'Codex' }),
      ]),
    }),
  )
})

test('created agents persist and route requests to distinct terminals in the selected worktree', async () => {
  const { projects } = await import('../src/server/projects/sample-projects')
  const project = {
    id: 'temp',
    name: 'temp',
    repository: { kind: 'local' as const, path: dir },
    agents: [],
    worktrees: [{ id: 'test', branch: 'test', path: dir }],
  }
  projects.push(project)
  try {
    const app = createApi(dir)
    const headers = { 'Content-Type': 'application/json', cookie: '' }
    const post = (input: object = {}) =>
      app.request('/projects/temp/agents', {
        method: 'POST',
        headers,
        body: JSON.stringify({ provider: 'codex', name: '  開発  ', worktreeId: 'test', ...input }),
      })
    expect((await post()).status).toBe(401)
    headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
    for (const invalid of [{ name: ' ' }, { worktreeId: '/tmp' }, { provider: 'other' }])
      expect((await post(invalid)).status).toBe(400)
    const a = await (await post()).json()
    const b = await (await post()).json()
    expect(a).toMatchObject({ provider: 'codex', terminal: true, name: '開発', worktreeId: 'test' })
    expect(a.id).not.toBe(b.id)
    const calls: string[] = []
    const reopened = createApi(
      dir,
      undefined,
      async (target) => {
        expect(target.cwd).toBe(dir)
        expect(target.cli).toBe('codex')
        expect(target.name.length).toBeLessThanOrEqual(32)
        calls.push(target.name)
        return null
      },
      async (_text, _events, _prefix, target) => {
        calls.push(target.name)
        return 'sent'
      },
    )
    const history = (id: string) => reopened.request('/sandbox/history?agentId=' + id, { headers })
    expect((await history('unknown')).status).toBe(400)
    for (const id of [a.id, b.id]) {
      expect((await history(id)).status).toBe(200)
      expect(
        (
          await reopened.request('/sandbox/send?agentId=' + id, {
            headers,
            method: 'POST',
            body: JSON.stringify({ text: 'hello' }),
          })
        ).status,
      ).toBe(200)
    }
    expect(calls[0]).not.toBe(calls[2])
    expect(calls[0]).toBe(calls[1])
    expect(calls[2]).toBe(calls[3])
    const renamed = await reopened.request('/projects/temp/agents/' + a.id, {
      headers,
      method: 'PATCH',
      body: JSON.stringify({ name: '更新' }),
    })
    expect(renamed.status).toBe(200)
    const list = await (await reopened.request('/projects', { headers })).json()
    expect(list.at(-1).agents).toMatchObject([{ ...a, name: '更新' }, b])
  } finally {
    projects.pop()
  }
})

test('closing needs confirmation for active work, removes the agent across restarts', async () => {
  const calls: string[] = []
  const app = createApi(
    dir,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async (agent, confirmed) => {
      calls.push(agent.id)
      if (agent.id === 'agy') throw new Error('failed')
      return confirmed === 'working' ? {} : { warning: 'working' }
    },
  )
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

test('agent events stream a snapshot, text deltas, replacements and thread resets', async () => {
  const events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  let text = 'first'
  let threadPrefix = 'a'
  const app = createApi(
    dir,
    undefined,
    async ({ id }) => ({
      threadPrefix,
      modelInfo: null,
      working: true,
      messages: [
        { role: 'user', text: id, timestampMs: null },
        { role: 'assistant', text, timestampMs: null },
      ],
    }),
    undefined,
    events,
  )
  const response = await authorized(app, '/sandbox/events?agentId=claude')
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
