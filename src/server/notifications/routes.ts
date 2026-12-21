import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { PushTarget } from '../../shared/notifications'
import type { AuthBindings } from '../auth/auth'
import type { Notifier } from './notifier'
import { pushKeys } from './subscriptions'

function hasBytes(value: unknown, length: number) {
  return typeof value === 'string' && Buffer.from(value, 'base64url').length === length
}

export function notificationRoutes(dir: string, notifier: Notifier) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/notifications/key', (c) => c.json({ publicKey: pushKeys(dir).publicKey }))
    .put(
      '/notifications/subscription',
      validator('json', (body: PushTarget, c) => {
        const { endpoint, keys } = body ?? {}
        if (
          typeof endpoint !== 'string' ||
          !URL.canParse(endpoint) ||
          new URL(endpoint).protocol !== 'https:' ||
          !hasBytes(keys?.p256dh, 65) ||
          !hasBytes(keys?.auth, 16)
        )
          return c.json({ error: '通知を登録できませんでした' }, 400)
        return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }
      }),
      (c) => {
        notifier.subscribe(c.env.session!, c.req.valid('json'))
        return c.json({ ok: true }, 200)
      },
    )
    .delete('/notifications/subscription', (c) => {
      notifier.unsubscribe(c.env.session!.id)
      return c.json({ ok: true })
    })
    .post(
      '/notifications/viewing',
      validator('json', (body: { agentId: string; viewing: boolean }, c) =>
        typeof body?.agentId === 'string' && typeof body.viewing === 'boolean'
          ? { agentId: body.agentId, viewing: body.viewing }
          : c.json({ error: 'invalid' }, 400),
      ),
      (c) => {
        const { agentId, viewing } = c.req.valid('json')
        notifier.setViewing(c.env.session!.id, agentId, viewing)
        return c.json({ ok: true })
      },
    )
}
