import { timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { validator } from 'hono/validator'
import { loadCredentials, pinPattern, registerPin } from './credentials'
import { readSettings, writeSettings } from '../settings'

const cookie = 'hwcx_session'
const maxAge = 30 * 24 * 60 * 60

export type Session = { id: string; expires: number; revoked: boolean }
export type AuthBindings = {
  target?: import('../projects/agents').Target
  workspace?: import('../projects/agents').Workspace
  session?: Session
  disconnect?: (id: string) => void
}

export function publicOrigin(c: Context) {
  const url = new URL(c.req.url)
  if (c.req.header('X-Forwarded-Proto') === 'https') url.protocol = 'https:'
  return url.origin
}

export function createAuth(dir: string, onLogout: (id: string) => void) {
  let retryAt = 0
  const path = `${dir}/revoked.json`
  const revoked = new Map<string, number>(readSettings(path, []))

  async function session(c: Context, secret: string): Promise<Session | null> {
    const value = await getSignedCookie(c, secret, cookie)
    if (!value || revoked.has(value)) return null
    const expires = Number(value.split(':')[0])
    if (expires <= Date.now() || !Number.isSafeInteger(expires)) return null
    return {
      id: value,
      expires,
      get revoked() {
        return revoked.has(value)
      },
    }
  }

  function revoke({ id, expires }: Session) {
    revoked.set(id, expires)
    for (const [key, until] of revoked) {
      if (until <= Date.now()) revoked.delete(key)
    }
    writeSettings(path, [...revoked])
  }

  const validatePin = validator('json', (body: { pin: string }, c) => {
    if (typeof body?.pin !== 'string' || !pinPattern.test(body.pin))
      return c.json({ error: 'invalid_pin' }, 400)
    return body
  })

  async function startSession(c: Context, secret: string) {
    await setSignedCookie(
      c,
      cookie,
      `${Date.now() + maxAge * 1000}:${crypto.randomUUID()}`,
      secret,
      {
        httpOnly: true,
        sameSite: 'Strict',
        path: '/api',
        maxAge,
      },
    )
    return c.json({ ok: true })
  }

  return new Hono<{ Bindings: AuthBindings }>()
    .use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store')
      const origin = c.req.header('Origin')
      if (origin && origin !== publicOrigin(c)) return c.json({ error: 'forbidden' }, 403)
      await next()
    })
    .get('/auth/session', async (c) => {
      const credentials = loadCredentials(dir)
      return c.json({
        registered: !!credentials,
        authenticated: !!credentials && !!(await session(c, credentials.secret)),
      })
    })
    .post('/auth/register', validatePin, async (c) => {
      const secret = registerPin(dir, c.req.valid('json').pin)
      if (!secret) return c.json({ error: 'already_registered' }, 409)
      return startSession(c, secret)
    })
    .post('/auth/login', validatePin, async (c) => {
      const credentials = loadCredentials(dir)
      if (!credentials) return c.json({ error: 'not_registered' }, 409)
      const { pin, secret } = credentials
      if (Date.now() < retryAt) return c.json({ error: 'too_many_attempts' }, 429)
      if (!timingSafeEqual(Buffer.from(c.req.valid('json').pin), Buffer.from(pin))) {
        retryAt = Date.now() + 5000
        return c.json({ error: 'wrong_pin' }, 401)
      }
      return startSession(c, secret)
    })
    .post('/auth/logout', async (c) => {
      const credentials = loadCredentials(dir)
      const current = credentials && (await session(c, credentials.secret))
      if (current) {
        onLogout(current.id)
        c.env?.disconnect?.(current.id)
        revoke(current)
      }
      deleteCookie(c, cookie, { path: '/api' })
      return c.json({ ok: true })
    })
    .use('*', async (c, next) => {
      const credentials = loadCredentials(dir)
      const current = credentials && (await session(c, credentials.secret))
      if (!current) return c.json({ error: 'unauthorized' }, 401)
      c.env ??= {}
      c.env.session = current
      await next()
    })
}
