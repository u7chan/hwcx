import { afterEach, beforeEach, expect, setSystemTime, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { connect } from 'node:net'
import { dirname } from 'node:path'
import type { HostAccess } from '../../../src/shared/access-log'
import {
  listAccessLogs,
  readAccessLog,
  recordAccess,
  removeExpiredLogs,
  saveAccessLogs,
} from '../../../src/server/isolation/access-log'
import {
  relayDir,
  restoreRelays,
  startRelay,
  stopRelay,
} from '../../../src/server/isolation/relays'
import {
  findTarget,
  readNames,
  removeAgent,
  savedAgents,
} from '../../../src/server/projects/agents'
import { readAgentSession, saveAgentSession } from '../../../src/server/projects/sessions'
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
const dayMs = 86_400_000
let dir: string
let path: string

beforeEach(async () => {
  dir = await createSandbox()
  path = `${dir}/isolation-log/${id}.json`
  writeSettings(dir + '/agents.json', [
    ...savedAgents(dir),
    { ...agent, projectId: 'sandbox', worktreeId: 'main' },
  ])
})

afterEach(async () => {
  await stopRelay(id)
  setSystemTime()
  saveAccessLogs()
  rmSync(dir, { recursive: true, force: true })
})

const allow = (host: string) => recordAccess(dir, agent, host, true)
const refuse = (host: string) => recordAccess(dir, agent, host, false)
const countOf = (host: string, allowed: boolean) =>
  readAccessLog(dir, id, current)?.hosts.find(
    (access) => access.host === host && access.allowed === allowed,
  )?.count
const savedCounts = () =>
  JSON.parse(readFileSync(path, 'utf8')).hosts.map(({ host, count }: HostAccess) => [host, count])

test('Connections are counted per host, and allowed and refused ones are kept apart', () => {
  allow('api.example')
  allow('api.example')
  refuse('api.example')
  const log = {
    agentId: id,
    name: 'Renamed',
    folder: 'apps/drum-pad',
    ended: false,
    hostCount: 2,
    hosts: expect.arrayContaining([
      expect.objectContaining({ host: 'api.example', allowed: true, count: 2 }),
      expect.objectContaining({ host: 'api.example', allowed: false, count: 1 }),
    ]),
  }
  expect(readAccessLog(dir, id, current)).toMatchObject(log)
  expect(readAccessLog(dir, id, current)).toMatchObject(log)
  saveAccessLogs()
  saveAccessLogs()
  expect(readAccessLog(dir, id, current)).toMatchObject(log)
  allow('api.example')
  expect(countOf('api.example', true)).toBe(3)
  expect(statSync(path).mode & 0o777).toBe(0o600)
})

test('Reading a log does not write to it', () => {
  allow('api.example')
  saveAccessLogs()
  allow('api.example')
  const before = readFileSync(path, 'utf8')
  readAccessLog(dir, id, current)
  listAccessLogs(dir, current)
  expect(readFileSync(path, 'utf8')).toBe(before)
})

test('Connections during an outage are kept across relays and added afterwards', async () => {
  allow('one.example')
  saveAccessLogs()
  const saved = readFileSync(path, 'utf8')
  chmodSync(path, 0)
  allow('one.example')
  saveAccessLogs()
  await startRelay(dir, { id, cli: 'claude' })
  await stopRelay(id)
  expect(() => readAccessLog(dir, id, current)).toThrow()
  expect(listAccessLogs(dir, current)).toEqual([])
  chmodSync(path, 0o600)
  expect(readFileSync(path, 'utf8')).toBe(saved)
  await startRelay(dir, { id, cli: 'claude' })
  allow('one.example')
  expect(countOf('one.example', true)).toBe(3)
  saveAccessLogs()
  expect(savedCounts()).toEqual([['one.example', 3]])
})

test('Files with an unexpected shape neither stop the relay nor get replaced', async () => {
  mkdirSync(dir + '/isolation-log')
  for (const content of ['{', 'null', '[]', '{"hosts":{}}', '{"hosts":[null]}']) {
    writeFileSync(path, content)
    await startRelay(dir, { id, cli: 'claude' })
    refuse('other.example')
    saveAccessLogs()
    await stopRelay(id)
    expect(readFileSync(path, 'utf8')).toBe(content)
  }
  rmSync(path)
})

test('Known hosts keep counting past the limit, and only new refused ones are gathered', () => {
  allow('known.example')
  refuse('refused.example')
  saveAccessLogs()
  for (let index = 0; index < 250; index++) refuse(`host-${index}.example`)
  allow('known.example')
  allow('new.example')
  refuse('refused.example')
  const expected = () => {
    expect(countOf('known.example', true)).toBe(2)
    expect(countOf('new.example', true)).toBe(1)
    expect(countOf('refused.example', false)).toBe(2)
    expect(countOf('host-0.example', false)).toBe(1)
    expect(countOf('host-198.example', false)).toBe(1)
    expect(countOf('*', false)).toBe(51)
    expect(readAccessLog(dir, id, current)?.hosts).toHaveLength(203)
  }
  expected()
  saveAccessLogs()
  expected()
  refuse('a'.repeat(5000))
  refuse('host-0.example')
  saveAccessLogs()
  expect(countOf('*', false)).toBe(52)
  expect(countOf('host-0.example', false)).toBe(2)
  expect(statSync(path).size).toBeLessThan(30_000)
})

async function countAfterOutage(host: string, allowed: boolean) {
  chmodSync(path, 0)
  for (let index = 0; index < 200; index++) refuse(`host-${index}.example`)
  saveAccessLogs()
  chmodSync(path, 0o600)
  recordAccess(dir, agent, host, allowed)
  saveAccessLogs()
  const { hosts } = readAccessLog(dir, id, current)!
  expect(hosts.reduce((sum, { count }) => sum + count, 0)).toBe(203)
  return countOf(host, allowed)
}

test('Known hosts are remembered while the saved log cannot be read', async () => {
  await startRelay(dir, { id, cli: 'claude' })
  allow('allowed.example')
  refuse('refused.example')
  saveAccessLogs()
  expect(await countAfterOutage('refused.example', false)).toBe(2)
  expect(countOf('allowed.example', true)).toBe(1)
})

test('Allowed hosts stay named even when nothing else is remembered', async () => {
  allow('allowed.example')
  refuse('refused.example')
  saveAccessLogs()
  expect(await countAfterOutage('allowed.example', true)).toBe(2)
})

test('Names are let go once the relay stops and everything is saved', async () => {
  await startRelay(dir, { id, cli: 'claude' })
  refuse('refused.example')
  allow('allowed.example')
  await stopRelay(id)
  expect(await countAfterOutage('refused.example', false)).toBe(1)
})

test('A log is listed from its first connection, before it is saved', () => {
  expect(listAccessLogs(dir, current)).toEqual([])
  allow('api.example')
  expect(existsSync(path)).toBe(false)
  expect(listAccessLogs(dir, current)).toMatchObject([{ agentId: id, hostCount: 1 }])
  saveAccessLogs()
  expect(listAccessLogs(dir, current)).toHaveLength(1)
})

test('Logs outlive the agent under its last name, even when a connection is recorded late', () => {
  allow('api.example')
  writeSettings(dir + '/agent-names.json', { ['sandbox/' + id]: 'Last name' })
  removeAgent(dir, id)
  refuse('late.example')
  saveAccessLogs()
  expect(listAccessLogs(dir, none)).toMatchObject([
    { name: 'Last name', ended: true, hostCount: 2 },
  ])
})

test('Ending an agent finishes even when its log is broken', () => {
  mkdirSync(dir + '/isolation-log')
  writeFileSync(path, '{')
  writeSettings(dir + '/agent-names.json', { ['sandbox/' + id]: 'Name' })
  saveAgentSession(dir, id, crypto.randomUUID())
  removeAgent(dir, id)
  expect(findTarget(dir, id)).toBeUndefined()
  expect(readNames(dir)).toEqual({})
  expect(readAgentSession(dir, id)).toBeUndefined()
})

test('Each host expires 90 days after its last connection, and then the log itself', async () => {
  const start = Date.now()
  const advanceTo = (day: number) => setSystemTime(new Date(start + day * dayMs))
  await startRelay(dir, { id, cli: 'claude' })
  allow('old.example')
  advanceTo(50)
  allow('recent.example')
  saveAccessLogs()
  advanceTo(91)
  utimesSync(path, new Date(0), new Date(0))
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([{ host: 'recent.example' }])
  removeExpiredLogs(dir)
  expect(savedCounts()).toEqual([['recent.example', 1]])
  advanceTo(141)
  utimesSync(path, new Date(), new Date())
  expect(readAccessLog(dir, id, current)).toBeUndefined()
  expect(listAccessLogs(dir, current)).toEqual([])
  removeExpiredLogs(dir)
  saveAccessLogs()
  await stopRelay(id)
  await restoreRelays(dir)
  expect(existsSync(path)).toBe(false)
  allow('new.example')
  expect(readAccessLog(dir, id, current)).toMatchObject({
    startedAt: Date.now(),
    hosts: [{ host: 'new.example', count: 1 }],
  })
})

test('Expired names make room for new ones even while the log cannot be saved', () => {
  const start = Date.now()
  for (let index = 0; index < 200; index++) refuse(`host-${index}.example`)
  saveAccessLogs()
  setSystemTime(new Date(start + 50 * dayMs))
  chmodSync(dirname(path), 0o500)
  allow('allowed.example')
  saveAccessLogs()
  setSystemTime(new Date(start + 91 * dayMs))
  removeExpiredLogs(dir)
  refuse('new.example')
  chmodSync(dirname(path), 0o700)
  expect(countOf('new.example', false)).toBe(1)
  expect(countOf('*', false)).toBeUndefined()
})

test('A log that cannot be written never stops the connection', async () => {
  await Bun.write(dir + '/isolation-log', 'not a folder')
  expect(() => allow('api.example')).not.toThrow()
  expect(() => saveAccessLogs()).not.toThrow()
  rmSync(dir + '/isolation-log')
  saveAccessLogs()
  expect(savedCounts()).toEqual([['api.example', 1]])
})

test('Only agent IDs name a log', () => {
  allow('api.example')
  saveAccessLogs()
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

test('agy の自動送信先への再試行はまとめて保存し、別の接続は遅らせない', async () => {
  const agy = { ...agent, provider: 'agy' as const }
  const host = 'play.googleapis.com'
  recordAccess(dir, agy, host, false)
  saveAccessLogs()
  recordAccess(dir, agy, host, false)
  recordAccess(dir, agy, host, false)
  await Bun.sleep(1200)
  expect(JSON.parse(readFileSync(path, 'utf8')).hosts[0].count).toBe(1)
  expect(readAccessLog(dir, id, current)?.hosts[0].count).toBe(3)
  recordAccess(dir, agy, 'example.org', false)
  await Bun.sleep(1200)
  expect(JSON.parse(readFileSync(path, 'utf8')).hosts).toMatchObject([
    { host, count: 3 },
    { host: 'example.org', count: 1 },
  ])
})
