import { afterAll, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { AgentMessages } from '../../../src/server/messaging/messages'
import { findTarget } from '../../../src/server/projects/agents'
import { saveAgentSession } from '../../../src/server/projects/sessions'
import type { findTerminal } from '../../../src/server/terminal/terminal'
import { authorized, createSandbox } from '../../helpers'

const dir = await createSandbox()
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('an agent without a conversation has no recorded capabilities', async () => {
  const messages = new AgentMessages(dir, new HistoryEvents(), async () => undefined)
  const app = createApi(dir, { messages })
  const path = '/conversation/capabilities?agentId=claude'
  expect((await app.request(path)).status).toBe(401)
  const response = await authorized(app, path)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ capabilities: null })
})

test('the saved conversation is used only while the agent has no terminal', async () => {
  const saved = crypto.randomUUID()
  saveAgentSession(dir, 'claude', saved)
  const agent = findTarget(dir, 'claude')!
  const recordedSession = (threadPrefix?: string, running = true) => {
    const terminal = {
      address: 't1',
      threadPrefix,
      starting: false,
      selection: undefined,
      context: null,
      status: 'idle',
    }
    const find: typeof findTerminal = async () => (running ? terminal : undefined)
    return new AgentMessages(dir, new HistoryEvents(), find).recordedSession(agent)
  }
  expect(await recordedSession(undefined, false)).toBe(saved)
  expect(await recordedSession('current')).toBe('current')
  expect(await recordedSession(undefined)).toBeUndefined()
})
