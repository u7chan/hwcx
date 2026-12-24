import { afterAll, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { AgentMessages } from '../../../src/server/messaging/messages'
import { authorized, createSandbox } from '../../helpers'

const dir = await createSandbox()
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('an agent without a conversation has no recorded capabilities', async () => {
  const messages = new AgentMessages(dir, new HistoryEvents())
  messages.currentSession = async () => undefined
  const app = createApi(dir, { messages })
  const path = '/conversation/capabilities?agentId=claude'
  expect((await app.request(path)).status).toBe(401)
  const response = await authorized(app, path)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ capabilities: null })
})
