import { Hono } from 'hono'
import { projects } from './sample-projects'

export const api = new Hono()
  .get('/projects', (c) => c.json(projects))
  .get('/core', async (c) => {
    try {
      const status: { core: { name: string }; version: string } =
        await Bun.$`hc server status --json`.quiet().json()
      return c.json({ name: status.core.name, version: status.version }, 200)
    } catch {
      return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
    }
  })

export type Api = typeof api
