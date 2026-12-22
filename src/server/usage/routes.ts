import { Hono } from 'hono'
import { validator } from 'hono/validator'
import type { AuthBindings } from '../auth/auth'
import type { createUsage } from './usage'

export function usageRoutes(usage: ReturnType<typeof createUsage>) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/usage', (c) => c.json(usage.list()))
    .post(
      '/usage/refresh',
      validator('json', (body: { manual: boolean }) => ({ manual: body?.manual === true })),
      async (c) => c.json(await usage.refresh(c.req.valid('json').manual)),
    )
}
