import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import type { Message } from '../../../src/server/conversation/history'
import { createSandbox, submit } from '../../helpers'

let dir: string
let conversation: { threadPrefix: string; messages: Message[] }
let events: HistoryEvents
let app: ReturnType<typeof createApi>
let headers: { cookie: string }
beforeEach(async () => {
  dir = await createSandbox()
  conversation = { threadPrefix: 'current', messages: turns(0, 12) }
  events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  app = createApi(dir, {
    events,
    getHistory: async () => ({
      ...structuredClone(conversation),
      modelInfo: null,
      working: false,
      blocked: false,
    }),
  })
  const register = await submit(app, 'register')
  headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function turns(from: number, count: number): Message[] {
  return Array.from({ length: count }, (_, turn) =>
    Array.from({ length: 10 }, (_, item): Message => ({
      id: `${from + turn}-${item}`,
      role: item ? 'assistant' : 'user',
      text: `${from + turn}-${item}`,
      timestampMs: null,
    })),
  ).flat()
}

type Update = { keep: number; messages: Message[]; before: string | null; olderVersion: string }

function ids(messages: Message[]) {
  return [messages[0]?.id, messages.at(-1)?.id]
}

async function latestPage(): Promise<Update> {
  return (await app.request('/conversation/history?agentId=claude', { headers })).json()
}

function olderPage(query: Record<string, string>) {
  const search = new URLSearchParams({ agentId: 'claude', conversation: 'current', ...query })
  return app.request('/conversation/history?' + search, { headers })
}

async function connect(range?: { conversation: string; from: string }) {
  const search = new URLSearchParams({ agentId: 'claude', ...range })
  const response = await app.request('/conversation/events?' + search, { headers })
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  await reader.read()
  return {
    next: async (): Promise<Update> =>
      JSON.parse((await reader.read()).value!.slice('data: '.length)),
    close: () => reader.cancel(),
  }
}

test('older pages continue from the latest page to the first item without gaps', async () => {
  const latest = await latestPage()
  expect(ids(latest.messages)).toEqual(['7-0', '11-9'])
  expect(latest.before).toBe('7-0')
  const page = { head: '7-0', version: latest.olderVersion }
  const response = await olderPage({ ...page, before: '7-0' })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const second = await response.json()
  expect(ids(second.messages)).toEqual(['2-0', '6-9'])
  const oldest = await (await olderPage({ ...page, before: second.before })).json()
  expect(ids(oldest.messages)).toEqual(['0-0', '1-9'])
  expect(oldest.before).toBeNull()
})

test('an older page is refused for another conversation, version or boundary', async () => {
  const { olderVersion: version } = await latestPage()
  const valid = { head: '7-0', before: '7-0', version }
  expect((await olderPage(valid)).status).toBe(200)
  expect((await olderPage({ ...valid, conversation: 'other' })).status).toBe(409)
  expect((await olderPage({ ...valid, version: 'other' })).status).toBe(409)
  expect((await olderPage({ ...valid, head: 'missing' })).status).toBe(409)
  expect((await olderPage({ ...valid, before: 'missing' })).status).toBe(409)
  expect((await olderPage({ ...valid, before: '8-0' })).status).toBe(409)
  expect((await olderPage({ before: '7-0' })).status).toBe(400)
  conversation.messages[3]!.text = 'changed'
  expect((await olderPage(valid)).status).toBe(409)
})

test('a connection keeps its first item while turns arrive and reports older changes', async () => {
  const stream = await connect()
  try {
    const first = await stream.next()
    expect(ids(first.messages)).toEqual(['7-0', '11-9'])
    conversation.messages.push(...turns(12, 8))
    events.changed()
    const added = await stream.next()
    expect([added.keep, ...ids(added.messages)]).toEqual([50, '12-0', '19-9'])
    expect(added.olderVersion).toBe(first.olderVersion)
    conversation.messages[0]!.turnEndStatus = 'failed'
    events.changed()
    const older = await stream.next()
    expect([older.keep, older.messages.length]).toEqual([130, 0])
    expect(older.olderVersion).not.toBe(first.olderVersion)
  } finally {
    await stream.close()
  }
})

test('reconnecting restores everything from the oldest shown item, however much arrived', async () => {
  conversation.messages.push(...turns(12, 20))
  const stream = await connect({ conversation: 'current', from: '2-0' })
  try {
    const restored = await stream.next()
    expect(ids(restored.messages)).toEqual(['2-0', '31-9'])
    expect(restored.messages).toHaveLength(300)
    expect(restored.before).toBe('2-0')
  } finally {
    await stream.close()
  }
})

for (const [reason, range] of [
  ['another conversation', { conversation: 'old', from: '2-0' }],
  ['a missing item', { conversation: 'current', from: 'missing' }],
] as const)
  test(`restoring ${reason} streams the latest page of the current conversation`, async () => {
    const stream = await connect(range)
    try {
      const update = await stream.next()
      expect([update.keep, ...ids(update.messages)]).toEqual([0, '7-0', '11-9'])
      conversation.messages.push(...turns(12, 1))
      events.changed()
      expect((await stream.next()).keep).toBe(50)
    } finally {
      await stream.close()
    }
  })

test('a connection moves to the latest page when its first item or conversation is gone', async () => {
  const stream = await connect({ conversation: 'current', from: '2-0' })
  try {
    await stream.next()
    conversation.messages = turns(3, 9)
    events.changed()
    const shortened = await stream.next()
    expect([shortened.keep, ...ids(shortened.messages)]).toEqual([0, '7-0', '11-9'])
    conversation = { threadPrefix: 'next', messages: turns(0, 12) }
    events.changed()
    const switched = await stream.next()
    expect([switched.keep, ...ids(switched.messages)]).toEqual([0, '7-0', '11-9'])
  } finally {
    await stream.close()
  }
})
