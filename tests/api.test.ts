import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../src/server/api'
import { createServer } from '../src/server/app'
import { authorized } from './helpers'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/orc-test-')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('health is public', async () => {
  using server = Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
  const response = await fetch(new URL('/health', server.url))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
})

test('sandbox history requires a session and returns ordered messages', async () => {
  const messages = [
    { role: 'user', text: 'first', timestampMs: 1700000000000 },
    { role: 'assistant', text: 'second', timestampMs: 1700000003000, durationMs: 3000 },
  ] as const
  const app = createApi(dir, undefined, async () => [...messages])
  expect((await app.request('/sandbox/history')).status).toBe(401)
  const response = await authorized(app, '/sandbox/history')
  expect(await response.json()).toEqual({ messages })
})

test('sandbox history refuses ambiguous threads', async () => {
  const app = createApi(dir, undefined, async () => null)
  expect((await authorized(app, '/sandbox/history')).status).toBe(409)
})

test('sandbox history hides Codex errors', async () => {
  const app = createApi(dir, undefined, async () => {
    throw new Error('internal')
  })
  const response = await authorized(app, '/sandbox/history')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: '会話履歴を取得できません' })
})

test('GET /projects returns Git projects with agents and worktrees', async () => {
  const app = createApi(dir)
  const res = await authorized(app, '/projects')
  expect(res.status).toBe(200)
  const projects = await res.json()
  const string = expect.any(String)
  expect(projects).toContainEqual({
    id: string,
    name: string,
    repository: { kind: 'remote', url: string },
    agents: expect.arrayContaining([{ id: string, name: string, worktreeId: string }]),
    worktrees: expect.arrayContaining([{ id: string, path: string, branch: string }]),
  })
  expect(projects).toContainEqual(
    expect.objectContaining({
      repository: { kind: 'local', path: string },
    }),
  )
})

test('GET /core returns only the core name and version', async () => {
  const app = createApi(dir, async () => ({
    core: { name: 'test' },
    version: '1.0',
    pid: 42,
  }))
  const res = await authorized(app, '/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(dir, async () => {
    throw new Error('offline')
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})
