import { randomBytes } from 'node:crypto'
import { IsolationError } from './isolation-error'
import {
  chatGptHostId,
  readChatGptLogin,
  removeChatGptLogin,
  saveChatGptLogin,
  type StoredChatGptLogin,
} from './settings'

const issuer = 'https://auth.openai.com'
const authorizationUrl = issuer + '/api/accounts/authorize'
const tokenUrl = issuer + '/api/accounts/oauth/token'
const revocationUrl = issuer + '/api/accounts/oauth/revoke'
const keysUrl = issuer + '/.well-known/jwks.json'
export const openAiApi = 'https://api.openai.com/v1'

const redirectUri = 'http://127.0.0.1:1455/auth/callback'
const unregisteredClientId = 'dynamic_agent_client'
const planScope = 'chatgpt.tokens.use.direct'
const scopes = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', planScope]
const requestTimeoutMs = 15_000
const renewalMarginMs = 2 * 60_000
const refreshTokenLifetimeMs = 30 * 24 * 60 * 60_000
const revocationAttempts = 2
const unusableLoginErrors = [
  'invalid_client',
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]

type Attempt = {
  clientId?: string
  asksConsent: boolean
  state: string
  nonce: string
  verifier: string
}

export type ChatGptAccess = { token: string; clientId: string }

type TokenResponse = {
  access_token: string
  refresh_token?: string
  id_token?: string
  expires_in: number
  scope?: string
}

const attempts = new Map<string, Attempt>()
const renewals = new Map<string, Promise<ChatGptAccess>>()

class TokenRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Token endpoint returned HTTP ${status} ${code}`)
  }
}

export class LoginRequiredError extends Error {}

const randomText = (bytes: number) => randomBytes(bytes).toString('base64url')

function newAttempt(clientId?: string, asksConsent = false): Attempt {
  return {
    clientId,
    asksConsent,
    state: randomText(32),
    nonce: randomText(16),
    verifier: randomText(48),
  }
}

export function startChatGptLogin(dir: string) {
  const attempt = attempts.get(dir) ?? newAttempt(readChatGptLogin(dir)?.clientId)
  attempts.set(dir, attempt)
  const parameters = new URLSearchParams({
    client_id: attempt.clientId ?? unregisteredClientId,
    ...(attempt.clientId ? {} : { agent_name_hint: 'HWCX' }),
    ...(attempt.asksConsent ? { prompt: 'consent' } : {}),
    ext_agent_host_id: chatGptHostId(dir),
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: scopes.join(' '),
    resource: openAiApi,
    state: attempt.state,
    nonce: attempt.nonce,
    code_challenge: new Bun.CryptoHasher('sha256').update(attempt.verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })
  return authorizationUrl + '?' + parameters.toString().replaceAll('+', '%20')
}

function post(url: string, fields: Record<string, string>) {
  return fetch(url, {
    method: 'POST',
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(requestTimeoutMs),
  })
}

async function requestTokens(fields: Record<string, string>) {
  const response = await post(tokenUrl, { ...fields, resource: openAiApi })
  const body = await response.json().catch(() => null)
  if (response.ok && typeof body?.access_token === 'string' && body.expires_in > 0)
    return body as TokenResponse
  const code = typeof body?.error === 'string' ? body.error : body?.error?.code
  throw new TokenRequestError(response.status, typeof code === 'string' ? code : '')
}

async function revoke(clientId: string, refreshToken: string) {
  for (let attempt = 0; attempt < revocationAttempts; attempt++) {
    const response = await post(revocationUrl, {
      token: refreshToken,
      token_type_hint: 'refresh_token',
      client_id: clientId,
    }).catch(() => undefined)
    if (response?.ok) return true
    if (response && response.status < 500) return false
  }
  return false
}

function decodePart(part = '') {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
}

async function isSignedByOpenAi(idToken: string) {
  const [header, payload, signature = ''] = idToken.split('.')
  const { alg, kid } = decodePart(header)
  if (alg !== 'RS256') return false
  const response = await fetch(keysUrl, { signal: AbortSignal.timeout(requestTimeoutMs) })
  const { keys } = (await response.json()) as { keys: (JsonWebKey & { kid?: string })[] }
  const published = keys.find((key) => key.kid === kid)
  if (!published) return false
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('jwk', published, algorithm, false, ['verify'])
  const signed = Buffer.from(header + '.' + payload)
  return crypto.subtle.verify(algorithm, key, Buffer.from(signature, 'base64url'), signed)
}

async function verifiedIdentity(idToken: string | undefined, clientId: string, nonce: string) {
  if (idToken && (await isSignedByOpenAi(idToken))) {
    const claims = decodePart(idToken.split('.')[1])
    const valid =
      claims.iss === issuer &&
      [claims.aud].flat().includes(clientId) &&
      claims.exp * 1000 > Date.now() &&
      claims.nonce === nonce &&
      typeof claims.sub === 'string'
    if (valid) return { subject: claims.sub as string, account: String(claims.email ?? claims.sub) }
  }
  throw new IsolationError('ログインの結果を確認できませんでした。もう一度ログインしてください')
}

function readCallback(address: string, { clientId, state }: Attempt) {
  const url = URL.parse(address.trim())
  if (!url || url.origin + url.pathname !== redirectUri)
    throw new IsolationError(
      'アドレスを読み取れません。127.0.0.1 で始まるアドレスを、すべてコピーしてください',
    )
  const { searchParams } = url
  if (searchParams.get('state') !== state)
    throw new IsolationError('前のログインのアドレスです。もう一度 ChatGPT を開いてください')
  if (searchParams.has('error'))
    throw new IsolationError('ChatGPT で許可されませんでした。もう一度 ChatGPT を開いてください')
  const code = searchParams.get('code')
  const issuedClientId = searchParams.get('client_id') ?? clientId
  if (!code || !issuedClientId || (clientId && issuedClientId !== clientId))
    throw new IsolationError('アドレスに必要な情報がありません。もう一度 ChatGPT を開いてください')
  return { code, clientId: issuedClientId }
}

function settledRenewal(dir: string) {
  return renewals.get(dir)?.catch(() => {})
}

function loginTimes(expiresInSeconds: number) {
  const now = Date.now()
  return { accessExpiresAt: now + expiresInSeconds * 1000, expiresAt: now + refreshTokenLifetimeMs }
}

export async function finishChatGptLogin(dir: string, callbackUrl: string) {
  const attempt = attempts.get(dir)
  if (!attempt)
    throw new IsolationError('ログインを始め直してください。もう一度 ChatGPT を開いてください')
  const { code, clientId } = readCallback(callbackUrl, attempt)
  const next = newAttempt(readChatGptLogin(dir)?.clientId)
  attempts.set(dir, next)
  let response
  try {
    response = await requestTokens({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: attempt.verifier,
      redirect_uri: redirectUri,
    })
  } catch (error) {
    if (!(error instanceof TokenRequestError) || error.status >= 500) throw error
    if (error.code === 'invalid_grant') next.clientId = clientId
    throw new IsolationError(
      'このアドレスは使えません。コードは1回しか使えないため、もう一度 ChatGPT を開いてください',
    )
  }
  const { access_token: access, refresh_token: refresh, id_token: idToken } = response
  const discardTokens = async () => {
    if (refresh && readChatGptLogin(dir)?.clientId !== clientId) await revoke(clientId, refresh)
  }
  const identity = await verifiedIdentity(idToken, clientId, attempt.nonce).catch(async (error) => {
    await discardTokens()
    throw error
  })
  while (renewals.has(dir)) await settledRenewal(dir)
  if (attempts.get(dir) !== next) {
    await discardTokens()
    throw new IsolationError(
      'ログインの途中で、ログアウトしたか、別のログインが始まりました。もう一度 ChatGPT を開いてください',
    )
  }
  if (!refresh || !response.scope?.split(' ').includes(planScope)) {
    attempts.set(dir, newAttempt(clientId, true))
    throw new IsolationError(
      'プランの利用が許可されていません。もう一度 ChatGPT を開いて、許可してください',
    )
  }
  const current = readChatGptLogin(dir)
  if (current && current.subject !== identity.subject) {
    await revoke(clientId, refresh)
    throw new IsolationError(
      '別のアカウントでログインしています。切り替えるときは、先にログアウトしてください',
    )
  }
  attempts.delete(dir)
  saveChatGptLogin(dir, {
    ...identity,
    clientId,
    loggedInAt: Date.now(),
    ...loginTimes(response.expires_in),
    tokens: { access, refresh },
  })
}

export async function logOutOfChatGpt(dir: string) {
  while (renewals.has(dir)) await settledRenewal(dir)
  attempts.delete(dir)
  const login = readChatGptLogin(dir)
  removeChatGptLogin(dir)
  return !login?.tokens || revoke(login.clientId, login.tokens.refresh)
}

async function renew(dir: string, login: StoredChatGptLogin, refreshToken: string) {
  try {
    const response = await requestTokens({
      grant_type: 'refresh_token',
      client_id: login.clientId,
      refresh_token: refreshToken,
    })
    const token = response.access_token
    saveChatGptLogin(dir, {
      ...login,
      ...loginTimes(response.expires_in),
      tokens: { access: token, refresh: response.refresh_token ?? refreshToken },
    })
    return { token, clientId: login.clientId }
  } catch (error) {
    if (!(error instanceof TokenRequestError) || !unusableLoginErrors.includes(error.code))
      throw error
    saveChatGptLogin(dir, { ...login, expiresAt: Date.now(), tokens: undefined })
    throw new LoginRequiredError()
  }
}

async function currentAccess(dir: string, rejectedToken?: string): Promise<ChatGptAccess> {
  const running = renewals.get(dir)
  if (running) return running
  const login = readChatGptLogin(dir)
  if (!login?.tokens) throw new LoginRequiredError()
  const { access, refresh } = login.tokens
  const usable = login.accessExpiresAt - Date.now() > renewalMarginMs
  if (usable && access !== rejectedToken) return { token: access, clientId: login.clientId }
  const renewal = renew(dir, login, refresh).finally(() => renewals.delete(dir))
  renewals.set(dir, renewal)
  return renewal
}

export async function chatGptAccess(dir: string, rejected?: ChatGptAccess) {
  const access = await currentAccess(dir, rejected?.token)
  if (rejected && access.clientId !== rejected.clientId) throw new LoginRequiredError()
  return access
}
