import { timingSafeEqual } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { deleteCookie, getSignedCookie, setSignedCookie } from 'hono/cookie'
import { validator } from 'hono/validator'
import { type Credentials, pinPattern } from './credentials'

const cookie = 'orc_session'
const maxAge = 30 * 24 * 60 * 60

export function createAuth({ pin, secret }: Credentials) {
  let retryAt = 0

  async function authenticated(c: Context) {
    const expires = await getSignedCookie(c, secret, cookie)
    return Number(expires) > Date.now()
  }

  return new Hono()
    .use('*', async (c, next) => {
      c.header('Cache-Control', 'no-store')
      const origin = c.req.header('Origin')
      if (origin && origin !== new URL(c.req.url).origin) return c.json({ error: 'forbidden' }, 403)
      await next()
    })
    .get('/auth/session', async (c) => c.json({ authenticated: await authenticated(c) }))
    .post(
      '/auth/login',
      validator('json', (body: { pin: string }, c) => {
        if (typeof body?.pin !== 'string' || !pinPattern.test(body.pin))
          return c.json({ error: 'invalid_pin' }, 400)
        return body
      }),
      async (c) => {
        if (Date.now() < retryAt) return c.json({ error: 'too_many_attempts' }, 429)
        if (!timingSafeEqual(Buffer.from(c.req.valid('json').pin), Buffer.from(pin))) {
          retryAt = Date.now() + 5000
          return c.json({ error: 'wrong_pin' }, 401)
        }
        await setSignedCookie(c, cookie, String(Date.now() + maxAge * 1000), secret, {
          httpOnly: true,
          sameSite: 'Strict',
          path: '/api',
          maxAge,
        })
        return c.json({ ok: true })
      },
    )
    .post('/auth/logout', (c) => {
      deleteCookie(c, cookie, { path: '/api' })
      return c.json({ ok: true })
    })
    .use('*', async (c, next) => {
      if (!(await authenticated(c))) return c.json({ error: 'unauthorized' }, 401)
      await next()
    })
}
