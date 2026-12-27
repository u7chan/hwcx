import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { listPreviewPorts, parseListeners, parsePortRange } from '../../../src/server/ports/ports'
import { registerProject, registeredProjectId } from '../../../src/server/projects/registry'
import type { AgentTerminal } from '../../../src/server/terminal/terminal'
import type { PreviewPort } from '../../../src/shared/ports'
import { createSandbox, submit } from '../../helpers'

let dir: string
let spawned: Bun.Subprocess[] = []
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => {
  for (const child of spawned) child.kill('SIGKILL')
  spawned = []
  rmSync(dir, { recursive: true, force: true })
})

function freePort() {
  const server = Bun.serve({ port: 0, fetch: () => new Response() })
  const port = server.port!
  void server.stop(true)
  return port
}

const serveForever = (port: number) =>
  `Bun.serve({ port: ${port}, hostname: '127.0.0.1', fetch: () => new Response('ok') })`

async function signedIn(port: number, terminals: AgentTerminal[] = []) {
  const app = createApi(dir, {
    env: { HWCX_PREVIEW_PORTS: `${port}`, HWCX_PREVIEW_URLS: 'http://192.0.2.10:{port}' },
    getAgentTerminals: async () => terminals,
  })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  return {
    list: async () => {
      const response = await app.request('/ports', { headers: { cookie } })
      return (await response.json()) as {
        range: unknown
        urls: string[]
        ports: PreviewPort[]
        error?: string
      }
    },
    stop: (body: unknown) =>
      app.request('/ports/stop', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  }
}

async function listed(list: () => Promise<{ ports: PreviewPort[] }>) {
  for (let tries = 0; tries < 50; tries++) {
    const { ports } = await list()
    if (ports.length) return ports
    await Bun.sleep(100)
  }
  return []
}

test('the preview range reads a single port or a span and rejects anything else', () => {
  expect(parsePortRange('3100-3109')).toEqual({ first: 3100, last: 3109 })
  expect(parsePortRange(' 3100 ')).toEqual({ first: 3100, last: 3100 })
  for (const value of [undefined, '', '3109-3100', 'all', '3100,3101', '70000'])
    expect(parsePortRange(value)).toBeUndefined()
})

test('preview settings remain available when listener discovery fails', async () => {
  const { list } = await signedIn(3100)
  const originalPath = process.env.PATH
  try {
    process.env.PATH = dir
    expect(await list()).toEqual({
      range: { first: 3100, last: 3100 },
      urls: ['http://192.0.2.10:{port}'],
      ports: [],
      error: expect.any(String),
    })
  } finally {
    process.env.PATH = originalPath
  }
})

test('listeners in the range are read once per process across address families', () => {
  const output = [
    'LISTEN 0 5 0.0.0.0:3100 0.0.0.0:* users:(("python3",pid=41,fd=3))',
    'LISTEN 0 5 [::]:3100 [::]:* users:(("python3",pid=41,fd=4))',
    'LISTEN 0 512 *:3105 *:* users:(("node",pid=52,fd=20),("node",pid=53,fd=20))',
    'LISTEN 0 512 0.0.0.0:3000 0.0.0.0:* users:(("bun",pid=60,fd=7))',
    'LISTEN 0 4096 127.0.0.11:3101 0.0.0.0:*',
  ].join('\n')
  expect(parseListeners(output, { first: 3100, last: 3109 })).toEqual([
    { port: 3100, pid: 41, name: 'python3' },
    { port: 3105, pid: 52, name: 'node' },
    { port: 3105, pid: 53, name: 'node' },
  ])
})

test('nothing is listed or stopped without a preview range', async () => {
  const app = createApi(dir, { env: {}, getAgentTerminals: async () => [] })
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const response = await app.request('/ports', { headers: { cookie } })
  expect(await response.json()).toEqual({ range: null, urls: [], ports: [] })
  const stop = await app.request('/ports/stop', {
    method: 'POST',
    headers: { cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ port: 3100, pid: 1 }),
  })
  expect(stop.status).toBe(404)
  expect((await createApi(dir).request('/ports')).status).toBe(401)
})

test('an empty preview range skips terminal discovery', async () => {
  const server = Bun.serve({ port: 0, fetch: () => new Response() })
  try {
    let reads = 0
    const range = { first: server.port!, last: server.port! }
    const ports = await listPreviewPorts(dir, range, async () => {
      reads++
      return []
    })
    expect(ports).toEqual([])
    expect(reads).toBe(0)
  } finally {
    await server.stop(true)
  }
})

test('a preview that exits during terminal discovery is omitted', async () => {
  const port = freePort()
  const child = Bun.spawn(['bun', '-e', serveForever(port)], { cwd: dir })
  spawned.push(child)
  const { list } = await signedIn(port)
  expect(await listed(list)).toHaveLength(1)
  const ports = await listPreviewPorts(dir, { first: port, last: port }, async () => {
    child.kill()
    await child.exited
    return []
  })
  expect(ports).toEqual([])
})

test('a preview without a known agent uses the innermost registered worktree', async () => {
  const cwd = dir + '/sandbox/nested'
  await Bun.$`git init -q -b main ${cwd}`
  expect(registerProject(dir, cwd)).toBe('created')
  const port = freePort()
  const child = Bun.spawn(['bun', '-e', serveForever(port)], { cwd })
  spawned.push(child)
  const { list } = await signedIn(port)
  const [found] = await listed(list)
  expect(found).toMatchObject({ projectId: registeredProjectId(dir, cwd), worktreeId: 'main' })
  expect(found!.agentId).toBeUndefined()
})

test('a server names the agent that launched it and stops alone inside a shared group', async () => {
  const port = freePort()
  const child = Bun.spawn(['bun', '-e', serveForever(port)], { cwd: dir + '/sandbox/' })
  spawned.push(child)
  const { list, stop } = await signedIn(port, [
    { agentId: 'codex', address: 'hwcx-test', pid: process.pid, createdMs: 0 },
  ])
  const [found] = await listed(list)
  expect(found).toMatchObject({
    port,
    pid: child.pid,
    name: 'bun',
    agentId: 'codex',
    projectId: 'sandbox',
    worktreeId: 'main',
  })
  expect(found!.command).toContain('Bun.serve')
  expect(found!.startedAtMs).toBeLessThanOrEqual(Date.now())
  expect((await list()).urls).toEqual(['http://192.0.2.10:{port}'])
  expect((await stop({ port, pid: child.pid + 1 })).status).toBe(404)
  expect((await stop({ port, pid: child.pid })).status).toBe(200)
  await child.exited
  expect((await list()).ports).toEqual([])
  expect((await stop({ port, pid: child.pid })).status).toBe(404)
})

test('a detached server stops with the processes that launched it', async () => {
  const port = freePort()
  const shell = Bun.spawn(
    ['setsid', 'sh', '-c', `bun -e "${serveForever(port)}" & while :; do sleep 0.2; done`],
    {
      cwd: '/',
    },
  )
  spawned.push(shell)
  const { list, stop } = await signedIn(port)
  const [found] = await listed(list)
  expect(found).toMatchObject({ port, name: 'bun' })
  expect(found!.agentId).toBeUndefined()
  expect(found!.projectId).toBeUndefined()
  expect((await stop({ port, pid: found!.pid })).status).toBe(200)
  await shell.exited
  expect((await list()).ports).toEqual([])
})

test('a detached server names its agent by the terminal it was launched in, unless that terminal is newer than the server', async () => {
  const port = freePort()
  const shell = Bun.spawn(['setsid', 'sh', '-c', `bun -e "${serveForever(port)}" & wait`], {
    cwd: dir + '/sandbox/',
    env: { ...process.env, HC_TERMINAL_ID: 'hwcx-test' },
  })
  spawned.push(shell)
  const terminal = { agentId: 'codex', address: 'hwcx-test', pid: 0, createdMs: 0 }
  const terminals = [terminal]
  const { list, stop } = await signedIn(port, terminals)
  const [found] = await listed(list)
  expect(found).toMatchObject({ port, agentId: 'codex', projectId: 'sandbox', worktreeId: 'main' })
  terminal.createdMs = Date.now() + 60000
  const [reused] = await listed(list)
  expect(reused!.agentId).toBeUndefined()
  expect(reused).toMatchObject({ projectId: 'sandbox', worktreeId: 'main' })
  expect((await stop({ port, pid: found!.pid })).status).toBe(200)
})
