import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { outputVersion, withoutOutputs } from '../../../src/server/conversation/command-output'
import type { Message } from '../../../src/server/conversation/history'
import { createSandbox, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const idle = { working: false, blocked: false }
const working = { working: true, blocked: false }
const prompt: Message = { id: 'prompt', role: 'user', text: 'run', timestampMs: null }
const call: Message = { id: 'call', role: 'command', text: 'ls', ranBy: 'agent', timestampMs: null }
const shell: Message = { ...call, id: 'shell', ranBy: 'user' }

function statusOf(id: string, messages: Message[], activity: Parameters<typeof withoutOutputs>[1]) {
  return withoutOutputs(messages, activity).find((message) => message.id === id)?.outputStatus
}

test('an agent command without a result is running only while its turn is active', () => {
  expect(statusOf('call', [prompt, call], working)).toBe('running')
  expect(statusOf('call', [prompt, call], { working: false, blocked: true })).toBe('running')
  expect(statusOf('call', [prompt, call], idle)).toBe('empty')
  expect(statusOf('call', [prompt, { ...call, turnEndStatus: 'interrupted' }], working)).toBe(
    'empty',
  )
  const next = { ...prompt, id: 'next' }
  expect(statusOf('call', [prompt, call, next], working)).toBe('empty')
  expect(statusOf('call', [prompt, call, { ...next, sentMidTurn: true }], working)).toBe('running')
})

test('a shell command typed by the user runs until its result or a later message arrives', () => {
  expect(statusOf('shell', [shell], idle)).toBe('running')
  expect(statusOf('shell', [shell, prompt], idle)).toBe('empty')
  expect(statusOf('shell', [shell], { ...idle, stopped: true })).toBe('empty')
  expect(statusOf('shell', [{ ...shell, output: '' }], idle)).toBe('empty')
  expect(statusOf('shell', [{ ...shell, output: 'done' }], idle)).toBe('available')
  expect(statusOf('shell', [{ ...shell, outputUnrecorded: true }], idle)).toBe('unrecorded')
  expect(statusOf('shell', [{ ...shell, slashCommand: true }], idle)).toBe('empty')
})

test('output is served only for the current conversation and the current version', async () => {
  let output = 'first'
  const session: { sessionId?: string } = {}
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [prompt, { ...call, output }],
      modelInfo: null,
      threadPrefix: 'active',
      ...session,
      ...idle,
    }),
  })
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const request = (query: object) =>
    app.request(
      '/conversation/output?' + new URLSearchParams({ agentId: 'claude', id: 'call', ...query }),
      { headers },
    )
  const history = await app.request('/conversation/history?agentId=claude', { headers })
  const { messages } = await history.json()
  expect(JSON.stringify(messages)).not.toContain('first')
  const version = messages[1].outputVersion
  const current = { conversation: 'active', version }

  const response = await request(current)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ output: 'first' })
  expect((await app.request('/conversation/output?agentId=claude')).status).toBe(401)
  expect((await request({ conversation: 'active' })).status).toBe(400)
  expect((await request({ ...current, conversation: 'other' })).status).toBe(409)
  expect((await request({ ...current, id: 'missing' })).status).toBe(409)
  expect((await request({ ...current, id: 'prompt' })).status).toBe(409)

  output = 'other'
  expect((await request(current)).status).toBe(409)
  expect((await request({ ...current, version: outputVersion(output) })).status).toBe(200)

  session.sessionId = 'full-session'
  const changed = { version: outputVersion(output) }
  expect((await request({ ...changed, conversation: 'active' })).status).toBe(409)
  expect((await request({ ...changed, conversation: 'full-session' })).status).toBe(200)
})
