import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, jest, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { HistoryEvents, rereadWhileWorkingMs } from '../../../src/server/conversation/events'
import { startupMs } from '../../../src/server/terminal/terminal'
import { authorized, createSandbox, messageForm, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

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

test('a working conversation is read again without a terminal event until it stops working', async () => {
  jest.useFakeTimers()
  let reads = 0
  let text = 'first'
  let working = true
  const app = createApi(dir, {
    events: new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' })),
    getHistory: async () => {
      reads++
      return {
        messages: [{ role: 'user', text, timestampMs: null }],
        modelInfo: null,
        threadPrefix: 'active',
        working,
        blocked: false,
      }
    },
  })
  const response = await authorized(app, '/conversation/events?agentId=codex')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  try {
    expect((await reader.read()).value).toContain(': connected')
    expect((await reader.read()).value).toContain('first')
    text = 'second'
    working = false
    jest.advanceTimersByTime(rereadWhileWorkingMs)
    expect((await reader.read()).value).toContain('second')
    expect(reads).toBe(2)
    jest.advanceTimersByTime(rereadWhileWorkingMs * 3)
    expect(reads).toBe(2)
  } finally {
    jest.useRealTimers()
    await reader.cancel()
  }
})

test('stopping a watcher drops refreshes queued behind an unfinished read', async () => {
  const events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  const pending = Promise.withResolvers<void>()
  let reads = 0
  const stop = events.watchInBackground(
    async () => {
      reads++
      await pending.promise
    },
    () => {},
  )
  jest.useFakeTimers()
  try {
    events.changed()
    jest.advanceTimersByTime(1000)
  } finally {
    jest.useRealTimers()
    stop()
    pending.resolve()
  }
  await Bun.sleep(0)
  expect(reads).toBe(1)
})

test('a late error from a stopped watcher does not close the next subscription', async () => {
  const sources: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>[] = []
  const events = new HistoryEvents(() => ({
    stdout: new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        sources.push(controller)
      },
    }),
    kill() {},
  }))
  const closed: string[] = []
  const watch = (name: string) =>
    events.watchInBackground(
      async () => {},
      () => closed.push(name),
    )
  const first = watch('first')
  first()
  const second = watch('second')
  try {
    sources[0].error(new Error('old watcher stopped'))
    await Bun.sleep(0)
    expect(closed).toEqual([])
    sources[1].close()
    await Bun.sleep(0)
    expect(closed).toEqual(['second'])
  } finally {
    second()
  }
})

test('a watcher keeps reading after one read fails', async () => {
  const events = new HistoryEvents(() => Bun.spawn(['cat'], { stdin: 'pipe', stdout: 'pipe' }))
  let reads = 0
  const secondRead = Promise.withResolvers<void>()
  const stop = events.watchInBackground(
    async () => {
      if (++reads === 1) throw new Error('unreadable')
      secondRead.resolve()
    },
    () => {},
  )
  try {
    await Bun.sleep(0)
    events.changed()
    await secondRead.promise
    expect(reads).toBe(2)
  } finally {
    stop()
  }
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
    expect(revised.messages).toEqual([
      { id: 'assistant-1', role: 'assistant', text, timestampMs: null },
    ])
    threadPrefix = 'b'
    events.changed()
    const reset = await read()
    expect(reset.keep).toBe(0)
    expect(reset.messages).toHaveLength(2)
  } finally {
    await reader.cancel()
  }
})
