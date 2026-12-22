import { Hono } from 'hono'
import type { AuthBindings } from '../auth/auth'
import type { createDockerCache } from './docker-cache'

export function dockerCacheRoutes(
  onServer: boolean,
  dockerCache: ReturnType<typeof createDockerCache>,
) {
  return new Hono<{ Bindings: AuthBindings }>()
    .get('/docker-cache', async (c) => c.json(onServer ? await dockerCache.read() : null))
    .post('/docker-cache/prune', async (c) => {
      if (!onServer) return c.json({ error: 'サーバー環境でのみ使えます', errorTail: '' }, 404)
      const failure = await dockerCache.prune()
      if (failure) return c.json(failure, 500)
      return c.json({ ok: true }, 200)
    })
}
