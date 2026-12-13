import { timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { validator } from 'hono/validator'
import { loadCredentials, pinPattern, registerPin } from './credentials'

const cookie = 'orc_session'
const maxAge = 30 * 24 * 60 * 60

export function createAuth(dir: string) {
  let retryAt = 0

  async function session(c: Context) {
    const credentials = loadCredentials(dir)
    if (!credentials) return { registered: false, authenticated: false }
    const expires = await getSignedCookie(c, credentials.secret, cookie)
    return { registered: true, authenticated: Number(expires) > Date.now() }
  }

  const validatePin = validator('json', (body: { pin: string }, c) => {
    if (typeof body?.pin !== 'string' || !pinPattern.test(body.pin))
      return c.json({ error: 'invalid_pin' }, 400)
    return body
  })

  async function startSession(c: Context, secret: string) {
    await setSignedCookie(c, cookie, String(Date.now() + maxAge * 1000), secret, {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/api',
      maxAge,
    })
    return c.json({ ok: true })
  }

  return new Hono()
    .use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store')
      const origin = c.req.header('Origin')
      if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: 'forbidden' }, 403)
      await next()
    })
    .get('/auth/session', async (c) => c.json(await session(c)))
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
    .post('/auth/logout', (c) => {
      deleteCookie(c, cookie, { path: '/api' })
      return c.json({ ok: true })
    })
    .use('*', async (c, next) => {
      if (!(await session(c)).authenticated) return c.json({ error: 'unauthorized' }, 401)
      await next()
    })
}
