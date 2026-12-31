import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { writeRemoteMcp } from '../../../src/server/mcp/remote-registry'
import {
  findTarget,
  findWorktreeWorkspace,
  savedAgents,
  setCompactionPostponed,
  removeAgent,
  updateAgent,
  type Target,
} from '../../../src/server/projects/agents'
import { closeAgent } from '../../../src/server/projects/close-agent'
import { parseModelInfo, parseScreenSettings } from '../../../src/server/providers/model-info'
import { readAgentSession, saveAgentSession } from '../../../src/server/projects/sessions'
import { DelegationReservations } from '../../../src/server/messaging/delegation-reservations'
import { AgentMessages } from '../../../src/server/messaging/messages'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { writeSettings } from '../../../src/server/settings'
import type { AgentStatuses } from '../../../src/shared/project'
import { authorized, createSandbox, messageForm, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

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
    },
  ])
  expect(projects[0].worktrees).toEqual([
    { id: 'main', path: dir + '/sandbox', branch: 'main', available: true },
  ])
})

test('a missing repository never falls back to its parent checkout', async () => {
  const cwd = dir + '/sandbox'
  expect(findTarget(dir, 'codex')?.cwd).toBe(cwd)
  expect(findWorktreeWorkspace(dir, 'sandbox', 'main')).toEqual({ cwd })
  await Bun.$`git init -q -b main ${dir}`
  rmSync(cwd + '/.git', { recursive: true })
  expect(findTarget(dir, 'codex')).toBeUndefined()
  expect(findWorktreeWorkspace(dir, 'sandbox', 'main')).toBeUndefined()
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

test('status subscribers share each change without reusing an earlier snapshot', async () => {
  const events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  const snapshots: AgentStatuses[] = []
  const app = createApi(dir, {
    events,
    getAgentStatuses: async () => {
      const snapshot = { codex: { state: 'working', sinceMs: snapshots.length } }
      snapshots.push(snapshot)
      return snapshot
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  async function subscribe() {
    const response = await app.request('/agents/statuses', { headers: { cookie } })
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    expect((await reader.read()).value).toContain(': connected')
    expect((await reader.read()).value).toContain('"state":"working"')
    return reader
  }
  const first = await subscribe()
  const second = await subscribe()
  try {
    const before = snapshots.length
    setCompactionPostponed(dir, 'codex', true)
    events.changed()
    const [a, b] = await Promise.all([first.read(), second.read()])
    expect(snapshots).toHaveLength(before + 1)
    expect(a.value).toBe(b.value)
    expect(a.value).toContain('"compactionPostponed":true')
    expect(snapshots.at(-1)!.codex).not.toHaveProperty('compactionPostponed')
    events.changed()
    await Promise.all([first.read(), second.read()])
    expect(snapshots).toHaveLength(before + 2)
  } finally {
    await first.cancel()
    await second.cancel()
  }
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
  for (const invalid of [
    { name: ' ' },
    { worktreeId: '/tmp' },
    { provider: 'other' },
    { permissionMode: 'plan' },
    { provider: 'claude', permissionMode: 'plan' },
    { provider: 'agy', permissionMode: 'plan' },
    { permissionMode: 'unknown' },
    { permissionMode: 'auto' },
    { provider: 'claude', permissionMode: 'edits' },
    { provider: 'agy', permissionMode: 'auto' },
    { provider: 'agy', skillsDisabled: true },
    { skillsDisabled: 'yes' },
    { provider: 'codex', compactionPostponed: 1 },
    { provider: 'claude', compactionPostponed: 'yes' },
  ])
    expect((await post(invalid)).status).toBe(400)
  const a = await (await post({ permissionMode: 'bypass', skillsDisabled: true })).json()
  const b = await (await post({ skillsDisabled: false })).json()
  expect(a).toMatchObject({ provider: 'codex', name: '開発', worktreeId: 'main' })
  expect(a.id).not.toBe(b.id)
  expect(opened).toEqual([a.id, b.id])
  const calls: string[] = []
  const reopened = createApi(dir, {
    getHistory: async (target) => {
      expect(target.cwd).toBe(dir + '/sandbox')
      expect(target.cli).toBe('codex')
      expect(target.permissionMode).toBe(target.id === a.id ? 'bypass' : undefined)
      expect(target.skillsDisabled).toBe(target.id === a.id)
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

test('an agent keeps the remote MCP servers chosen at creation after the registration changes', async () => {
  const demo = { name: 'demo-calc', url: 'http://192.0.2.10:8000/mcp' }
  const other = { name: 'other', url: 'http://192.0.2.10:8001/mcp' }
  const disabled = { name: 'test-only', url: 'http://192.0.2.10:8002/mcp', enabled: false }
  writeRemoteMcp(dir, [demo, other, disabled])
  const opened: Target[] = []
  const app = createApi(dir, {
    open: async (target) => {
      opened.push(target)
      return 't1'
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (input: object) =>
    app.request('/projects/sandbox/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ provider: 'codex', name: '開発', worktreeId: 'main', ...input }),
    })
  for (const remoteMcpNames of [
    'demo-calc',
    ['unknown'],
    ['demo-calc', 'demo-calc'],
    ['test-only'],
  ])
    expect((await post({ remoteMcpNames })).status).toBe(400)
  const chosen = await (await post({ remoteMcpNames: ['demo-calc'] })).json()
  const unchosen = await (await post({ remoteMcpNames: [], remoteMcpServers: [other] })).json()
  expect(opened.map((target) => target.remoteMcpServers)).toEqual([[demo], undefined])
  writeRemoteMcp(dir, [{ ...demo, enabled: false }])
  expect(findTarget(dir, chosen.id)?.remoteMcpServers).toEqual([demo])
  writeRemoteMcp(dir, [])
  expect(findTarget(dir, chosen.id)?.remoteMcpServers).toEqual([demo])
  expect(findTarget(dir, unchosen.id)?.remoteMcpServers).toBeUndefined()
})

test('a request from an active conversation is accepted before the new agent receives it', async () => {
  const delegated: (string | undefined)[][] = []
  const delivery = Promise.withResolvers<void>()
  const messages = new AgentMessages(dir, new HistoryEvents())
  messages.currentSession = async (id) => (id === 'agy' ? undefined : id + '-session')
  messages.delegate = async (sender, recipient, prompt, message, { sourceSession } = {}) => {
    delegated.push([sender, recipient, prompt.id, message, sourceSession])
    await delivery.promise
    return 'sent'
  }
  const app = createApi(dir, { messages, open: async () => 't1' })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (delegation?: object, worktreeId = 'main') =>
    app.request('/projects/sandbox/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ provider: 'codex', name: '開発', worktreeId, delegation }),
    })
  expect((await post({ sourceAgentId: 'claude', promptId: 'unknown' })).status).toBe(400)
  expect((await post({ sourceAgentId: 'unknown', promptId: 'connection-check' })).status).toBe(400)
  expect((await post({ sourceAgentId: 'agy', promptId: 'connection-check' })).status).toBe(409)
  const connectionCheck = { sourceAgentId: 'claude', promptId: 'connection-check' }
  expect((await post({ ...connectionCheck, message: '付けられない' })).status).toBe(400)
  expect((await post(connectionCheck, 'new')).status).toBe(400)
  const review = { sourceAgentId: 'claude', promptId: 'review' }
  for (const message of ['a'.repeat(2001), '\u0007', 1])
    expect((await post({ ...review, message })).status).toBe(400)
  expect(savedAgents(dir)).toHaveLength(3)
  const accepted = await post({ ...review, message: ' 互換性を\r\n重点的に ' })
  expect(accepted.status).toBe(201)
  expect(await accepted.json()).toEqual({ accepted: true })
  await Bun.sleep(1)
  const reviewer = savedAgents(dir).at(-1)!
  expect(savedAgents(dir)).toHaveLength(4)
  expect(reviewer).not.toHaveProperty('delegation')
  expect(reviewer.delegatedFrom).toEqual({ agentId: 'claude', promptName: 'コードレビュー依頼' })
  expect(delegated).toEqual([
    ['claude', reviewer.id, 'review', '互換性を\n重点的に', 'claude-session'],
  ])
  delivery.resolve()
  const undelegated = await (await post()).json()
  expect(undelegated).toMatchObject({ provider: 'codex', name: '開発' })
  expect(undelegated).not.toHaveProperty('delegatedFrom')
  expect(delegated).toHaveLength(1)
})

test('an agent added from a conversation without a request remembers its source', async () => {
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((agent) =>
      agent.id === 'agy' ? { ...agent, projectId: 'other' } : agent,
    ),
  )
  const app = createApi(dir, { open: async () => 't1' })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (sourceAgentId: unknown, worktreeId = 'main') =>
    app.request('/projects/sandbox/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ provider: 'codex', name: '開発', worktreeId, sourceAgentId }),
    })
  for (const sourceAgentId of [1, 'unknown', 'agy'])
    expect((await post(sourceAgentId)).status).toBe(400)
  expect((await post('claude', 'new')).status).toBe(400)
  const added = await post('claude')
  expect(added.status).toBe(201)
  expect((await added.json()).delegatedFrom).toEqual({ agentId: 'claude' })
  const saved = savedAgents(dir).at(-1)!
  expect(saved.delegatedFrom).toEqual({ agentId: 'claude' })
  expect(saved).not.toHaveProperty('sourceAgentId')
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

test('closing with keepIfActive leaves active, unknown and delegating agents', async () => {
  const closed: string[] = []
  const delegating = new Set<string>()
  let state: string | null | undefined
  const close = () =>
    closeAgent(
      dir,
      findTarget(dir, 'codex')!,
      { keepIfActive: true },
      {
        closing: new Set(),
        close: async ({ id }) => {
          closed.push(id)
          return {}
        },
        getAgentStatuses: async (): Promise<AgentStatuses> =>
          state === undefined ? {} : { codex: { state } },
        delegatingAgentIds: () => delegating,
      },
    )
  for (state of ['starting', 'confirm', 'working', 'blocked', 'error', null, undefined])
    expect(await close()).toEqual({ warning: 'active' })
  state = 'done'
  delegating.add('codex')
  expect(await close()).toEqual({ warning: 'active' })
  expect(closed).toEqual([])
  expect(findTarget(dir, 'codex')).toBeDefined()
  delegating.clear()
  expect(await close()).toHaveProperty('projects')
  expect(closed).toEqual(['codex'])
  expect(findTarget(dir, 'codex')).toBeUndefined()
})

test('the close route keeps an agent waiting in the terminal and rejects worktree removal', async () => {
  const closed: string[] = []
  const app = createApi(dir, {
    close: async ({ id }) => {
      closed.push(id)
      return {}
    },
    getAgentStatuses: async () => ({ codex: { state: 'confirm' } }),
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const close = (body: object) =>
    app.request('/agents/codex/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify(body),
    })
  const kept = await close({ keepIfActive: true })
  expect(kept.status).toBe(409)
  expect(await kept.json()).toEqual({ warning: 'active' })
  expect((await close({ keepIfActive: 'yes' })).status).toBe(400)
  expect((await close({ keepIfActive: true, deleteWorktree: dir })).status).toBe(400)
  expect(closed).toEqual([])
})

test('restarting keeps the agent and refuses while it is busy', async () => {
  const app = createApi(dir, {
    restart: async ({ id }) => {
      if (id === 'agy') throw new Error('failed')
      return id === 'codex' ? 'busy' : { address: 't1', resumed: true }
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

test('restarting all agents leaves busy, delegating, stopped and paused ones alone', async () => {
  const saved = await Bun.file(dir + '/agents.json').json()
  const states: Record<string, string> = {
    idle: 'idle',
    done: 'done',
    failing: 'idle',
    startedWorking: 'idle',
    working: 'working',
    blocked: 'blocked',
    confirm: 'confirm',
    delegating: 'idle',
    stopped: 'stopped',
    paused: 'idle',
  }
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify(
      Object.keys(states).map((id) => ({
        ...saved[1],
        id,
        ...(id === 'paused' ? { paused: true } : {}),
      })),
    ),
  )
  using _delegating = spyOn(DelegationReservations.prototype, 'delegatingAgentIds').mockReturnValue(
    new Set(['delegating']),
  )
  const attempted: string[] = []
  const app = createApi(dir, {
    getAgentStatuses: async (agents) =>
      Object.fromEntries(agents.map(({ id }) => [id, { state: states[id]! }])),
    restart: async ({ id }) => {
      attempted.push(id)
      if (id === 'failing') throw new Error('failed')
      return id === 'startedWorking' ? 'busy' : { address: 't1', resumed: true }
    },
  })
  const headers = { cookie: '' }
  const restartAll = () => app.request('/agents/restart', { method: 'POST', headers })
  expect((await restartAll()).status).toBe(401)
  expect(attempted).toEqual([])
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const response = await restartAll()
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    restarted: ['idle', 'done'],
    skipped: ['startedWorking', 'working', 'blocked', 'confirm', 'delegating'],
    failed: ['failing'],
  })
  expect(attempted).toEqual(['idle', 'done', 'failing', 'startedWorking'])
})

test('restarting all agents checks each one again when its turn comes', async () => {
  const states: Record<string, string> = { codex: 'idle', claude: 'idle', agy: 'idle' }
  const attempted: string[] = []
  const app = createApi(dir, {
    getAgentStatuses: async (agents) =>
      Object.fromEntries(agents.map(({ id }) => [id, { state: states[id]! }])),
    restart: async ({ id }) => {
      attempted.push(id)
      states.claude = 'stopped'
      states.agy = 'confirm'
      return { address: 't1', resumed: true }
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const response = await app.request('/agents/restart', { method: 'POST', headers: { cookie } })
  expect(await response.json()).toEqual({ restarted: ['codex'], skipped: ['agy'], failed: [] })
  expect(attempted).toEqual(['codex'])
})

test('restarting all agents is refused while it is already running', async () => {
  const started = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  const attempted: string[] = []
  const app = createApi(dir, {
    getAgentStatuses: async () => ({ claude: { state: 'idle' } }),
    restart: async ({ id }) => {
      attempted.push(id)
      started.resolve()
      await gate.promise
      return { address: 't1', resumed: true }
    },
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const restartAll = () => app.request('/agents/restart', { method: 'POST', headers: { cookie } })
  const first = restartAll()
  await started.promise
  expect((await restartAll()).status).toBe(409)
  gate.resolve()
  expect((await first).status).toBe(200)
  expect(attempted).toEqual(['claude'])
  expect((await restartAll()).status).toBe(200)
})

test('restarting an unused Antigravity conversation forgets it and opens a new one', async () => {
  let resumed = true
  const app = createApi(dir, { restart: async () => ({ address: 't1', resumed }) })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const restart = async () =>
    (await app.request('/agents/agy/restart', { method: 'POST', headers: { cookie } })).status
  const session = crypto.randomUUID()
  saveAgentSession(dir, 'agy', session)
  expect(await restart()).toBe(200)
  expect(readAgentSession(dir, 'agy')).toBe(session)
  resumed = false
  expect(await restart()).toBe(200)
  expect(readAgentSession(dir, 'agy')).toBeUndefined()
})

test('switching compaction saves the setting only when the agent is restarted', async () => {
  let outcome: 'busy' | 'restarted' | 'failed' = 'busy'
  let restarts = 0
  const app = createApi(dir, {
    getAgentStatuses: async () => ({ codex: { state: 'idle' }, claude: { state: 'idle' } }),
    restart: async (_agent, _resume, _dir, updateSettings) => {
      restarts++
      if (outcome === 'busy') return 'busy'
      updateSettings?.()
      if (outcome === 'failed') throw new Error('failed')
      return { address: 't1', resumed: true }
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const change = async (id: string, postponed: unknown) =>
    (
      await app.request('/agents/' + id + '/compaction', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ postponed }),
      })
    ).status
  expect(await change('unknown', true)).toBe(404)
  expect(await change('claude', 'yes')).toBe(400)
  expect(await change('claude', true)).toBe(409)
  expect(findTarget(dir, 'claude')?.compactionPostponed).toBeUndefined()
  outcome = 'restarted'
  expect(await change('claude', true)).toBe(200)
  expect(await change('claude', true)).toBe(200)
  expect(restarts).toBe(2)
  expect(await change('codex', true)).toBe(200)
  expect(findTarget(dir, 'codex')?.compactionPostponed).toBe(true)
  expect(await change('codex', false)).toBe(200)
  expect(findTarget(dir, 'codex')?.compactionPostponed).toBe(false)
  expect(await change('agy', true)).toBe(200)
  expect(findTarget(dir, 'agy')?.compactionPostponed).toBe(true)
  expect(await change('agy', false)).toBe(200)
  expect(findTarget(dir, 'agy')?.compactionPostponed).toBe(false)
  expect(findTarget(dir, 'claude')?.compactionPostponed).toBe(true)
  const response = await app.request('/agents/statuses', { headers })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  await reader.read()
  expect((await reader.read()).value).toBe(
    'data: {"codex":{"state":"idle"},"claude":{"state":"idle","compactionPostponed":true}}\n\n',
  )
  await reader.cancel()
  outcome = 'failed'
  expect(await change('claude', false)).toBe(503)
  expect(findTarget(dir, 'claude')?.compactionPostponed).toBe(false)
})

function unread(id: string) {
  const { model, effort, permissionMode } = findTarget(dir, id) ?? {}
  return { model, effort, permissionMode, modelConfirmed: false, permissionRead: false }
}

test('changing settings saves them only when the agent is restarted', async () => {
  const demo = { name: 'demo', url: 'http://demo.local/mcp' }
  const unregistered = { name: 'unregistered', url: 'http://old.local/mcp' }
  const disabled = { name: 'disabled', url: 'http://disabled.local/mcp' }
  writeRemoteMcp(dir, [demo, { ...disabled, enabled: false }])
  const isolation = { folder: 'work', files: [], returnsChanges: false }
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).map((agent) => ({
      ...agent,
      model: 'saved-model',
      effort: 'low',
      ...(agent.id === 'claude' ? { remoteMcpServers: [unregistered] } : {}),
      ...(agent.id === 'agy' ? { isolation } : {}),
    })),
  )
  let outcome: 'busy' | 'restarted' | 'failed' = 'busy'
  let launched: Target | undefined
  let restarts = 0
  const app = createApi(dir, {
    readCatalog: async () => ({ codex: [], claude: [], agy: [] }),
    getHistory: async () => null,
    restart: async (_agent, _resume, _dir, updateSettings) => {
      restarts++
      if (outcome === 'busy') return 'busy'
      launched = updateSettings?.()
      if (outcome === 'failed') throw new Error('failed')
      return { address: 't1', resumed: true }
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const change = async (id: string, changes: object) =>
    (
      await app.request('/agents/' + id + '/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          model: 'saved-model',
          effort: 'low',
          permissionMode: findTarget(dir, id)?.permissionMode,
          skillsDisabled: false,
          previous: findTarget(dir, id) ?? {},
          shown: unread(id),
          ...changes,
        }),
      })
    ).status
  const servers = (id: string) => findTarget(dir, id)?.remoteMcpServers

  expect(await change('claude', { remoteMcpNames: ['demo'], previous: undefined })).toBe(400)
  expect(await change('unknown', { remoteMcpNames: ['demo'] })).toBe(404)
  expect(await change('agy', { remoteMcpNames: ['demo'] })).toBe(400)
  expect(await change('claude', { model: 'not-offered', remoteMcpNames: [] })).toBe(400)
  for (const remoteMcpNames of [
    undefined,
    'demo',
    [1],
    ['disabled'],
    ['missing'],
    ['demo', 'demo'],
  ])
    expect(await change('claude', { remoteMcpNames })).toBe(400)
  expect(await change('codex', { remoteMcpNames: ['unregistered'] })).toBe(400)
  const kept = { remoteMcpNames: ['unregistered'] }
  for (const permissionMode of ['custom', 'read-only', 'toString', 1])
    expect(await change('claude', { ...kept, permissionMode })).toBe(400)
  expect(await change('claude', { ...kept, skillsDisabled: 'yes' })).toBe(400)
  expect(restarts).toBe(0)

  expect(await change('claude', { remoteMcpNames: ['demo', 'unregistered'] })).toBe(409)
  expect(servers('claude')).toEqual([unregistered])
  outcome = 'restarted'
  expect(await change('claude', { remoteMcpNames: ['demo', 'unregistered'] })).toBe(200)
  expect(servers('claude')).toEqual([demo, unregistered])
  expect(launched).toMatchObject({ id: 'claude', remoteMcpServers: [demo, unregistered] })
  expect(servers('codex')).toBeUndefined()
  expect(await change('claude', { ...kept, permissionMode: 'plan', skillsDisabled: true })).toBe(
    200,
  )
  expect(launched).toMatchObject({ permissionMode: 'plan', skillsDisabled: true })
  expect(findTarget(dir, 'claude')).toMatchObject({ permissionMode: 'plan', skillsDisabled: true })
  const unchangedRestarts = restarts
  expect(await change('claude', { ...kept, skillsDisabled: true })).toBe(200)
  expect(restarts).toBe(unchangedRestarts + 1)
  expect(await change('claude', { remoteMcpNames: [] })).toBe(200)
  expect(servers('claude')).toBeUndefined()
  outcome = 'failed'
  expect(await change('claude', { remoteMcpNames: ['demo'] })).toBe(503)
  expect(servers('claude')).toEqual([demo])
})

test('settings are not applied after the agent changed while the model was checked', async () => {
  const offered = { id: 'new', name: 'New', efforts: ['low'], isDefault: true }
  const catalog = { codex: [offered], claude: [offered], agy: [offered] }
  let codexStatusLine = 'Full Access'
  let checking = Promise.withResolvers<void>()
  let resume = Promise.withResolvers<void>()
  let restarts = 0
  const app = createApi(dir, {
    readCatalog: async () => {
      checking.resolve()
      await resume.promise
      return catalog
    },
    getHistory: async () => ({
      messages: [],
      modelInfo: parseModelInfo('codex', codexStatusLine, {}),
      screenSettings: parseScreenSettings('codex', codexStatusLine),
      threadPrefix: '',
      working: false,
      blocked: false,
    }),
    close: async () => ({}),
    restart: async (_agent, _resume, _dir, updateSettings) => {
      restarts++
      updateSettings?.()
      return { address: 't1', resumed: true }
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const post = (path: string) =>
    app.request(path, { method: 'POST', headers, body: JSON.stringify({ confirmed: '' }) })
  const changeDuring = async (id: string, interruption: () => unknown) => {
    checking = Promise.withResolvers()
    resume = Promise.withResolvers()
    const { model, effort, permissionMode, skillsDisabled, remoteMcpServers } = findTarget(dir, id)!
    const response = app.request('/agents/' + id + '/settings', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        model: 'new',
        effort: 'low',
        permissionMode,
        skillsDisabled: !!skillsDisabled,
        remoteMcpNames: [],
        previous: { model, effort, permissionMode, skillsDisabled, remoteMcpServers },
        shown: { ...unread(id), permissionMode: 'bypass', permissionRead: true },
      }),
    })
    await checking.promise
    await interruption()
    resume.resolve()
    return (await response).status
  }

  expect(await changeDuring('codex', () => (codexStatusLine = 'Read Only'))).toBe(409)
  codexStatusLine = 'Full Access'
  expect(await changeDuring('codex', () => post('/agents/codex/pause'))).toBe(409)
  expect(findTarget(dir, 'codex')).toMatchObject({ paused: true })
  expect(findTarget(dir, 'codex')?.model).not.toBe('new')
  expect(await changeDuring('agy', () => post('/agents/agy/close'))).toBe(404)
  const remoteMcpServers = [{ name: 'demo', url: 'http://demo.local/mcp' }]
  expect(await changeDuring('claude', () => updateAgent(dir, 'claude', { remoteMcpServers }))).toBe(
    409,
  )
  expect(findTarget(dir, 'claude')?.remoteMcpServers).toEqual(remoteMcpServers)
  for (const changes of [{ permissionMode: 'ask' }, { skillsDisabled: true }] as const) {
    expect(await changeDuring('claude', () => updateAgent(dir, 'claude', changes))).toBe(409)
    expect(findTarget(dir, 'claude')).toMatchObject(changes)
  }
  expect(await changeDuring('claude', () => (codexStatusLine = 'Ask for approval'))).toBe(409)
  codexStatusLine = 'Full Access'
  expect(restarts).toBe(0)
  expect(await changeDuring('claude', () => {})).toBe(200)
  expect(findTarget(dir, 'claude')).toMatchObject({ model: 'new', effort: 'low' })
})

test('settings that cannot be applied or saved do not launch the agent', async () => {
  writeRemoteMcp(dir, [{ name: 'demo', url: 'http://demo.local/mcp' }])
  let launched = false
  const app = createApi(dir, {
    readCatalog: async () => ({ codex: [], claude: [], agy: [] }),
    getHistory: async () => null,
    restart: async (agent, _resume, _dir, updateSettings) => {
      removeAgent(dir, agent.id)
      updateSettings?.()
      launched = true
      return { address: 't1', resumed: true }
    },
  })
  const headers = { 'Content-Type': 'application/json', cookie: '' }
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const unsupported = await app.request('/agents/agy/settings', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ skillsDisabled: true, remoteMcpNames: [], previous: {}, shown: {} }),
  })
  expect(unsupported.status).toBe(400)
  const response = await app.request('/agents/claude/settings', {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      skillsDisabled: false,
      remoteMcpNames: ['demo'],
      previous: {},
      shown: unread('claude'),
    }),
  })
  expect(response.status).toBe(503)
  expect(launched).toBe(false)
})

test('an open conversation stream follows a compaction change', async () => {
  const events = new HistoryEvents(() =>
    Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' }),
  )
  const read: (boolean | undefined)[] = []
  let reading = Promise.withResolvers<void>()
  const app = createApi(dir, {
    events,
    getHistory: async ({ compactionPostponed }) => {
      read.push(compactionPostponed)
      reading.resolve()
      return null
    },
  })
  const response = await authorized(app, '/conversation/events?agentId=claude')
  const reader = response.body!.getReader()
  try {
    await reading.promise
    reading = Promise.withResolvers()
    setCompactionPostponed(dir, 'claude', true)
    events.changed()
    await reading.promise
    expect(read).toEqual([undefined, true])
  } finally {
    await reader.cancel()
  }
})

test('starting a stopped agent opens its terminal and reports missing agents or failures', async () => {
  const opened: { id: string; dir?: string }[] = []
  const app = createApi(dir, {
    open: async ({ id }, _resumed, stateDir) => {
      opened.push({ id, dir: stateDir })
      if (id === 'agy') throw new Error('failed')
      return 't1'
    },
  })
  const headers = { cookie: '' }
  const start = async (id: string) =>
    (await app.request('/agents/' + id + '/start', { method: 'POST', headers })).status
  expect(await start('claude')).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  expect(await start('unknown')).toBe(404)
  expect(await start('agy')).toBe(503)
  expect(await start('claude')).toBe(200)
  expect(opened).toEqual([
    { id: 'agy', dir },
    { id: 'claude', dir },
  ])
})

test('pausing keeps files and history and blocks terminal access and sends until start succeeds', async () => {
  const session = crypto.randomUUID()
  saveAgentSession(dir, 'codex', session)
  await Bun.write(dir + '/sandbox/readme.txt', 'hello')
  const app = createApi(dir, {
    close: async ({ id }) => (id === 'claude' ? { warning: 'working' } : {}),
    open: async () => {
      throw new Error('offline')
    },
    getHistory: async () => 'stopped',
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const request = (path: string, method = 'POST') =>
    app.request(path, { method, headers: { cookie } })
  expect((await request('/agents/claude/pause')).status).toBe(409)
  expect(findTarget(dir, 'claude')?.paused).toBeUndefined()
  expect((await request('/agents/codex/pause')).status).toBe(200)
  expect(readAgentSession(dir, 'codex')).toBe(session)
  expect((await request('/conversation/history?agentId=codex', 'GET')).status).toBe(200)
  expect(
    await (await request('/conversation/workspace-tree?agentId=codex', 'GET')).text(),
  ).toContain('readme.txt')
  expect((await request('/terminal?agentId=codex', 'GET')).status).toBe(409)
  expect((await request('/conversation/send?agentId=codex')).status).toBe(409)
  expect((await request('/agents/codex/restart')).status).toBe(409)
  expect((await request('/agents/codex/start')).status).toBe(503)
  expect(findTarget(dir, 'codex')?.paused).toBe(true)
  const reopened = createApi(dir, { open: async () => 't1' })
  expect(
    (await reopened.request('/agents/codex/start', { method: 'POST', headers: { cookie } })).status,
  ).toBe(200)
  expect(findTarget(dir, 'codex')?.paused).toBeUndefined()
  expect(readAgentSession(dir, 'codex')).toBe(session)
})

test('paused agents keep their startup state and pending delegation trigger', async () => {
  const app = createApi(dir, {
    close: async () => ({}),
    getAgentStatuses: async () => ({ codex: { state: 'starting', waitingTrigger: 'pullRequest' } }),
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const headers = { cookie }
  expect((await app.request('/agents/codex/pause', { method: 'POST', headers })).status).toBe(200)
  const response = await app.request('/agents/statuses', { headers })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  await reader.read()
  const data = (await reader.read()).value!
  await reader.cancel()
  expect(JSON.parse(data.slice(6)).codex).toEqual({
    state: 'starting',
    waitingTrigger: 'pullRequest',
    paused: true,
  })
})
