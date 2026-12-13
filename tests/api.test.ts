import { expect, test } from 'bun:test'
import { createApi } from '../src/server/api'

const credentials = { pin: '012345', secret: crypto.randomUUID() }
type App = ReturnType<typeof createApi>

function login(app: App, pin = credentials.pin) {
  return app.request('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  })
}

async function authorized(app: App, path: string) {
  const response = await login(app)
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!
  return app.request(path, { headers: { cookie } })
}

test('API requires a signed session and logout clears the cookie', async () => {
  const app = createApi(credentials)
  expect((await app.request('/projects')).status).toBe(401)
  expect((await app.request('/core')).status).toBe(401)
  expect(await (await app.request('/auth/session')).json()).toEqual({ authenticated: false })
  expect(await (await authorized(app, '/auth/session')).json()).toEqual({ authenticated: true })
  const logout = await app.request('/auth/logout', { method: 'POST' })
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
})

test('login rejects malformed and wrong PINs and throttles retries', async () => {
  const app = createApi(credentials)
  expect((await login(app, '123')).status).toBe(400)
  expect((await login(app, '999999')).status).toBe(401)
  expect((await login(app)).status).toBe(429)
})

test('GET /projects returns Git projects with agents and worktrees', async () => {
  const app = createApi(credentials)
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
  const app = createApi(credentials, async () => ({
    core: { name: 'test' },
    version: '1.0',
    pid: 42,
  }))
  const res = await authorized(app, '/core')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ name: 'test', version: '1.0' })
})

test('GET /core returns 503 when core is unavailable', async () => {
  const app = createApi(credentials, async () => {
    throw new Error('offline')
  })
  const res = await authorized(app, '/core')
  expect(res.status).toBe(503)
  expect(await res.json()).toEqual({ error: expect.any(String) })
})
