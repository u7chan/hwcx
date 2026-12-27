import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { updateAgent } from '../../../src/server/projects/agents'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { MessageQueues } from '../../../src/server/conversation/queue'
import { ScheduledMessages } from '../../../src/server/conversation/scheduled'
import type { sendMessage } from '../../../src/server/terminal/messages'
import { createSandbox, submit } from '../../helpers'

const threadPrefix = '11111111-1111-4111-8111-111111111111'
const minuteMs = 60_000

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

type SendResult = Awaited<ReturnType<typeof sendMessage>>

function scheduler(result: SendResult = 'sent') {
  const sent: { text: string; expected: string | undefined; agentId: string }[] = []
  const queues = new MessageQueues()
  const scheduled = new ScheduledMessages(
    dir,
    new HistoryEvents(),
    queues,
    async (text, _events, expected, agent) => {
      sent.push({ text, expected, agentId: agent.id })
      return result
    },
  )
  return { scheduled, sent, queues }
}

test('a due message is sent to the conversation it was scheduled in', async () => {
  const { scheduled, sent } = scheduler()
  const dueAtMs = Date.now() + minuteMs
  scheduled.add('claude', '/tmp を見て', threadPrefix, dueAtMs)
  await scheduled.fireDue(dueAtMs - 1)
  expect(sent).toEqual([])
  await scheduled.fireDue(dueAtMs)
  expect(sent).toEqual([{ text: ' /tmp を見て', expected: threadPrefix, agentId: 'claude' }])
  expect(scheduled.view('claude')).toBeUndefined()
})

test('a message due while the agent is working waits in the queue', async () => {
  const { scheduled, queues } = scheduler('queued')
  scheduled.add('codex', 'next', threadPrefix, Date.now())
  await scheduled.fireDue()
  expect(queues.joinedText('codex')).toBe('next')
  expect(scheduled.view('codex')).toBeUndefined()
})

test('a message that cannot be sent stays with the reason until it is taken back', async () => {
  const { scheduled, sent } = scheduler('changed')
  const dueAtMs = Date.now()
  scheduled.add('claude', 'hello', threadPrefix, dueAtMs)
  await scheduled.fireDue()
  await scheduled.fireDue()
  expect(sent).toHaveLength(1)
  expect(scheduled.view('claude')).toEqual({
    text: 'hello',
    dueAtMs,
    failure: '会話が切り替わっていたため送信しませんでした',
  })
  expect(scheduled.cancel('claude')).toBe('hello')
  expect(scheduled.cancel('claude')).toBe('missing')
})

test('a schedule for a removed agent is dropped without sending', async () => {
  const { scheduled, sent } = scheduler()
  scheduled.add('removed', 'hello', threadPrefix, Date.now())
  await scheduled.fireDue()
  expect(sent).toEqual([])
  expect(scheduled.view('removed')).toBeUndefined()
})

test('schedules survive a restart and allow one per agent', async () => {
  const dueAtMs = Date.now() + minuteMs
  expect(scheduler().scheduled.add('claude', 'first', threadPrefix, dueAtMs)).toBe(true)
  const { scheduled } = scheduler()
  expect(scheduled.add('claude', 'second', threadPrefix, dueAtMs)).toBe(false)
  expect(scheduled.view('claude')).toEqual({ text: 'first', dueAtMs })
})

test('a schedule cannot be taken back while it is being sent', async () => {
  let finish = (_result: SendResult) => {}
  const scheduled = new ScheduledMessages(
    dir,
    new HistoryEvents(),
    new MessageQueues(),
    () => new Promise((resolve) => (finish = resolve)),
  )
  scheduled.add('claude', 'hello', threadPrefix, Date.now())
  const firing = scheduled.fireDue()
  expect(scheduled.cancel('claude')).toBe('firing')
  finish('sent')
  await firing
  expect(scheduled.cancel('claude')).toBe('missing')
})

test('the scheduling API accepts plain text within a day and shows it in the history', async () => {
  const app = createApi(dir, {
    getHistory: async () => ({
      messages: [],
      modelInfo: null,
      threadPrefix,
      working: false,
      blocked: false,
    }),
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const headers = { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' }
  const schedule = (agentId: string, body: Record<string, unknown>) =>
    app.request('/conversation/scheduled?agentId=' + agentId, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text: 'hello',
        threadPrefix,
        dueAtMs: Date.now() + minuteMs,
        ...body,
      }),
    })
  const history = async (agentId: string) =>
    (
      (await (
        await app.request('/conversation/history?agentId=' + agentId, { headers: { cookie } })
      ).json()) as { scheduled?: unknown }
    ).scheduled
  for (const body of [
    { text: ' ' },
    { text: '\x1b[A' },
    { threadPrefix: '' },
    { dueAtMs: Date.now() - minuteMs },
    { dueAtMs: Date.now() + 25 * 60 * minuteMs },
    { text: '/compact' },
    { text: '!ls' },
  ])
    expect((await schedule('claude', body)).status).toBe(400)
  expect((await schedule('agy', { text: '!ls' })).status).toBe(200)
  const dueAtMs = Date.now() + minuteMs
  expect((await schedule('claude', { text: 'a\r\nb', dueAtMs })).status).toBe(200)
  expect((await schedule('claude', {})).status).toBe(409)
  expect(await history('claude')).toEqual({ text: 'a\nb', dueAtMs })
  updateAgent(dir, 'claude', { paused: true })
  const cancel = () =>
    app.request('/conversation/scheduled?agentId=claude', { method: 'DELETE', headers })
  expect(await (await cancel()).json()).toEqual({ text: 'a\nb' })
  expect((await cancel()).status).toBe(404)
  expect(await history('claude')).toBeUndefined()
})
