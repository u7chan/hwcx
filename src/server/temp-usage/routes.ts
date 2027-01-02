import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import type { createTempUsage } from './temp-usage'

export function tempUsageRoutes(onServer: boolean, tempUsage: ReturnType<typeof createTempUsage>) {
  return new Hono<{ Bindings: AuthBindings }>().get('/temp-usage', async (c) =>
    c.json(onServer ? await tempUsage.read() : null),
  )
}
