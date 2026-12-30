import { AgentMessages } from '../../../src/server/messaging/messages'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { authorized, createSandbox, messageForm, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('conversation history requires a session and returns ordered messages', async () => {
  const messages = [
    { id: 'first', role: 'user', text: 'first', timestampMs: 1700000000000 },
    {
      id: 'second',
      role: 'assistant',
      text: 'second',
      timestampMs: 1700000003000,
      durationMs: 3000,
    },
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
    delegationReservations: [],
    before: null,
    olderVersion: expect.any(String),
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
    delegationReservations: [],
    before: null,
    olderVersion: expect.any(String),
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
    delegationReservations: [],
    before: null,
    olderVersion: expect.any(String),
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
      tuiNotice: `TUIで${name}を開き、確認を済ませてください`,
      stopped: false,
      switchable: false,
    })
  })

  test(`${name} asks the user to start it from TUI when its terminal is not running`, async () => {
    const app = createApi(dir, { getHistory: async () => 'stopped' as const })
    const response = await authorized(app, '/conversation/history?agentId=' + cli)
    expect(await response.json()).toEqual({
      tuiNotice: `TUIで${name}を起動してください`,
      stopped: true,
      switchable: false,
    })
  })
}

test('Antigravity lets the GUI start a conversation when none is open', async () => {
  const app = createApi(dir, { getHistory: async () => null })
  const response = await authorized(app, '/conversation/history?agentId=agy')
  expect(await response.json()).toEqual({
    tuiNotice: 'TUIでAntigravityを開き、確認を済ませてください',
    stopped: false,
    switchable: true,
  })
})

test('a folder trust prompt is shown with the folder to trust', async () => {
  const app = createApi(dir, { getHistory: async () => 'trust' as const })
  const response = await authorized(app, '/conversation/history?agentId=claude')
  expect(await response.json()).toEqual({
    tuiNotice: 'このフォルダーを信頼するかClaude Codeが確認しています',
    stopped: false,
    switchable: false,
    trustFolder: dir + '/sandbox',
  })
})

test('a repository trust prompt from a worktree is shown with the main repository', async () => {
  const root = dir + '/sandbox'
  const linked = dir + '/linked'
  await Bun.$`git -C ${root} -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m init`
  await Bun.$`git -C ${root} worktree add -q -b feat/test ${linked}`
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([
      {
        id: 'claude',
        projectId: 'sandbox',
        provider: 'claude',
        name: 'claude',
        worktreeId: linked,
      },
    ]),
  )
  const app = createApi(dir, { getHistory: async () => 'trustRepository' as const })
  const response = await authorized(app, '/conversation/history?agentId=claude')
  expect(await response.json()).toEqual({
    tuiNotice: 'このリポジトリを信頼するかClaude Codeが確認しています',
    stopped: false,
    switchable: false,
    trustFolder: root,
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

test('conversation history includes only outgoing cards for the resolved thread and pairs queued replies', async () => {
  const sender = 'a'.repeat(24)
  const id = crypto.randomUUID()
  const session = crypto.randomUUID()
  const messages = new AgentMessages(dir, new HistoryEvents())
  const exchange = {
    id,
    kind: 'request' as const,
    sender: 'codex',
    recipient: sender,
    session,
    targetSession: 'other',
    text: 'question',
  }
  messages.exchanges.reserve(exchange)
  messages.exchanges.complete(id, 'request', 1000)
  const otherId = crypto.randomUUID()
  messages.exchanges.reserve({ ...exchange, id: otherId, session: crypto.randomUUID() })
  messages.exchanges.complete(otherId, 'request', 1200)
  const app = createApi(dir, {
    messages,
    getHistory: async () => ({
      messages: [{ role: 'user', text: 'old', timestampMs: 500 }],
      modelInfo: null,
      threadPrefix: session.slice(0, 18),
      sessionId: session,
      working: true,
      blocked: false,
    }),
  })
  messages.exchanges.reserve({
    id,
    kind: 'response',
    sender,
    session: 'other',
    recipient: 'codex',
    targetSession: session,
    text: 'answer',
  })
  messages.exchanges.complete(id, 'response', 2000)
  messages.queues.add('codex', '[hwcx agent hwcx_aaaaaa response ' + id + ']\nanswer', 2000)
  const response = await authorized(app, '/conversation/history?agentId=codex')
  const history = await response.json()
  expect(history.messages).toHaveLength(2)
  expect(history.messages[0]).not.toHaveProperty('exchange')
  expect(history.messages[1].exchange).toEqual({
    direction: 'to',
    peer: sender,
    kind: 'request',
    paired: true,
    id,
  })
  expect(history.queued[0].exchange).toEqual({
    direction: 'from',
    peer: sender,
    kind: 'response',
    paired: true,
    id,
  })
  expect(history.queued[0].text).toBe('answer')
})

test('stopped conversation history preserves saved messages and omits queued drafts', async () => {
  const session = crypto.randomUUID()
  const messages = new AgentMessages(dir, new HistoryEvents())
  messages.queues.add('claude', 'stale queued message', 2000)
  const app = createApi(dir, {
    messages,
    getHistory: async () => ({
      messages: [
        { id: 'sent', role: 'user', text: 'before reboot', timestampMs: 1000 },
        { id: 'reply', role: 'assistant', text: 'saved reply', timestampMs: 1500 },
      ],
      modelInfo: { model: 'Haiku 5.5', id: 'claude-haiku-5-5', effort: 'medium' },
      threadPrefix: session,
      working: false,
      blocked: false,
      stopped: true as const,
    }),
  })
  const response = await authorized(app, '/conversation/history?agentId=claude')
  const history = await response.json()
  expect(history).toEqual({
    messages: [
      { id: 'sent', role: 'user', text: 'before reboot', timestampMs: 1000 },
      { id: 'reply', role: 'assistant', text: 'saved reply', timestampMs: 1500 },
    ],
    modelInfo: { model: 'Haiku 5.5', id: 'claude-haiku-5-5', effort: 'medium' },
    threadPrefix: session,
    working: false,
    blocked: false,
    delegationReservations: [],
    before: null,
    olderVersion: expect.any(String),
    stopped: true,
  })
})
