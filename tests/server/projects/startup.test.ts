import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { saveAgentSession } from '../../../src/server/projects/sessions'
import {
  readStartupSettings,
  restoreAgentsOnStartup,
  writeStartupSettings,
} from '../../../src/server/projects/startup'
import { createSandbox, submit } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('startup settings default to disabled and persist through the API', async () => {
  expect(readStartupSettings(dir)).toEqual({ autoStartAgents: false })
  const app = createApi(dir)
  expect((await app.request('/settings')).status).toBe(401)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const headers = { 'Content-Type': 'application/json', cookie }
  expect(await (await app.request('/settings', { headers })).json()).toEqual({
    autoStartAgents: false,
  })
  expect(
    (
      await app.request('/settings', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ autoStartAgents: 'yes' }),
      })
    ).status,
  ).toBe(400)
  const updated = await app.request('/settings', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ autoStartAgents: true }),
  })
  expect(updated.status).toBe(200)
  expect(await updated.json()).toEqual({ autoStartAgents: true })
  expect(readStartupSettings(dir)).toEqual({ autoStartAgents: true })
})

test('restoreAgentsOnStartup syncs running sessions without starting stopped agents when disabled', async () => {
  const synced: string[][] = []
  const opened: string[] = []
  await restoreAgentsOnStartup(
    dir,
    { changed: () => {} },
    {
      hasHc: () => true,
      list: async () => [{ name: 'hwcx-codex', address: 't1', status: 'idle' }],
      syncStatuses: async (agents) => {
        synced.push(agents.map((agent) => agent.id))
        return {}
      },
      open: async (agent) => {
        opened.push(agent.id)
        return 't2'
      },
      startAgy: async () => {},
      sleep: async () => {},
    },
  )
  expect(synced).toEqual([['codex', 'claude', 'agy']])
  expect(opened).toEqual([])
})

test('restoreAgentsOnStartup retries hc, starts stopped agents, and skips /new for resumed Antigravity', async () => {
  writeStartupSettings(dir, { autoStartAgents: true })
  saveAgentSession(dir, 'agy', crypto.randomUUID())
  let attempts = 0
  const opened: string[] = []
  const startedAgy: string[] = []
  let notifications = 0
  await restoreAgentsOnStartup(
    dir,
    { changed: () => notifications++ },
    {
      hasHc: () => true,
      list: async () => {
        if (++attempts < 2) throw new Error('starting')
        return [{ name: 'hwcx-codex', address: 't1', status: 'idle' }]
      },
      syncStatuses: async () => ({}),
      open: async (agent) => {
        opened.push(agent.id)
        if (agent.id === 'claude') throw new Error('failed')
        return 't-' + agent.id
      },
      startAgy: async (agent) => {
        startedAgy.push(agent.id)
      },
      sleep: async () => {},
    },
  )
  expect(attempts).toBe(2)
  expect(opened).toEqual(['claude', 'agy'])
  expect(startedAgy).toEqual([])
  expect(notifications).toBeGreaterThan(0)
})

test('restoreAgentsOnStartup opens an initial Antigravity conversation when no session is saved', async () => {
  writeStartupSettings(dir, { autoStartAgents: true })
  const startedAgy: string[] = []
  await restoreAgentsOnStartup(
    dir,
    { changed: () => {} },
    {
      hasHc: () => true,
      list: async () => [
        { name: 'hwcx-codex', address: 't1', status: 'idle' },
        { name: 'hwcx-claude', address: 't2', status: 'idle' },
      ],
      syncStatuses: async () => ({}),
      open: async () => 't-agy',
      startAgy: async (agent) => {
        startedAgy.push(agent.id)
      },
      sleep: async () => {},
    },
  )
  await Bun.sleep(0)
  expect(startedAgy).toEqual(['agy'])
})
