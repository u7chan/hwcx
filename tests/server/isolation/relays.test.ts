import { afterEach, beforeEach, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import {
  offerCredentials,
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

test('Credentials can be claimed once per launch', async () => {
  await startRelay(dir, { id, cli: 'claude' })
  expect((await claim()).status).toBe(404)
  offerCredentials(id, { env: { TOKEN: 'first' } })
  expect(await (await claim()).json()).toEqual({ env: { TOKEN: 'first' } })
  expect((await claim()).status).toBe(404)
})

test('Containers that outlive a server restart cannot claim the current token', async () => {
  setIsolationEnabled(dir, 'claude', true)
  saveClaudeToken(dir, 'current')
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([{ id, projectId: 'sandbox', provider: 'claude', isolation: {} }]),
  )
  await restoreRelays(dir)
  expect((await claim()).status).toBe(404)
})
