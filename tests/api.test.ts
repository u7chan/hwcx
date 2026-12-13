import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../src/server/api'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/orc-test-')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))
type App = ReturnType<typeof createApi>

function submit(app: App, action: 'register' | 'login', pin = '012345') {
  return app.request('/auth/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  })
}

async function authorized(app: App, path: string) {
  const response = await submit(app, 'register')
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  return app.request(path, { headers: { cookie } })
}

test('only the first valid registration succeeds and persists across restarts', async () => {
  const app = createApi(dir)
  expect((await submit(app, 'login')).status).toBe(409)
  expect((await submit(app, 'register', '123')).status).toBe(400)
  expect((await submit(app, 'register')).status).toBe(200)
  const restarted = createApi(dir)
  expect((await submit(restarted, 'register', '654321')).status).toBe(409)
  expect((await submit(restarted, 'login')).status).toBe(200)
})

test('API requires a signed session and logout clears the cookie', async () => {
  const app = createApi(dir)
  expect((await app.request('/projects')).status).toBe(401)
  expect((await app.request('/core')).status).toBe(401)
  expect(await (await app.request('/auth/session')).json()).toEqual({
    registered: false,
    authenticated: false,
  })
  expect(await (await authorized(app, '/auth/session')).json()).toEqual({
    registered: true,
    authenticated: true,
  })
  const logout = await app.request('/auth/logout', { method: 'POST' })
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
})

test('terminal access requires both a signed session and a matching origin', async () => {
  const app = createApi(dir)
  const origin = 'http://localhost'
  const path = origin + '/terminal'
  expect((await app.request(path, { headers: { origin } })).status).toBe(401)
  const response = await submit(app, 'register')
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  expect((await app.request(path, { headers: { cookie } })).status).toBe(403)
  expect(
    (await app.request(path, { headers: { cookie, origin: 'http://other.test' } })).status,
  ).toBe(403)
  expect((await app.request(path, { headers: { cookie, origin } })).status).toBe(204)
})

test('login rejects malformed and wrong PINs and throttles retries', async () => {
  const app = createApi(dir)
  await submit(app, 'register')
  expect((await submit(app, 'login', '123')).status).toBe(400)
  expect((await submit(app, 'login', '999999')).status).toBe(401)
  expect((await submit(app, 'login')).status).toBe(429)
})

test('sandbox history requires a session and returns ordered messages', async () => {
  const messages = [
    { role: 'user', text: 'first' },
    { role: 'assistant', text: 'second' },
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
