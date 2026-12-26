import { afterEach, beforeEach, expect, test } from 'bun:test'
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
import type { HostAccess } from '../../../src/shared/access-log'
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

test('A log continues after a restart', () => {
  openAccessLog(dir, agent).record('one.example', true)
  closeAccessLog(id)
  openAccessLog(dir, agent).record('one.example', true)
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([{ count: 2 }])
})

test('A log that cannot be read is kept, and later connections are added once it can', () => {
  openAccessLog(dir, agent).record('one.example', true)
  closeAccessLog(id)
  chmodSync(path, 0)
  const log = openAccessLog(dir, agent)
  log.record('one.example', true)
  log.save()
  expect(() => readAccessLog(dir, id, current)).toThrow()
  expect(listAccessLogs(dir, current)).toEqual([])
  chmodSync(path, 0o600)
  expect(readAccessLog(dir, id, current)?.hosts).toMatchObject([{ count: 2 }])
  closeAccessLog(id)
  expect(JSON.parse(readFileSync(path, 'utf8')).hosts).toMatchObject([{ count: 2 }])
})

test('Files with an unexpected shape neither stop the relay nor get replaced', async () => {
  mkdirSync(dir + '/isolation-log')
  for (const content of ['{', 'null', '[]', '{"hosts":{}}', '{"hosts":[null]}']) {
    writeFileSync(path, content)
    await startRelay(dir, { id, cli: 'claude' })
    await stopRelay(id)
    expect(readFileSync(path, 'utf8')).toBe(content)
  }
})

test('A recorder left over from an earlier launch adds to the current log', () => {
  const old = openAccessLog(dir, agent)
  old.record('one.example', true)
  closeAccessLog(id)
  const next = openAccessLog(dir, agent)
  next.record('one.example', true)
  next.save()
  old.record('late.example', false)
  old.save()
  expect(readAccessLog(dir, id, current)?.hosts.map(({ host, count }) => [host, count])).toEqual(
    expect.arrayContaining([
      ['one.example', 2],
      ['late.example', 1],
    ]),
  )
})

test('Endless new hosts are gathered into one entry', () => {
  const log = openAccessLog(dir, agent)
  for (let index = 0; index < 250; index++) log.record(`host-${index}.example`, false)
  log.record('host-0.example', false)
  const { hosts } = readAccessLog(dir, id, current)!
  expect(hosts).toHaveLength(201)
  expect(hosts.find(({ host }) => host === '*')?.count).toBe(50)
  expect(hosts.find(({ host }) => host === 'host-0.example')?.count).toBe(2)
  log.record('a'.repeat(5000), false)
  log.save()
  expect(readAccessLog(dir, id, current)?.hosts).toHaveLength(201)
  expect(statSync(path).size).toBeLessThan(30_000)
})

test('Logs outlive the agent under its last name', () => {
  openAccessLog(dir, agent).record('api.example', true)
  closeAccessLog(id)
  writeSettings(dir + '/agent-names.json', { ['sandbox/' + id]: 'Last name' })
  removeAgent(dir, id)
  expect(listAccessLogs(dir, none)).toMatchObject([{ name: 'Last name', ended: true }])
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

test('Expiry follows the last connection, not when the file was touched', () => {
  const daysAgo = (days: number) => Date.now() - days * dayMs
  const access = (host: string, days: number): HostAccess => ({
    host,
    allowed: true,
    count: 1,
    lastAt: daysAgo(days),
  })
  const write = (startedDaysAgo: number, hosts: HostAccess[]) => {
    const { isolation, id: _id, ...info } = agent
    mkdirSync(dir + '/isolation-log', { recursive: true })
    const log = { ...info, folder: isolation.folder, startedAt: daysAgo(startedDaysAgo), hosts }
    writeSettings(path, log)
  }
  write(200, [access('old.example', 91), access('recent.example', 89)])
  utimesSync(path, new Date(0), new Date(0))
  expect(readAccessLog(dir, id, none)?.hosts).toMatchObject([{ host: 'recent.example' }])
  removeExpiredLogs(dir)
  expect(readFileSync(path, 'utf8')).not.toContain('old.example')
  write(200, [access('old.example', 91)])
  expect(readAccessLog(dir, id, none)).toBeUndefined()
  openAccessLog(dir, agent)
  closeAccessLog(id)
  removeExpiredLogs(dir)
  expect(existsSync(path)).toBe(false)
  openAccessLog(dir, agent).record('new.example', true)
  expect(readAccessLog(dir, id, current)?.hosts).toHaveLength(1)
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
