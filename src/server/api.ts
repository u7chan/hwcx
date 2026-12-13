import { Hono } from 'hono'
import { projects } from './sample-projects'

export const api = new Hono()

api.get('/projects', (c) => c.json(projects))

api.get('/core', async (c) => {
  try {
    const status = await Bun.$`hc server status --json`.quiet().json()
    return c.json({ name: status.core.name, version: status.version })
  } catch {
    return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
  }
})
