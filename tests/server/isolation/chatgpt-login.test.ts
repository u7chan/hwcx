import { afterEach, beforeEach, expect, mock, setSystemTime, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  chatGptAccess,
  finishChatGptLogin,
  logOutOfChatGpt,
  startChatGptLogin,
} from '../../../src/server/isolation/chatgpt-login'
import { readChatGptLogin, readIsolationSettings } from '../../../src/server/isolation/settings'
import { isolationUnavailableReason } from '../../../src/shared/isolation'

const algorithm = {
  name: 'RSASSA-PKCS1-v1_5',
  hash: 'SHA-256',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
}
const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify'])
const publicKey = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'key' }
const planScope = 'openid chatgpt.tokens.use.direct'
const encode = (value: string | ArrayBuffer) => Buffer.from(value as string).toString('base64url')

let dir: string
let claims: Record<string, unknown>
let scope: string
let answers: (Response | Promise<Response>)[]
let requests: { path: string; fields: Record<string, string> }[]

async function idToken(nonce: string) {
  const payload = {
    iss: 'https://auth.openai.com',
    aud: ['issued'],
    exp: Date.now() / 1000 + 600,
    sub: 'user-1',
    email: 'user@example.com',
    nonce,
    ...claims,
  }
  const signed = [{ alg: 'RS256', kid: 'key' }, payload]
    .map((part) => encode(JSON.stringify(part)))
    .join('.')
  const signature = await crypto.subtle.sign(algorithm, keys.privateKey, Buffer.from(signed))
  return signed + '.' + encode(signature)
}

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-chatgpt-')
  claims = {}
  scope = planScope
  answers = []
  requests = []
  spyOn(globalThis, 'fetch').mockImplementation((async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url)
    if (pathname.endsWith('/jwks.json')) return Response.json({ keys: [publicKey] })
    const fields = Object.fromEntries(new URLSearchParams(String(init?.body)))
    requests.push({ path: pathname.split('/').at(-1)!, fields })
    const answer = answers.shift()
    if (answer) return answer
    if (pathname.endsWith('/revoke')) return new Response()
    return Response.json({
      access_token: 'access-' + requests.length,
      refresh_token: 'refresh-' + requests.length,
      id_token: fields.code && (await idToken(fields.code)),
      expires_in: 3600,
      scope,
    })
  }) as typeof fetch)
})

afterEach(() => {
  mock.restore()
  setSystemTime()
  rmSync(dir, { recursive: true, force: true })
})

function begin() {
  return Object.fromEntries(new URL(startChatGptLogin(dir)).searchParams)
}

function callback(parameters: Record<string, string>) {
  return 'http://127.0.0.1:1455/auth/callback?' + new URLSearchParams(parameters)
}

function finish({ state, nonce }: Record<string, string>, clientId = 'issued') {
  return finishChatGptLogin(dir, callback({ code: nonce!, state: state!, client_id: clientId }))
}

async function accessToken(rejectedToken?: string) {
  const rejected = rejectedToken ? { token: rejectedToken, clientId: 'issued' } : undefined
  return (await chatGptAccess(dir, rejected)).token
}

test('A verified login is stored encrypted and shows only the account and dates', async () => {
  const first = begin()
  expect(first).toMatchObject({ client_id: 'dynamic_agent_client', agent_name_hint: 'HWCX' })
  expect(begin()).toEqual(first)
  await finish(first)
  expect(readIsolationSettings(dir, false).codex).toEqual({
    enabled: false,
    agreed: true,
    login: {
      account: 'user@example.com',
      loggedInAt: expect.any(Number),
      expiresAt: expect.any(Number),
    },
  })
  expect(await accessToken()).toBe('access-1')
  expect(readFileSync(dir + '/isolation.json', 'utf8')).not.toMatch(/access-1|refresh-1/)
  const again = begin()
  expect(again).toMatchObject({
    client_id: 'issued',
    ext_agent_host_id: first.ext_agent_host_id,
  })
  expect(again.agent_name_hint).toBeUndefined()
})

test('Addresses from elsewhere, earlier attempts, and refusals never reach OpenAI', async () => {
  await expect(finishChatGptLogin(dir, callback({ code: 'x' }))).rejects.toThrow('始め直して')
  const { state } = begin()
  for (const address of [
    'not an address',
    'http://localhost:1455/auth/callback?code=x&state=' + state,
    callback({ code: 'x', state: 'earlier', client_id: 'issued' }),
    callback({ error: 'access_denied', state: state! }),
    callback({ code: 'x', state: state! }),
  ])
    await expect(finishChatGptLogin(dir, address)).rejects.toThrow()
  expect(requests).toEqual([])
  expect(begin().state).toBe(state!)
})

test('Login results that fail verification are not stored', async () => {
  for (const changed of [
    { iss: 'https://example.com' },
    { aud: 'other' },
    { exp: 1 },
    { nonce: 'other' },
  ]) {
    claims = changed
    await expect(finish(begin())).rejects.toThrow('確認できませんでした')
  }
  claims = {}
  spyOn(crypto.subtle, 'verify').mockResolvedValue(false)
  await expect(finish(begin())).rejects.toThrow('確認できませんでした')
  expect(readChatGptLogin(dir)).toBeUndefined()
  expect(requests.at(-1)).toMatchObject({ path: 'revoke', fields: { client_id: 'issued' } })
})

test('A client ID that OpenAI rejects is not used again', async () => {
  answers = [Response.json({ error: 'invalid_client' }, { status: 401 })]
  await expect(finish(begin(), 'iss')).rejects.toThrow('使えません')
  expect(begin()).toMatchObject({ client_id: 'dynamic_agent_client', agent_name_hint: 'HWCX' })
  await finish(begin())
  expect(readChatGptLogin(dir)?.clientId).toBe('issued')
})

test('A new code is requested for the same client after the first one fails', async () => {
  answers = [Response.json({ error: 'invalid_grant' }, { status: 400 })]
  await expect(finish(begin())).rejects.toThrow('使えません')
  const again = begin()
  expect(again.client_id).toBe('issued')
  await finish(again)
  expect(readChatGptLogin(dir)?.clientId).toBe('issued')
})

test('A renewal requested right after logging out cannot bring the login back', async () => {
  await finish(begin())
  const late = Response.json({ access_token: 'late', refresh_token: 'late', expires_in: 3600 })
  setSystemTime(Date.now() + 3600_000)
  const loggingOut = logOutOfChatGpt(dir)
  const renewal = chatGptAccess(dir).catch(() => 'refused' as const)
  answers = [new Response(), late]
  expect(await loggingOut).toBe(true)
  expect(await renewal).toBe('refused')
  expect(readChatGptLogin(dir)).toBeUndefined()
  expect(requests.map(({ path }) => path)).toEqual(['token', 'revoke'])
})

test('Logging out cancels a login that is still being finished', async () => {
  await finish(begin())
  const parameters = begin()
  const waiting = Promise.withResolvers<Response>()
  answers = [waiting.promise]
  const finishing = finish(parameters)
  expect(await logOutOfChatGpt(dir)).toBe(true)
  waiting.resolve(
    Response.json({
      access_token: 'late',
      refresh_token: 'late-refresh',
      id_token: await idToken(parameters.nonce!),
      expires_in: 3600,
      scope,
    }),
  )
  await expect(finishing).rejects.toThrow('途中で')
  expect(readChatGptLogin(dir)).toBeUndefined()
  expect(requests.at(-1)).toMatchObject({ path: 'revoke', fields: { token: 'late-refresh' } })
  expect(begin().client_id).toBe('dynamic_agent_client')
})

test('A request that began under one account never continues under another', async () => {
  await finish(begin())
  const rejected = await chatGptAccess(dir)
  await logOutOfChatGpt(dir)
  claims = { sub: 'user-2', aud: 'issued-2' }
  await finish(begin(), 'issued-2')
  await expect(chatGptAccess(dir, rejected)).rejects.toThrow()
  expect((await chatGptAccess(dir)).clientId).toBe('issued-2')
})

test('Consent is asked for again when use of the plan was not allowed', async () => {
  scope = 'openid'
  await expect(finish(begin())).rejects.toThrow('許可されていません')
  expect(readChatGptLogin(dir)).toBeUndefined()
  expect(begin()).toMatchObject({ client_id: 'issued', prompt: 'consent' })
})

test('Another account cannot replace the current login', async () => {
  await finish(begin())
  claims = { sub: 'user-2', email: 'other@example.com' }
  await expect(finish(begin())).rejects.toThrow('別のアカウント')
  expect(requests.at(-1)).toMatchObject({ path: 'revoke', fields: { token: 'refresh-2' } })
  expect(readChatGptLogin(dir)?.account).toBe('user@example.com')
  expect(await accessToken()).toBe('access-1')
})

test('Simultaneous requests share one renewal, and the login lasts 30 more days', async () => {
  await finish(begin())
  const later = Date.now() + 3600_000
  setSystemTime(later)
  const tokens = await Promise.all([accessToken(), accessToken()])
  expect(tokens).toEqual(['access-2', 'access-2'])
  expect(requests).toHaveLength(2)
  expect(requests[1]!.fields).toMatchObject({ client_id: 'issued', refresh_token: 'refresh-1' })
  expect(readChatGptLogin(dir)).toMatchObject({
    expiresAt: later + 30 * 86_400_000,
    tokens: { access: 'access-2', refresh: 'refresh-2' },
  })
  expect(await accessToken('access-1')).toBe('access-2')
  expect(await accessToken('access-2')).toBe('access-3')
})

test('Only a rejected renewal ends the login', async () => {
  await finish(begin())
  answers = [new Response('busy', { status: 503 })]
  await expect(accessToken('access-1')).rejects.toThrow('503')
  expect(await accessToken()).toBe('access-1')
  answers = [Response.json({ error: { code: 'refresh_token_expired' } }, { status: 401 })]
  await expect(accessToken('access-1')).rejects.toThrow()
  const settings = readIsolationSettings(dir, false)
  settings.codex.enabled = true
  expect(isolationUnavailableReason(settings, 'codex')).toContain('期限')
  expect(begin().client_id).toBe('issued')
})

test('Logging out revokes the newest token and forgets the account', async () => {
  await finish(begin())
  const renewal = accessToken('access-1')
  expect(await logOutOfChatGpt(dir)).toBe(true)
  await renewal
  expect(requests.at(-1)).toMatchObject({ path: 'revoke', fields: { token: 'refresh-2' } })
  expect(readIsolationSettings(dir, false).codex).toEqual({ enabled: false, agreed: true })
  await expect(accessToken()).rejects.toThrow()
  expect(begin().client_id).toBe('dynamic_agent_client')
  await finish(begin())
  answers = [new Response(null, { status: 500 }), new Response(null, { status: 500 })]
  expect(await logOutOfChatGpt(dir)).toBe(false)
  expect(readChatGptLogin(dir)).toBeUndefined()
})
