import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { changeAppSettings } from '../../../src/server/app-settings/app-settings'
import { saveAgentSession } from '../../../src/server/projects/sessions'
import { updateAgent, type Target } from '../../../src/server/projects/agents'
import { startFirstAgyConversation } from '../../../src/server/projects/launch'
import { restoreAgentsOnStartup } from '../../../src/server/projects/startup'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { createSandbox } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function eventsCounting(onChanged = () => {}) {
  const events = new HistoryEvents()
  events.changed = onChanged
  return events
}

test('restoreAgentsOnStartup syncs running sessions without starting stopped agents when disabled', async () => {
  const synced: string[][] = []
  const opened: string[] = []
  await restoreAgentsOnStartup(dir, eventsCounting(), {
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
  })
  expect(synced).toEqual([['codex', 'claude', 'agy']])
  expect(opened).toEqual([])
})

test('restoreAgentsOnStartup retries hc, starts stopped agents, and skips /new for resumed Antigravity', async () => {
  changeAppSettings(dir, { autoStartAgents: true })
  saveAgentSession(dir, 'agy', crypto.randomUUID())
  let attempts = 0
  const opened: string[] = []
  const startedAgy: string[] = []
  let notifications = 0
  await restoreAgentsOnStartup(
    dir,
    eventsCounting(() => notifications++),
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
  changeAppSettings(dir, { autoStartAgents: true })
  const startedAgy: string[] = []
  await restoreAgentsOnStartup(dir, eventsCounting(), {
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
  })
  await Bun.sleep(0)
  expect(startedAgy).toEqual(['agy'])
})

test('An isolated Antigravity that still holds its task is not sent /new', () => {
  const started: string[] = []
  const agent = (unsentTask?: string) => ({
    id: 'isolated',
    cli: 'agy' as const,
    cwd: dir,
    name: 'isolated',
    isolation: { sourceAgentId: 'claude', folder: 'app', shown: [], dir, unsentTask },
  })
  const start = async ({ isolation }: Target) => {
    started.push(isolation?.unsentTask ?? 'no task')
  }
  startFirstAgyConversation(dir, new HistoryEvents(), agent('Build'), 't1', start)
  startFirstAgyConversation(dir, new HistoryEvents(), agent(), 't1', start)
  expect(started).toEqual(['no task'])
})

test('restoreAgentsOnStartup survives an Antigravity conversation that fails to start', async () => {
  changeAppSettings(dir, { autoStartAgents: true })
  let notifications = 0
  await restoreAgentsOnStartup(
    dir,
    eventsCounting(() => notifications++),
    {
      hasHc: () => true,
      list: async () => [
        { name: 'hwcx-codex', address: 't1', status: 'idle' },
        { name: 'hwcx-claude', address: 't2', status: 'idle' },
      ],
      syncStatuses: async () => ({}),
      open: async () => 't-agy',
      startAgy: async () => {
        throw new Error('failed')
      },
      sleep: async () => {},
    },
  )
  await Bun.sleep(0)
  const afterOpening = 1
  const afterStartFailure = 1
  const afterAllAgents = 1
  expect(notifications).toBe(afterOpening + afterStartFailure + afterAllAgents)
})

test('auto start skips manually paused agents', async () => {
  changeAppSettings(dir, { autoStartAgents: true })
  updateAgent(dir, 'codex', { paused: true })
  const opened: string[] = []
  await restoreAgentsOnStartup(dir, eventsCounting(), {
    hasHc: () => true,
    list: async () => [],
    open: async ({ id }) => {
      opened.push(id)
      return id
    },
    startAgy: async () => {},
  })
  expect(opened).toEqual(['claude', 'agy'])
})
