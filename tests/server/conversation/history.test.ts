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

test('Antigravity lets the GUI start a conversation when none is open', async () => {
  const app = createApi(dir, { getHistory: async () => null })
  const response = await authorized(app, '/conversation/history?agentId=agy')
  expect(await response.json()).toEqual({
    tuiNotice: 'TUIでAntigravityを開き、確認を済ませてください。',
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
