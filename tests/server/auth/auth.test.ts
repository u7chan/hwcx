import { rmSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, setSystemTime, spyOn, mock } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { clearPin } from '../../../src/server/auth/clear-pin'
import {
  activeSubscriptions,
  saveSubscription,
} from '../../../src/server/notifications/subscriptions'
import { createServer } from '../../../src/server/app'
import { createSandbox, submit, authorized } from '../../helpers'
import { TerminalSession } from '../../../src/server/terminal/websocket'

const lifetime = 30 * 24 * 60 * 60 * 1000
let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => {
  setSystemTime()
  mock.restore()
  rmSync(dir, { recursive: true, force: true })
})

function cookieOf(response: Response) {
  return response.headers.get('set-cookie')!.split(';')[0]!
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

test('clear-pin allows registration again, invalidates old cookies and stops notifications', async () => {
  const app = createApi(dir)
  const cookie = cookieOf(await submit(app, 'register'))
  saveSubscription(dir, {
    sessionId: 'phone',
    expires: Date.now() + 60_000,
    endpoint: 'https://push.example/phone',
    keys: { p256dh: '', auth: '' },
  })
  clearPin(dir)
  expect(activeSubscriptions(dir)).toEqual([])
  expect((await submit(app, 'login')).status).toBe(409)
  expect((await submit(app, 'register', '654321')).status).toBe(200)
  expect((await app.request('/projects', { headers: { cookie } })).status).toBe(401)
})

test('registration authenticates the browser and protects project and core data', async () => {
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
})

test('terminal access requires both a signed session and a matching origin', async () => {
  const app = createApi(dir)
  const origin = 'http://localhost'
  const path = origin + '/terminal?agentId=codex'
  expect((await app.request(path, { headers: { origin } })).status).toBe(401)
  const response = await submit(app, 'register')
  const cookie = cookieOf(response)
  expect((await app.request(path, { headers: { cookie } })).status).toBe(403)
  expect(
    (await app.request(path, { headers: { cookie, origin: 'http://other.test' } })).status,
  ).toBe(403)
  for (const id of ['codex', 'agy']) {
    const response = await app.request(origin + '/terminal?agentId=' + id, {
      headers: { cookie, origin },
    })
    expect(response.status).toBe(204)
  }
  for (const query of ['', '?agentId=unknown']) {
    const response = await app.request(origin + '/terminal' + query, {
      headers: { cookie, origin },
    })
    expect(response.status).toBe(400)
  }
  expect(
    (await app.request(origin + '/conversation/history?agentId=unknown', { headers: { cookie } }))
      .status,
  ).toBe(400)
})

test('a reverse proxy can mark the origin as https with X-Forwarded-Proto', async () => {
  const app = createApi(dir)
  const cookie = cookieOf(await submit(app, 'register'))
  const http = 'http://hwcx.home.arpa'
  const https = 'https://hwcx.home.arpa'
  for (const [path, allowed] of [
    ['/projects', 200],
    ['/terminal?agentId=codex', 204],
  ] as const) {
    const request = (headers: Record<string, string>) =>
      app.request(http + path, { headers: { cookie, ...headers } })
    expect((await request({ origin: https, 'X-Forwarded-Proto': 'https' })).status).toBe(allowed)
    expect((await request({ origin: http, 'X-Forwarded-Proto': 'http' })).status).toBe(allowed)
    expect((await request({ origin: https })).status).toBe(403)
    expect((await request({ origin: http, 'X-Forwarded-Proto': 'https' })).status).toBe(403)
  }
})

test('registration and login require exactly six ASCII digits as a string', async () => {
  const app = createApi(dir)
  for (const action of ['register', 'login'] as const) {
    for (const pin of [null, 123456, '', '12345', '1234567', '１２３４５６', '12345a', ' 123456']) {
      const res = await submit(app, action, pin)
      expect(res.status).toBe(400)
      expect(res.headers.has('set-cookie')).toBe(false)
    }
    expect((await submit(app, action)).status).toBe(200)
  }
})

test('only one concurrent registration wins', async () => {
  const app = createApi(dir)
  const results = await Promise.all(['012345', '654321'].map((pin) => submit(app, 'register', pin)))
  expect(results.map((r) => r.status).sort()).toEqual([200, 409])
  expect(results.filter((r) => r.headers.has('set-cookie'))).toHaveLength(1)
})

test('an invalid credentials file cannot be replaced by registration', async () => {
  const app = createApi(dir)
  writeFileSync(dir + '/auth.json', '{}')
  app.onError((_error, c) => c.text('error', 500))
  expect((await app.request('/auth/session')).status).toBe(500)
  expect((await app.request('/projects')).status).toBe(500)
  expect((await submit(app, 'register')).status).toBe(409)
  expect(readFileSync(dir + '/auth.json', 'utf8')).toBe('{}')
})

test('credentials with a malformed PIN or secret are never accepted', async () => {
  const app = createApi(dir)
  app.onError((_error, c) => c.text('error', 500))
  const pin = '012345'
  const secret = 'a'.repeat(64)
  const load = async (credentials: object) => {
    writeFileSync(dir + '/auth.json', JSON.stringify(credentials))
    return (await app.request('/auth/session')).status
  }
  expect(await load({ pin, secret })).toBe(200)
  for (const malformed of [
    { pin: 123456, secret },
    { pin: '12345', secret },
    { pin, secret: [secret] },
    { pin, secret: '' },
  ])
    expect(await load(malformed)).toBe(500)
})

test('only the owner can read the stored PIN and secret', async () => {
  const state = dir + '/state'
  expect((await submit(createApi(state), 'register')).status).toBe(200)
  expect(statSync(state).mode & 0o777).toBe(0o700)
  expect(statSync(state + '/auth.json').mode & 0o777).toBe(0o600)
})

test('clear-pin succeeds when no PIN is registered', () => {
  expect(() => clearPin(dir)).not.toThrow()
})

test('cross-origin registration, login and logout are rejected', async () => {
  const app = createApi(dir)
  const origin = 'http://other.test'
  expect((await submit(app, 'register', '012345', origin)).status).toBe(403)
  const cookie = cookieOf(await submit(app, 'register'))
  expect((await submit(app, 'login', '012345', origin)).status).toBe(403)
  expect(
    (await app.request('/auth/logout', { method: 'POST', headers: { cookie, origin } })).status,
  ).toBe(403)
  expect((await app.request('/projects', { headers: { cookie } })).status).toBe(200)
})

test('wrong PIN blocks retries for five seconds', async () => {
  const app = createApi(dir)
  await submit(app, 'register')
  const start = Date.now()
  setSystemTime(start)
  const wrong = await submit(app, 'login', '999999')
  expect(wrong.status).toBe(401)
  expect(wrong.headers.has('set-cookie')).toBe(false)
  setSystemTime(start + 4999)
  expect((await submit(app, 'login')).status).toBe(429)
  setSystemTime(start + 5000)
  expect((await submit(app, 'login')).status).toBe(200)
})

test('login issues a scoped cookie usable across restarts', async () => {
  const app = createApi(dir)
  await submit(app, 'register')
  const login = await submit(app, 'login')
  const attrs = login.headers.get('set-cookie')!.split('; ')
  expect(attrs).toEqual(
    expect.arrayContaining(['HttpOnly', 'SameSite=Strict', 'Path=/api', 'Max-Age=2592000']),
  )
  const refreshed = createApi(dir)
  expect(
    (await refreshed.request('/projects', { headers: { cookie: cookieOf(login) } })).status,
  ).toBe(200)
})

test('a modified cookie is rejected', async () => {
  const app = createApi(dir)
  const cookie = cookieOf(await submit(app, 'register')).replace('=', '=9')
  expect((await app.request('/projects', { headers: { cookie } })).status).toBe(401)
})

test('the server enforces the 30-day expiry', async () => {
  const app = createApi(dir)
  const start = Date.now()
  setSystemTime(start)
  const headers = { cookie: cookieOf(await submit(app, 'register')) }
  setSystemTime(start + lifetime - 1)
  expect((await app.request('/projects', { headers })).status).toBe(200)
  setSystemTime(start + lifetime)
  expect((await app.request('/projects', { headers })).status).toBe(401)
  expect(await (await app.request('/auth/session', { headers })).json()).toEqual({
    registered: true,
    authenticated: false,
  })
})

test('logout clears and revokes only the current session across restarts', async () => {
  const app = createApi(dir)
  setSystemTime(Date.now())
  const headers = { cookie: cookieOf(await submit(app, 'register')) }
  const other = cookieOf(await submit(app, 'login'))
  const logout = await app.request('/auth/logout', { method: 'POST', headers })
  expect(logout.status).toBe(200)
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')
  expect(logout.headers.get('set-cookie')).toContain('Path=/api')
  const restarted = createApi(dir)
  expect((await restarted.request('/projects', { headers })).status).toBe(401)
  expect(await (await restarted.request('/auth/session', { headers })).json()).toEqual({
    registered: true,
    authenticated: false,
  })
  expect((await restarted.request('/projects', { headers: { cookie: other } })).status).toBe(200)
})

test('revoked sessions are forgotten once they have expired', async () => {
  const app = createApi(dir)
  const logout = async (response: Response) =>
    app.request('/auth/logout', { method: 'POST', headers: { cookie: cookieOf(response) } })
  const revoked = () => JSON.parse(readFileSync(dir + '/revoked.json', 'utf8')) as unknown[]
  const start = Date.now()
  setSystemTime(start)
  await logout(await submit(app, 'register'))
  await logout(await submit(app, 'login'))
  expect(revoked()).toHaveLength(2)
  setSystemTime(start + lifetime)
  await logout(await submit(app, 'login'))
  expect(revoked()).toHaveLength(1)
})

function startServer() {
  spyOn(TerminalSession.prototype, 'attach').mockResolvedValue(undefined)
  return Bun.serve({ ...createServer(dir), hostname: '127.0.0.1', port: 0 })
}

async function signIn(origin: string, action: 'login' | 'register') {
  return cookieOf(
    await fetch(origin + '/api/auth/' + action, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: '012345' }),
    }),
  )
}

async function connect(origin: string, cookie: string) {
  const BunSocket = WebSocket as typeof WebSocket &
    (new (url: string, options: Bun.WebSocketOptions) => WebSocket)
  const socket = new BunSocket(origin.replace('http:', 'ws:') + '/api/terminal?agentId=codex', {
    headers: { origin, cookie },
  })
  const closed = new Promise<number>((resolve) => {
    socket.onclose = (e) => resolve(e.code)
  })
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve()
    socket.onerror = () => reject(new Error('WebSocket connection failed'))
  })
  return { socket, closed }
}

test('logout closes all terminal tabs of one session and leaves other logins connected', async () => {
  using server = startServer()
  const { origin } = server.url
  const cookie = await signIn(origin, 'register')
  const first = await connect(origin, cookie)
  const second = await connect(origin, cookie)
  const other = await connect(origin, await signIn(origin, 'login'))
  const logout = await fetch(origin + '/api/auth/logout', {
    method: 'POST',
    headers: { origin, cookie },
  })
  expect(logout.status).toBe(200)
  expect(await first.closed).toBe(1008)
  expect(await second.closed).toBe(1008)
  expect(other.socket.readyState).toBe(WebSocket.OPEN)
  other.socket.close()
  await other.closed
})

test('an idle terminal disconnects when its session expires', async () => {
  using server = startServer()
  const { origin } = server.url
  const start = Date.now()
  setSystemTime(start)
  const cookie = await signIn(origin, 'register')
  setSystemTime(start + lifetime - 200)
  const tab = await connect(origin, cookie)
  setSystemTime(start + lifetime)
  expect(await tab.closed).toBe(1008)
})
