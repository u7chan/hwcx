import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { SelfRestartSettings } from '../../shared/self-restart'
import type { AuthBindings } from '../auth/auth'
import { startedRevision } from './revision'
import type { SelfRestart } from './self-restart'

export function selfRestartRoutes(selfRestart: SelfRestart) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/revision', (c) => c.json({ revision: startedRevision }))
    .get('/self-restart', (c) => c.json(selfRestart.settings()))
    .put(
      '/self-restart',
      validator('json', (body: SelfRestartSettings, c) => {
        if (
          typeof body?.command !== 'string' ||
          typeof body.projectId !== 'string' ||
          typeof body.afterPull !== 'boolean'
        )
          return c.json({ error: '再起動の設定を確認してください' }, 400)
        return {
          command: body.command.trim(),
          projectId: body.projectId,
          afterPull: body.afterPull,
        }
      }),
      (c) => {
        const error = selfRestart.save(c.req.valid('json'))
        if (error) return c.json({ error }, 400)
        return c.json(selfRestart.settings(), 200)
      },
    )
    .post('/self-restart', (c) => {
      const error = selfRestart.start()
      if (error) return c.json({ error }, 409)
      return c.json({ ok: true }, 202)
    })
    .get('/self-restart/failure', async (c) => c.json({ failure: await selfRestart.failure() }))
}
