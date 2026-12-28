import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { maxToolCalls } from '../../../src/shared/access-log'
import type { Agent } from '../../../src/shared/project'
import { isolatedDir } from '../../../src/server/isolation/paths'
import { relayDir, startRelay, stopRelay } from '../../../src/server/isolation/relays'
import {
  forgetRecordedCount,
  readToolLog,
  recordCall,
  recordResult,
  removeExpiredCalls,
} from '../../../src/server/isolation/tool-log'
import { makeGeneratedDir } from '../../../src/server/isolation/generated-files'
import { writeRemoteMcp } from '../../../src/server/mcp/remote-registry'
import { removeAgent, savedAgents } from '../../../src/server/projects/agents'
import { writeSettings } from '../../../src/server/settings'
import { createSandbox } from '../../helpers'

type Rpc = { id?: number; method: string; params?: { name?: string; arguments?: object } }

const id = 'b'.repeat(24)
const dayMs = 86_400_000
const token = 'sk-ant-oat01-' + 'x'.repeat(40)
let dir: string
let url: string
let agent: Agent
let received: Rpc[]
let answer: (call: Rpc) => unknown
let serverName: string
let upstream: { stop: (force: boolean) => unknown }

beforeEach(async () => {
  dir = await createSandbox()
  received = []
  serverName = 'media'
  answer = () => ({ content: [{ type: 'text', text: 'done' }] })
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const message = (await req.json()) as Rpc
      received.push(message)
      const reply = (result: unknown) =>
        Response.json({ jsonrpc: '2.0', id: message.id, ...(result as object) })
      if (message.method === 'initialize')
        return reply({
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: serverName, version: '1' },
          },
        })
      if (message.id === undefined) return new Response(null, { status: 202 })
      if (message.method === 'tools/list')
        return reply({
          result: {
            tools: ['draw', 'speak'].map((name) => ({ name, inputSchema: { type: 'object' } })),
          },
        })
      const result = await answer(message)
      return result instanceof Response ? result : reply({ result })
    },
  })
  upstream = server
  url = `http://127.0.0.1:${server.port}/mcp`
  writeRemoteMcp(dir, [{ name: 'media', url }])
  agent = {
    id,
    name: 'drum-pad',
    provider: 'claude',
    worktreeId: 'main',
    isolation: {
      sourceAgentId: 'claude',
      folder: 'apps/drum-pad',
      shown: [],
      tools: [{ server: 'media', url, tools: ['draw'] }],
    },
  }
  writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...agent, projectId: 'sandbox' }])
  makeGeneratedDir(isolatedDir(dir, id))
  await startRelay(dir, { id, cli: 'claude' })
})

afterEach(async () => {
  setSystemTime()
  await stopRelay(id)
  void upstream.stop(true)
  rmSync(dir, { recursive: true, force: true })
})

function send(message: object, server = 'media') {
  return fetch('http://127.0.0.1/mcp/' + server, {
    method: 'POST',
    unix: relayDir(dir, id) + '/relay.sock',
    headers: { connection: 'close' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
  })
}

async function call(name: string, input: object = {}, server?: string) {
  const text = await (
    await send({ method: 'tools/call', params: { name, arguments: input } }, server)
  ).text()
  return JSON.parse(/^data: (.*)$/m.exec(text)![1]!).result
}

const calls = () => readToolLog(dir, id)?.calls ?? []
const executed = () => received.filter(({ method }) => method === 'tools/call')

test('Only the chosen tools are listed, and other methods are not passed on', async () => {
  const listed = await (await send({ method: 'tools/list' })).json()
  expect(listed.result.tools).toEqual([{ name: 'draw', inputSchema: { type: 'object' } }])
  expect(await (await send({ method: 'initialize', params: {} })).json()).toMatchObject({
    result: { capabilities: { tools: {} } },
  })
  received = []
  expect(await (await send({ method: 'resources/read' })).json()).toMatchObject({
    error: { code: -32601 },
  })
  expect((await send({ method: 'tools/list' }, 'other')).status).toBe(404)
  expect(received).toEqual([])
})

test('A call is executed once and recorded without the text of its result', async () => {
  answer = () => {
    expect(calls()).toMatchObject([{ state: 'running', tool: 'draw' }])
    return { content: [{ type: 'text', text: 'private result' }] }
  }
  expect(await call('draw', { prompt: 'a cat', size: { width: 2 } })).toEqual({
    content: [{ type: 'text', text: 'private result' }],
  })
  expect(executed()).toMatchObject([
    { params: { name: 'draw', arguments: { prompt: 'a cat', size: { width: 2 } } } },
  ])
  expect(calls()).toMatchObject([
    {
      server: 'media',
      state: 'done',
      input: [
        { name: 'prompt', value: 'a cat' },
        { name: 'size', value: '{"width":2}' },
      ],
      output: [{ kind: 'text', size: 14 }],
    },
  ])
  const log = `${dir}/tool-log/${id}.jsonl`
  expect(readFileSync(log, 'utf8')).not.toContain('private result')
  expect(statSync(log).mode & 0o777).toBe(0o600)
})

test('Tools that were not chosen are refused and recorded', async () => {
  expect(await call('speak', { text: 'hi' })).toMatchObject({ isError: true })
  expect(await call('draw', {}, 'hwcx')).toMatchObject({ isError: true })
  expect(executed()).toEqual([])
  expect(calls()).toMatchObject([
    { server: 'hwcx', tool: 'draw', state: 'refused' },
    { server: 'media', tool: 'speak', state: 'refused', input: [{ name: 'text', value: 'hi' }] },
  ])
})

test('Disabling, removing, or replacing the registration stops a running agent at once', async () => {
  for (const servers of [
    [{ name: 'media', url, enabled: false }],
    [],
    [{ name: 'media', url: 'http://127.0.0.1:1/mcp' }],
  ]) {
    writeRemoteMcp(dir, servers)
    expect(await call('draw')).toMatchObject({ isError: true })
    expect(await (await send({ method: 'tools/list' })).json()).toMatchObject({
      result: { tools: [] },
    })
  }
  expect(received).toEqual([])
  expect(calls().map(({ state }) => state)).toEqual(['refused', 'refused', 'refused'])
  writeRemoteMcp(dir, [{ name: 'media', url }])
  expect(await call('draw')).not.toHaveProperty('isError')
})

test('The MCP server of hwcx is not relayed even when it is registered under another name', async () => {
  serverName = 'hwcx'
  expect(await call('draw')).toMatchObject({ isError: true })
  expect(await (await send({ method: 'tools/list' })).json()).toMatchObject({ error: {} })
  expect(received.map(({ method }) => method)).not.toContain('tools/call')
  expect(received.map(({ method }) => method)).not.toContain('tools/list')
  expect(calls()).toMatchObject([{ state: 'failed', reason: 'HWCX の MCP は使えません' }])
})

test('Credentials given to the container never leave through a tool or into the log', async () => {
  for (const input of [{ prompt: `a ${token} b` }, { deep: [{ [token]: 1 }] }])
    expect(await call('draw', input)).toMatchObject({ isError: true })
  await call(token, {}, token)
  expect(received).toEqual([])
  answer = () => ({ isError: true, content: [{ type: 'text', text: `bad ${token} ${token}` }] })
  await call('draw')
  expect(calls().map(({ state }) => state)).toEqual(['failed', 'refused', 'refused', 'refused'])
  expect(readFileSync(`${dir}/tool-log/${id}.jsonl`, 'utf8')).not.toContain('sk-ant')
})

test('Malformed requests and notifications never run a tool', async () => {
  const params = { name: 'draw', arguments: {} }
  const { status } = await fetch('http://127.0.0.1/mcp/media', {
    unix: relayDir(dir, id) + '/relay.sock',
    headers: { connection: 'close' },
  })
  expect(status).toBe(405)
  expect((await send({ jsonrpc: '1.0', method: 'tools/call', params })).status).toBe(400)
  expect((await send({ id: undefined, method: 'tools/call', params })).status).toBe(202)
  for (const input of ['text', ['list']]) {
    const refused = await send({ method: 'tools/call', params: { name: 'draw', arguments: input } })
    expect(await refused.json()).toMatchObject({ error: { code: -32602 } })
  }
  expect(received).toEqual([])
  expect(calls()).toEqual([])
})

test('Only the owner can open the tool socket', () => {
  expect(statSync(isolatedDir(dir, id) + '/tools.sock').mode & 0o777).toBe(0o600)
})

test('A long failure reason is cut in the log', async () => {
  answer = () => ({ isError: true, content: [{ type: 'text', text: 'x'.repeat(600) }] })
  await call('draw')
  expect(calls()).toMatchObject([{ state: 'failed', reason: 'x'.repeat(500) }])
})

test('Long input is cut in the log but passed on in full', async () => {
  const prompt = 'x'.repeat(9000)
  await call('draw', { prompt, style: 'flat' })
  expect(executed()[0]!.params!.arguments).toEqual({ prompt, style: 'flat' })
  const [{ input, omittedInput }] = calls() as [ReturnType<typeof calls>[number]]
  expect(input).toEqual([{ name: 'prompt', value: 'x'.repeat(7994) }])
  expect(omittedInput).toBe(1006 + 9)
})

test('Nothing is executed while the call cannot be recorded', async () => {
  mkdirSync(dir + '/tool-log')
  chmodSync(dir + '/tool-log', 0o500)
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  expect(await call('draw')).toMatchObject({ isError: true })
  expect(received).toEqual([])
  chmodSync(dir + '/tool-log', 0o700)
  errors.mockRestore()
  expect(await call('draw')).not.toHaveProperty('isError')
  expect(calls()).toHaveLength(1)
})

test('Images are saved outside the work folder and replaced by their path', async () => {
  const data = Buffer.from('png bytes').toString('base64')
  answer = () => ({
    content: [
      { type: 'image', data, mimeType: 'image/png' },
      { type: 'audio', data, mimeType: '../../evil' },
      { type: 'resource', resource: { uri: 'x', blob: data, mimeType: 'application/pdf' } },
    ],
  })
  const { content } = await call('draw')
  const [{ id: callId, output }] = calls() as [ReturnType<typeof calls>[number]]
  expect(content[0].text).toContain(`/generated/${callId}.png`)
  expect(JSON.stringify(content)).not.toContain(data)
  const folder = isolatedDir(dir, id) + '/generated'
  expect(readdirSync(folder).sort()).toEqual(
    [`${callId}.png`, `${callId}-2.bin`, `${callId}-3.pdf`].sort(),
  )
  expect(readFileSync(`${folder}/${callId}.png`, 'utf8')).toBe('png bytes')
  expect(output.map(({ kind, size }) => [kind, size])).toEqual([
    ['image', 9],
    ['audio', 9],
    ['file', 9],
  ])
})

test('A lost reply is recorded as unknown, because the tool may have run', async () => {
  answer = () => new Response('', { status: 502 })
  expect(await call('draw')).toMatchObject({ isError: true })
  answer = () => Response.json({ jsonrpc: '2.0', id: 2, error: { code: 1, message: 'No credit' } })
  expect(await call('draw')).toMatchObject({ isError: true })
  answer = () => new Response('', { status: 404 })
  expect(await call('draw')).toMatchObject({ isError: true })
  void upstream.stop(true)
  expect(await call('draw')).toMatchObject({ isError: true })
  expect(calls()).toMatchObject([
    { state: 'failed', reason: 'MCP サーバーに接続できませんでした' },
    { state: 'failed', reason: 'MCP サーバーが HTTP 404 を返しました' },
    { state: 'failed', reason: 'No credit' },
    { state: 'unknown' },
  ])
})

test('An agent that ends during a call keeps its log but leaves no files behind', async () => {
  let finish = () => {}
  answer = () =>
    new Promise((resolve) => {
      const data = Buffer.from('late').toString('base64')
      finish = () => resolve({ content: [{ type: 'image', data, mimeType: 'image/png' }] })
    })
  const pending = call('draw').catch(() => 'closed')
  while (!executed().length) await Bun.sleep(5)
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  await stopRelay(id)
  removeAgent(dir, id)
  finish()
  await pending
  while (calls()[0]!.state === 'running') await Bun.sleep(5)
  errors.mockRestore()
  expect(calls()).toMatchObject([{ state: 'failed', tool: 'draw' }])
  expect(existsSync(isolatedDir(dir, id))).toBe(false)
})

test('Tools keep working each time the relay is opened again', async () => {
  for (let i = 0; i < 20; i++) {
    await stopRelay(id)
    await startRelay(dir, { id, cli: 'claude' })
    if (i % 2) await Bun.sleep(5)
    expect(await call('draw')).not.toHaveProperty('isError')
  }
  expect(calls()).toHaveLength(20)
})

test('A call without a recorded result is shown as unknown', () => {
  const callId = recordCall(dir, agent, { server: 'media', tool: 'draw', input: {} })!
  expect(calls()).toMatchObject([{ state: 'running' }])
  const log = `${dir}/tool-log/${id}.jsonl`
  chmodSync(log, 0o400)
  expect(() => recordResult(dir, id, callId, { state: 'done', output: [] })).toThrow()
  chmodSync(log, 0o600)
  expect(calls()).toMatchObject([{ state: 'unknown' }])
})

test('Calls beyond the limit are refused without being executed or recorded', async () => {
  for (let i = 0; i < maxToolCalls; i++)
    recordCall(dir, agent, { server: 'media', tool: 'draw', input: {}, refusedBecause: 'x' })
  expect(await call('draw')).toMatchObject({ isError: true })
  expect(received).toEqual([])
  expect(calls()).toHaveLength(maxToolCalls)
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  for (const blocked of [dir + '/tool-log', `${dir}/tool-log/${id}.jsonl`]) {
    const { mode } = statSync(blocked)
    forgetRecordedCount(dir, id)
    chmodSync(blocked, 0)
    expect(await call('draw')).toMatchObject({ isError: true })
    expect(() => readToolLog(dir, id)).toThrow('EACCES')
    chmodSync(blocked, mode)
    expect(await call('draw')).toMatchObject({ isError: true })
  }
  errors.mockRestore()
  expect(received).toEqual([])
  expect(calls()).toHaveLength(maxToolCalls)
  setSystemTime(Date.now() + 91 * dayMs)
  removeExpiredCalls(dir)
  expect(await call('draw')).not.toHaveProperty('isError')
})

test('Clearing out old calls survives an unreadable folder and removes leftovers', async () => {
  await call('draw')
  const leftover = `${dir}/tool-log/${id}.jsonl.tmp`
  await Bun.write(leftover, 'cut off')
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  chmodSync(dir + '/tool-log', 0)
  expect(() => removeExpiredCalls(dir)).not.toThrow()
  expect(await call('draw')).toMatchObject({ isError: true })
  chmodSync(dir + '/tool-log', 0o700)
  errors.mockRestore()
  removeExpiredCalls(dir)
  expect(existsSync(leftover)).toBe(false)
  expect(calls()).toHaveLength(1)
})

test('Expired calls are removed one by one, and damaged lines do not hide the others', async () => {
  await call('draw', { prompt: 'first' })
  setSystemTime(Date.now() + 60 * dayMs)
  await call('draw', { prompt: 'second' })
  const log = `${dir}/tool-log/${id}.jsonl`
  await Bun.write(log, readFileSync(log, 'utf8') + '\n{"call":{"id"')
  forgetRecordedCount(dir, id)
  setSystemTime(Date.now() + 40 * dayMs)
  expect(calls()).toMatchObject([{ input: [{ value: 'second' }], state: 'done' }])
  expect(readFileSync(log, 'utf8')).toContain('first')
  removeExpiredCalls(dir)
  expect(readFileSync(log, 'utf8')).not.toContain('first')
  expect(calls()).toMatchObject([{ input: [{ value: 'second' }], state: 'done' }])
  expect(readToolLog(dir, id)).toMatchObject({ name: 'drum-pad', folder: 'apps/drum-pad' })
  setSystemTime(Date.now() + 60 * dayMs)
  removeExpiredCalls(dir)
  expect(existsSync(log)).toBe(false)
})
