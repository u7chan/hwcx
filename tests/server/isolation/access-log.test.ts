import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { connect } from 'node:net'
import {
  closeAccessLog,
  listAccessLogs,
  openAccessLog,
  readAccessLog,
  removeExpiredLogs,
} from '../../../src/server/isolation/access-log'
import {
  relayDir,
  restoreRelays,
  startRelay,
  stopRelay,
} from '../../../src/server/isolation/relays'
import { removeAgent, savedAgents } from '../../../src/server/projects/agents'
import { writeSettings } from '../../../src/server/settings'
import { createSandbox } from '../../helpers'

const id = 'a'.repeat(24)
const agent = {
  id,
  name: 'drum-pad',
  provider: 'claude' as const,
  model: 'haiku',
  isolation: { sourceAgentId: 'claude', folder: 'apps/drum-pad', shown: [] },
}
const current = new Map([[id, 'Renamed']])
const none = new Map<string, string>()
let dir: string

beforeEach(async () => {
  dir = await createSandbox()
  writeSettings(dir + '/agents.json', [
    ...savedAgents(dir),
    { ...agent, projectId: 'sandbox', worktreeId: 'main' },
  ])
})

afterEach(async () => {
  await stopRelay(id)
  closeAccessLog(id)
  rmSync(dir, { recursive: true, force: true })
})

test('Connections are counted per host, and allowed and refused ones are kept apart', () => {
  const log = openAccessLog(dir, agent)
  log.record('api.example', true)
  log.record('api.example', true)
  log.record('api.example', false)
  expect(readAccessLog(dir, id, current)).toMatchObject({
    agentId: id,
    name: 'Renamed',
    folder: 'apps/drum-pad',
    ended: false,
    hostCount: 2,
    hosts: [
      { host: 'api.example', allowed: true, count: 2 },
      { host: 'api.example', allowed: false, count: 1 },
    ],
  })
  expect(statSync(`${dir}/isolation-log/${id}.json`).mode & 0o777).toBe(0o600)
})

test('A log continues after a restart and survives a broken file', async () => {
  openAccessLog(dir, agent).record('one.example', true)
  closeAccessLog(id)
  openAccessLog(dir, agent).record('one.example', true)
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([{ count: 2 }])
  closeAccessLog(id)
  await Bun.write(`${dir}/isolation-log/${id}.json`, '{')
  expect(listAccessLogs(dir, current)).toEqual([])
  openAccessLog(dir, agent).record('two.example', true)
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([{ host: 'two.example' }])
})

test('Endless new hosts are gathered into one entry', () => {
  const log = openAccessLog(dir, agent)
  for (let index = 0; index < 250; index++) log.record(`host-${index}.example`, false)
  log.record('host-0.example', false)
  const { hosts } = readAccessLog(dir, id, current)!
  expect(hosts).toHaveLength(201)
  expect(hosts.find(({ host }) => host === '*')?.count).toBe(50)
  expect(hosts.find(({ host }) => host === 'host-0.example')?.count).toBe(2)
})

test('Logs outlive the agent under its last name and expire after 90 days', () => {
  openAccessLog(dir, agent).record('api.example', true)
  closeAccessLog(id)
  writeSettings(dir + '/agent-names.json', { ['sandbox/' + id]: 'Last name' })
  removeAgent(dir, id)
  expect(listAccessLogs(dir, none)).toMatchObject([{ name: 'Last name', ended: true }])
  const path = `${dir}/isolation-log/${id}.json`
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000)
  utimesSync(path, daysAgo(89), daysAgo(89))
  removeExpiredLogs(dir)
  expect(existsSync(path)).toBe(true)
  utimesSync(path, daysAgo(91), daysAgo(91))
  expect(listAccessLogs(dir, none)).toEqual([])
  expect(readdirSync(dir + '/isolation-log')).toEqual([])
})

test('A log that cannot be written never stops the connection', async () => {
  await Bun.write(dir + '/isolation-log', 'not a folder')
  const log = openAccessLog(dir, agent)
  expect(() => log.record('api.example', true)).not.toThrow()
  expect(() => closeAccessLog(id)).not.toThrow()
})

test('Only agent IDs name a log', () => {
  openAccessLog(dir, agent)
  for (const name of ['../agents', '', 'claude', id + '/../../agents'])
    expect(readAccessLog(dir, name, current)).toBeUndefined()
})

test('The relay records what a container tried to reach, also after a server restart', async () => {
  const reach = (host: string) =>
    new Promise<string>((resolve) => {
      let received = ''
      const client = connect(relayDir(dir, id) + '/relay.sock', () =>
        client.write(`CONNECT ${host}:443 HTTP/1.1\r\n\r\n`),
      )
      client.on('data', (chunk) => (received += chunk))
      client.on('close', () => resolve(received))
    })
  await startRelay(dir, { id, cli: 'claude' })
  expect(await reach('other.example')).toStartWith('HTTP/1.1 403')
  await stopRelay(id)
  await restoreRelays(dir)
  await reach('other.example')
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([
    { host: 'other.example', allowed: false, count: 2 },
  ])
})
