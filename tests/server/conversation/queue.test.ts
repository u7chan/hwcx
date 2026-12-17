import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import type { Message } from '../../../src/server/conversation/history'
import { messageForm, seedProject, submit } from '../../helpers'

let dir: string
beforeAll(async () => {
  dir = await mkdtemp(tmpdir() + '/hwcx-queue-')
  await seedProject(dir)
})
afterAll(() => rm(dir, { recursive: true }))

const threadPrefix = '11111111-1111-4111-8111-111111111111'

async function openConversation(pin: 'register' | 'login') {
  const state = {
    interrupts: 0,
    failInterrupt: false,
    messages: [] as Message[],
    working: true,
    returnedTexts: [] as string[],
  }
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: state.messages,
      modelInfo: null,
      threadPrefix,
      working: state.working,
      blocked: false,
    }),
    send: async () => (state.working ? 'queued' : 'sent'),
    sendNow: async () => {
      state.interrupts++
      if (state.failInterrupt) throw new Error('unconfirmed')
      return true
    },
    stop: async (_agent, _thread, queuedText) => {
      state.returnedTexts.push(queuedText)
      return queuedText === 'unstoppable' ? 'unconfirmed' : { unsent: queuedText }
    },
  })
  const cookie = (await submit(app, pin)).headers.get('set-cookie')!.split(';')[0]!
  return {
    state,
    send: (agentId: string, text: string, autoInterrupt = 'off') =>
      app.request('/conversation/send?agentId=' + agentId, {
        method: 'POST',
        headers: { cookie },
        body: messageForm({ text, autoInterrupt, threadPrefix }),
      }),
    sendNow: async (agentId: string, expected = threadPrefix) => {
      const response = await app.request('/conversation/history?agentId=' + agentId, {
        headers: { cookie },
      })
      const { queued } = (await response.json()) as { queued: Message[] }
      const timestampMs = queued.at(-1)!.timestampMs
      return () =>
        app.request('/conversation/send-now?agentId=' + agentId, {
          method: 'POST',
          headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadPrefix: expected, timestampMs }),
        })
    },
    stop: async (agentId: string) =>
      (
        await app.request('/conversation/stop?agentId=' + agentId, {
          method: 'POST',
          headers: { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadPrefix }),
        })
      ).json(),
    queued: async (agentId: string) => {
      const response = await app.request('/conversation/history?agentId=' + agentId, {
        headers: { cookie },
      })
      const { queued } = (await response.json()) as { queued?: Message[] }
      return queued?.map((message) => message.text)
    },
  }
}

test('a message sent mid-turn waits until the CLI records it', async () => {
  const { state, send, queued } = await openConversation('register')
  state.messages = [{ role: 'user', text: 'second', timestampMs: Date.now() - 60000 }]
  expect((await send('claude', 'first')).status).toBe(200)
  expect((await send('claude', 'second')).status).toBe(200)
  expect(await queued('claude')).toEqual(['first', 'second'])
  expect(await queued('codex')).toBeUndefined()
  state.messages.push({ role: 'user', text: 'first', timestampMs: Date.now() })
  expect(await queued('claude')).toEqual(['second'])
  state.messages.push({ role: 'user', text: 'second', timestampMs: Date.now() })
  expect(await queued('claude')).toBeUndefined()
})

test('messages that Antigravity merges into one turn all stop waiting', async () => {
  const { state, send, queued } = await openConversation('login')
  await send('agy', 'first\nline')
  await send('agy', 'second')
  state.messages = [{ role: 'user', text: 'first\nline\nsecond', timestampMs: Date.now() }]
  expect(await queued('agy')).toBeUndefined()
})

test('a shell command stops waiting once the user command is recorded', async () => {
  const { state, send, queued } = await openConversation('login')
  await send('codex', '! echo one\necho two')
  const command = { role: 'command' as const, text: 'echo one\necho two', timestampMs: Date.now() }
  state.messages = [{ ...command, ranBy: 'agent' }]
  expect(await queued('codex')).toEqual(['! echo one\necho two'])
  state.messages = [{ ...command, ranBy: 'user' }]
  expect(await queued('codex')).toBeUndefined()
})

test('nothing waits once the turn has ended', async () => {
  const { state, send, queued } = await openConversation('login')
  await send('codex', 'first')
  state.working = false
  expect(await queued('codex')).toBeUndefined()
  await send('codex', 'second')
  state.working = true
  expect(await queued('codex')).toBeUndefined()
})

test('stopping Antigravity hands back the messages it did not read', async () => {
  const { state, send, stop, queued } = await openConversation('login')
  await send('agy', 'first')
  await send('agy', 'second')
  expect(await stop('agy')).toEqual({ ok: true, unsent: 'first\nsecond' })
  expect(await queued('agy')).toBeUndefined()
  expect(await stop('agy')).toEqual({ ok: true })
  await send('claude', 'first')
  expect(await stop('claude')).toEqual({ ok: true })
  expect(state.returnedTexts).toEqual(['first\nsecond', '', ''])
})

test('an unconfirmed stop keeps the waiting messages', async () => {
  const { send, stop, queued } = await openConversation('login')
  await send('agy', 'unstoppable')
  expect(await stop('agy')).toHaveProperty('error')
  expect(await queued('agy')).toEqual(['unstoppable'])
})

test('only a pending Claude queue in the same thread can interrupt work', async () => {
  const { state, send, sendNow } = await openConversation('login')
  await send('codex', 'wait')
  const other = await sendNow('codex')
  expect((await other()).status).toBe(400)
  await send('claude', 'pause')
  const stale = await sendNow('claude', 'other')
  expect((await stale()).status).toBe(409)
  const interrupt = await sendNow('claude')
  expect((await interrupt()).status).toBe(200)
  state.messages.push({ role: 'user', text: 'pause', timestampMs: Date.now() })
  expect((await interrupt()).status).toBe(409)
  expect(state.interrupts).toBe(1)
})

test('auto interrupt applies only to queued Claude and Antigravity messages', async () => {
  const { state, send, queued } = await openConversation('login')
  await send('codex', 'one', 'on')
  await send('claude', 'two')
  expect(state.interrupts).toBe(0)
  const sent = await send('claude', 'three', 'on')
  expect(await sent.json()).toMatchObject({ retryAtMs: null })
  expect(state.interrupts).toBe(1)
  await send('agy', 'four', 'on')
  expect(state.interrupts).toBe(2)
  expect(await queued('agy')).toBeUndefined()
  state.working = false
  await send('agy', 'five', 'on')
  expect(state.interrupts).toBe(2)
})

test('manual Antigravity interrupt consumes the queue only once', async () => {
  const { state, send, sendNow } = await openConversation('login')
  await send('agy', 'first')
  await send('agy', 'second')
  const interrupt = await sendNow('agy')
  expect((await interrupt()).status).toBe(200)
  expect((await interrupt()).status).toBe(409)
  expect(state.interrupts).toBe(1)
})

test('an unconfirmed interrupt warns without treating the queued message as unsent', async () => {
  const { state, send, queued } = await openConversation('login')
  state.failInterrupt = true
  const response = await send('agy', 'wait', 'on')
  expect(await response.json()).toMatchObject({
    ok: true,
    retryAtMs: expect.any(Number),
    warning: expect.any(String),
  })
  expect(await queued('agy')).toEqual(['wait'])
})
