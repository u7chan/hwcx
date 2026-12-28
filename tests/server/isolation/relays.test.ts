import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { existsSync, rmSync, statSync } from 'node:fs'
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

test('Credentials that were not claimed are dropped when the relay stops', async () => {
  await startRelay(dir, { id, cli: 'claude' })
  offerCredentials(id, { env: { TOKEN: 'unclaimed' } })
  await stopRelay(id)
  await expect(claim()).rejects.toThrow()
  await startRelay(dir, { id, cli: 'claude' })
  expect((await claim()).status).toBe(404)
})

test('A running relay is reused and its folder is open only to the owner', async () => {
  const relay = startRelay(dir, { id, cli: 'claude' })
  expect(startRelay(dir, { id, cli: 'claude' })).toBe(relay)
  await relay
  expect(statSync(relayDir(dir, id)).mode & 0o777).toBe(0o700)
})

test('Only running isolated agents get their relay back, even when one of them fails', async () => {
  const [blocked, paused, usual] = ['b', 'c', 'd'].map((letter) => letter.repeat(24)) as [
    string,
    string,
    string,
  ]
  const agent = { projectId: 'sandbox', provider: 'claude' }
  await Bun.write(
    dir + '/agents.json',
    JSON.stringify([
      { ...agent, id: blocked, isolation: {} },
      { ...agent, id: paused, isolation: {}, paused: { at: 1 } },
      { ...agent, id: usual },
      { ...agent, id, isolation: {} },
    ]),
  )
  await Bun.write(relayDir(dir, blocked), 'blocked')
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    await restoreRelays(dir)
    expect(errors).toHaveBeenCalledTimes(1)
    expect((await claim()).status).toBe(404)
    for (const other of [paused, usual]) expect(existsSync(relayDir(dir, other))).toBe(false)
  } finally {
    errors.mockRestore()
    for (const other of [blocked, paused, usual]) await stopRelay(other)
  }
})
