import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createApi } from '../../../src/server/api'
import { checkRemoteMcp } from '../../../src/server/mcp/remote-check'
import { readRemoteMcp } from '../../../src/server/mcp/remote-registry'
import { submit } from '../../helpers'

type Rpc = { id?: number; method: string; params?: { cursor?: string } }

let dir: string
let servers: { stop: (force: boolean) => unknown }[] = []
beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-remote-mcp-test-')
})
afterEach(() => {
  for (const server of servers) void server.stop(true)
  servers = []
  rmSync(dir, { recursive: true, force: true })
})

function serve(handle: (req: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: handle })
  servers.push(server)
  return `http://127.0.0.1:${server.port}/mcp`
}

const initialized = { protocolVersion: '2025-06-18', capabilities: { tools: {} } }

function eventStream(...chunks: string[]) {
  return new Response(
    new ReadableStream({
      async start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(new TextEncoder().encode(chunk))
          await Bun.sleep(5)
        }
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

test('a JSON server is checked with its session, negotiated version and every tool page', async () => {
  const seen: [string, string | null, string | null][] = []
  const url = serve(async (req) => {
    const session = req.headers.get('mcp-session-id')
    const version = req.headers.get('mcp-protocol-version')
    if (req.method === 'DELETE') {
      seen.push(['DELETE', session, version])
      return new Response()
    }
    const { id, method, params } = (await req.json()) as Rpc
    seen.push([method, session, version])
    if (method === 'initialize')
      return Response.json(
        { jsonrpc: '2.0', id, result: initialized },
        { headers: { 'mcp-session-id': 'session-1' } },
      )
    if (id === undefined) return new Response(null, { status: 202 })
    const result = params?.cursor
      ? { tools: [{ name: 'generate_sound' }] }
      : {
          tools: [{ name: 'generate_image', description: '画像を作る', inputSchema: {} }],
          nextCursor: 'next',
        }
    return Response.json({ jsonrpc: '2.0', id, result })
  })
  expect(await checkRemoteMcp(url)).toEqual({
    ok: true,
    elapsedMs: expect.any(Number),
    tools: [{ name: 'generate_image', description: '画像を作る' }, { name: 'generate_sound' }],
  })
  for (let tries = 0; tries < 50 && seen.length < 5; tries++) await Bun.sleep(10)
  expect(seen).toEqual([
    ['initialize', null, null],
    ['notifications/initialized', 'session-1', '2025-06-18'],
    ['tools/list', 'session-1', '2025-06-18'],
    ['tools/list', 'session-1', '2025-06-18'],
    ['DELETE', 'session-1', '2025-06-18'],
  ])
})

test('an event stream that stays open is read past priming events, notifications and split chunks', async () => {
  const url = serve(async (req) => {
    const { id, method } = (await req.json()) as Rpc
    if (id === undefined) return new Response(null, { status: 202 })
    const result = method === 'initialize' ? initialized : { tools: [{ name: '画像' }] }
    const reply = JSON.stringify({ jsonrpc: '2.0', id, result })
    return eventStream(
      'id: 0\r\ndata:\r\n\r\n',
      'event: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/message"}\r\n\r\n',
      'event: message\r\ndata: ' + reply.slice(0, 20),
      reply.slice(20) + '\r\n\r',
      '\n',
    )
  })
  expect(await checkRemoteMcp(url)).toMatchObject({ ok: true, tools: [{ name: '画像' }] })
})

test('failures tell apart where the check stopped', async () => {
  const closed = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const closedUrl = `http://127.0.0.1:${closed.port}/mcp`
  await closed.stop(true)
  expect(await checkRemoteMcp(closedUrl)).toEqual({ ok: false, reason: 'unreachable' })

  const missing = serve(() => new Response('secret detail', { status: 404 }))
  expect(await checkRemoteMcp(missing)).toEqual({
    ok: false,
    reason: 'not-mcp',
    httpStatus: 404,
  })

  const page = serve(() => new Response('<html></html>'))
  expect(await checkRemoteMcp(page)).toEqual({ ok: false, reason: 'not-mcp' })

  const silent = serve(async () => {
    await Bun.sleep(1000)
    return new Response()
  })
  expect(await checkRemoteMcp(silent, 50)).toEqual({ ok: false, reason: 'timeout' })

  const stalled = serve(() => eventStream('data:\n\n'))
  expect(await checkRemoteMcp(stalled, 100)).toEqual({ ok: false, reason: 'timeout' })

  const brokenTools = serve(async (req) => {
    const { id, method } = (await req.json()) as Rpc
    if (method === 'initialize') return Response.json({ jsonrpc: '2.0', id, result: initialized })
    return Response.json({ jsonrpc: '2.0', id, error: { code: -32603, message: 'secret' } })
  })
  expect(await checkRemoteMcp(brokenTools)).toEqual({ ok: false, reason: 'tools-failed' })
})

test('remote MCP routes require login, keep unreachable servers and reject unsafe entries', async () => {
  const app = createApi(dir)
  expect((await app.request('/remote-mcp')).status).toBe(401)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const url = 'http://127.0.0.1:1/mcp'

  for (const body of [
    null,
    { name: '', url },
    { name: 'has space', url },
    { name: 'a.b', url },
    { name: 'hwcx', url },
    { name: 'image', url: 'ftp://192.0.2.10/mcp' },
    { name: 'image', url: 'not a url' },
    { name: 'image', url: 'http://user:pass@192.0.2.10/mcp' },
    { name: 'image', url: url + '?api_key=x' },
  ])
    expect((await send('POST', '/remote-mcp', body)).status).toBe(400)

  const rejected = await send('POST', '/remote-mcp', { name: 'あ', url: 'a' })
  expect(await rejected.json()).toEqual({
    error: expect.stringMatching(/^名前は.+\nhttp/),
    invalidFields: ['name', 'url'],
  })

  const added = await send('POST', '/remote-mcp', { name: 'image', url, extra: true })
  expect(await added.json()).toEqual({ servers: [{ name: 'image', url, enabled: true }] })
  const duplicate = await send('POST', '/remote-mcp', { name: 'image', url })
  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toMatchObject({ invalidFields: ['name'] })
  expect(await (await send('GET', '/remote-mcp')).json()).toEqual({
    servers: [{ name: 'image', url, enabled: true }],
  })

  expect((await send('PATCH', '/remote-mcp/image', { enabled: 'no' })).status).toBe(400)
  expect((await send('PATCH', '/remote-mcp/other', { enabled: false })).status).toBe(404)
  expect(await (await send('PATCH', '/remote-mcp/image', { enabled: false })).json()).toEqual({
    servers: [{ name: 'image', url, enabled: false }],
  })
  expect(await (await send('PATCH', '/remote-mcp/image', { enabled: true })).json()).toEqual({
    servers: [{ name: 'image', url, enabled: true }],
  })

  expect(await (await send('POST', '/remote-mcp/image/check')).json()).toEqual({
    ok: false,
    reason: 'unreachable',
  })
  expect((await send('POST', '/remote-mcp/other/check')).status).toBe(404)

  expect(await (await send('DELETE', '/remote-mcp/image')).json()).toEqual({ servers: [] })
})

test('remote MCP registrations can be reordered by name and keep their settings', async () => {
  const app = createApi(dir)
  const headers = { 'content-type': 'application/json', cookie: '' }
  const reorder = (order: unknown) =>
    app.request('/remote-mcp/order', { method: 'PUT', headers, body: JSON.stringify(order) })
  expect((await reorder({ ids: [] })).status).toBe(401)
  headers.cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const [a, b, c] = ['a', 'b', 'c'].map((name) => ({
    name,
    url: `http://192.0.2.10:8000/${name}`,
    enabled: name !== 'b',
  }))
  writeFileSync(dir + '/remote-mcp.json', JSON.stringify([a, b, c]))
  expect(await (await reorder({ ids: ['c', 'b', 'a'] })).json()).toEqual({ servers: [c, b, a] })
  for (const ids of [
    ['a', 'b'],
    ['a', 'a', 'b'],
    ['a', 'b', 'c', 'removed'],
  ])
    expect((await reorder({ ids })).status).toBe(409)
  expect((await reorder({})).status).toBe(400)
  expect(readRemoteMcp(dir)).toEqual([c!, b!, a!])
})

test('remote MCP registrations without an enabled flag are treated as enabled', () => {
  writeFileSync(
    dir + '/remote-mcp.json',
    JSON.stringify([
      { name: 'legacy', url: 'http://192.0.2.10:8000/mcp' },
      { name: 'off', url: 'http://192.0.2.10:8001/mcp', enabled: false },
    ]),
  )
  expect(readRemoteMcp(dir)).toEqual([
    { name: 'legacy', url: 'http://192.0.2.10:8000/mcp', enabled: true },
    { name: 'off', url: 'http://192.0.2.10:8001/mcp', enabled: false },
  ])
})
