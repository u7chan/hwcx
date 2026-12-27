import { expect, test } from 'bun:test'
import { createServer } from '../../src/server/app'
import { websocket, type SocketData } from '../../src/server/terminal/websocket'
import { UpdateStream } from '../../src/server/update-stream'
import { createSandbox } from '../helpers'
import { rmSync } from 'node:fs'

function closeCode(socket: WebSocket) {
  return new Promise<number>((resolve) => {
    socket.onclose = ({ code }) => resolve(code)
  })
}

function serveUpdates(body: ReadableStream<Uint8Array>) {
  return Bun.serve<SocketData>({
    hostname: '127.0.0.1',
    port: 0,
    websocket: websocket(new Set()),
    fetch: (req, server) =>
      server.upgrade(req, { data: new UpdateStream(new Response(body)) })
        ? undefined
        : new Response(null, { status: 426 }),
  })
}

test('each complete event is forwarded once across byte and chunk boundaries', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      const first = encoder.encode('data: {"text":"更新"}\r\n\r')
      for (const byte of first) controller.enqueue(new Uint8Array([byte]))
      controller.enqueue(encoder.encode('\n: keep-alive\n\ndata: 2\n\ndata: 3\n\ndata: unfinished'))
      controller.close()
    },
  })
  using server = serveUpdates(body)
  const socket = new WebSocket(server.url.href.replace('http', 'ws'))
  const received: string[] = []
  socket.onmessage = ({ data }) => received.push(data)
  await closeCode(socket)
  expect(received).toEqual(['{"text":"更新"}', '2', '3'])
})

test('updates reach the browser without keep-alives, and leaving stops the source', async () => {
  const stopped = Promise.withResolvers<void>()
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of [': connected\n\n', 'data: {"text":"更新"}\n\n', ': keep-alive\n\n'])
        controller.enqueue(new TextEncoder().encode(chunk))
      controller.enqueue(new TextEncoder().encode('data: {"text":"次"}\n\n'))
    },
    cancel: () => stopped.resolve(),
  })
  using server = serveUpdates(body)
  const socket = new WebSocket(server.url.href.replace('http', 'ws'))
  const received: unknown[] = []
  await new Promise<void>((resolve) => {
    socket.onmessage = ({ data }) => {
      received.push(JSON.parse(data))
      if (received.length === 2) resolve()
    }
  })
  expect(received).toEqual([{ text: '更新' }, { text: '次' }])
  socket.close()
  await stopped.promise
})

test('update sockets refuse a browser without a session', async () => {
  const dir = await createSandbox()
  try {
    using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
    for (const path of ['/api/agents/statuses', '/api/conversation/events?agentId=codex'])
      expect(await closeCode(new WebSocket(server.url.origin.replace('http', 'ws') + path))).toBe(
        1008,
      )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a broken source closes the browser connection without an unhandled rejection', async () => {
  const body = new ReadableStream({
    start: (controller) => controller.error(new Error('broken source')),
  })
  using server = serveUpdates(body)
  expect(await closeCode(new WebSocket(server.url.href.replace('http', 'ws')))).toBe(1011)
  await Bun.sleep(0)
})
