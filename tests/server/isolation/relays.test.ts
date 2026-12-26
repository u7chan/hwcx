import { afterEach, beforeEach, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import {
  offerToken,
  relayDir,
  restoreRelays,
  startRelay,
  stopRelay,
} from '../../../src/server/isolation/relays'
import { saveClaudeToken, setIsolationEnabled } from '../../../src/server/isolation/settings'
import { createSandbox } from '../../helpers'

const id = 'a'.repeat(24)
let dir: string

beforeEach(async () => {
  dir = await createSandbox()
})

afterEach(async () => {
  await stopRelay(id)
  rmSync(dir, { recursive: true, force: true })
})

function claim() {
  return fetch('http://hwcx/credentials', { unix: relayDir(dir, id) + '/relay.sock' })
}

test('A token can be claimed once per launch', async () => {
  await startRelay(dir, id)
  expect((await claim()).status).toBe(404)
  offerToken(id, 'first')
  expect(await (await claim()).json()).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: 'first' })
  expect((await claim()).status).toBe(404)
})

test('Containers that outlive a server restart cannot claim the current token', async () => {
  setIsolationEnabled(dir, true)
  saveClaudeToken(dir, 'current')
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([{ id, projectId: 'sandbox', provider: 'claude', isolation: {} }]),
  )
  await restoreRelays(dir)
  expect((await claim()).status).toBe(404)
})
