import { createAuth } from './auth'
import type { Credentials } from './credentials'
import { projects } from './sample-projects'

function readCoreStatus(): Promise<{ core: { name: string }; version: string }> {
  return Bun.$`hc server status --json`.quiet().json()
}

export function createApi(credentials: Credentials, getStatus = readCoreStatus) {
  return createAuth(credentials)
    .get('/projects', (c) => c.json(projects))
    .get('/core', async (c) => {
      try {
        const status = await getStatus()
        return c.json({ name: status.core.name, version: status.version }, 200)
      } catch {
        return c.json({ error: 'herdr-core の状態を取得できません' }, 503)
      }
    })
}

export type Api = ReturnType<typeof createApi>
