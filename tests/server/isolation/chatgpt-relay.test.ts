import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { rmSync, statSync } from 'node:fs'
import { closeAccessLog } from '../../../src/server/isolation/access-log'
import { isolatedDir } from '../../../src/server/isolation/paths'
import { relayDir, startRelay, stopRelay } from '../../../src/server/isolation/relays'
import { removeChatGptLogin, saveChatGptLogin } from '../../../src/server/isolation/settings'
import { readUsageLog } from '../../../src/server/isolation/usage-log'
import { savedAgents } from '../../../src/server/projects/agents'
import { createSandbox } from '../../helpers'

const id = 'a'.repeat(24)
const realFetch = globalThis.fetch
let dir: string
let answers: (() => Response)[]
let forwarded: { url: string; headers: Record<string, string>; body: string }[]

function logIn(user: string) {
  saveChatGptLogin(dir, {
    account: user + '@example.com',
    subject: 'user-' + user,
    clientId: 'client-' + user,
    loggedInAt: Date.now(),
    accessExpiresAt: Date.now() + 3600_000,
    expiresAt: Date.now() + 86_400_000,
    tokens: { access: 'access-' + user, refresh: 'refresh-' + user },
  })
}

beforeEach(async () => {
  dir = await createSandbox()
  const isolation = { sourceAgentId: 'codex', folder: 'app', shown: [] }
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([{ id, projectId: 'sandbox', provider: 'codex', name: 'app', isolation }]),
  )
  logIn('1')
  answers = []
  forwarded = []
  spyOn(globalThis, 'fetch').mockImplementation((async (url: string, init: RequestInit) => {
    if ('unix' in init) return realFetch(url, init)
    const headers = Object.fromEntries(new Headers(init.headers))
    forwarded.push({ url, headers, body: await new Response(init.body).text() })
    return (
      answers.shift()?.() ?? new Response('data: done\n\n', { headers: { 'set-cookie': 'a=b' } })
    )
  }) as typeof fetch)
  await startRelay(dir, { id, cli: 'codex' })
})

afterEach(async () => {
  mock.restore()
  await stopRelay(id)
  rmSync(dir, { recursive: true, force: true })
})

function send(path: string, init: RequestInit = {}) {
  const unix = relayDir(dir, id) + '/relay.sock'
  return fetch('http://127.0.0.1:3128' + path, { ...init, unix })
}

const respond = () =>
  send('/openai/v1/responses?x=1', {
    method: 'POST',
    body: '{"model":"m"}',
    headers: { authorization: 'Bearer mine', cookie: 'c', originator: 'codex-tui' },
  })

test('Model requests go out with the stored token instead of what the container sent', async () => {
  const response = await respond()
  expect(await response.text()).toBe('data: done\n\n')
  expect(response.headers.has('set-cookie')).toBe(false)
  expect(forwarded).toEqual([
    {
      url: 'https://api.openai.com/v1/responses',
      headers: expect.objectContaining({
        authorization: 'Bearer access-1',
        originator: 'codex-tui',
      }),
      body: '{"model":"m"}',
    },
  ])
  expect(forwarded[0]!.headers).not.toHaveProperty('cookie')
})

test('Everything except model requests is refused', async () => {
  for (const [method, path] of [
    ['GET', '/openai/v1/responses'],
    ['GET', '/openai/v1/models'],
    ['POST', '/openai/v1/responses/compact'],
    ['POST', '/openai/v1/files'],
    ['POST', '/openai/v1/../v1/files'],
    ['POST', '/openai/v2/responses'],
  ] as const)
    expect((await send(path, { method })).status).toBe(403)
  expect(forwarded).toEqual([])
})

test('A rejected token is renewed once before the request is sent again', async () => {
  const rejected = () => new Response(null, { status: 401 })
  const renewed = () =>
    Response.json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 })
  answers = [rejected, renewed]
  expect((await respond()).status).toBe(200)
  expect(forwarded.at(-1)!.headers.authorization).toBe('Bearer access-2')
  expect(forwarded.at(-1)!.body).toBe('{"model":"m"}')
  answers = [rejected, renewed, rejected]
  expect((await respond()).status).toBe(401)
  expect(answers).toEqual([])
})

test('A rejected request is not sent again under an account that logged in meanwhile', async () => {
  answers = [
    () => {
      logIn('2')
      return new Response(null, { status: 401 })
    },
  ]
  expect((await respond()).status).toBe(401)
  expect(forwarded.map(({ headers }) => headers.authorization)).toEqual(['Bearer access-1'])
})

test('Running agents lose access as soon as the user logs out', async () => {
  removeChatGptLogin(dir)
  const response = await respond()
  expect(response.status).toBe(401)
  expect(await response.text()).toContain('ログイン')
  expect(forwarded).toEqual([])
})

test('Relayed requests appear in the usage log as connections to OpenAI', async () => {
  await respond()
  await respond()
  closeAccessLog(dir, id)
  expect(readUsageLog(dir, savedAgents(dir), id)?.hosts).toEqual([
    { host: 'api.openai.com', allowed: true, count: 2, lastAt: expect.any(Number) },
  ])
})

test('Only the owner can open the model socket, which closes together with the relay', async () => {
  const unix = isolatedDir(dir, id) + '/model.sock'
  expect(statSync(unix).mode & 0o777).toBe(0o600)
  expect((await realFetch('http://hwcx/', { unix })).status).toBe(403)
  await stopRelay(id)
  await expect(realFetch('http://hwcx/', { unix })).rejects.toThrow()
})
