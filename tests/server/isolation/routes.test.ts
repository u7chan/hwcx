import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { HistoryEvents } from '../../../src/server/conversation/events'
import { matchesIsolatedCommand } from '../../../src/server/isolation/container'
import { isolationRoutes } from '../../../src/server/isolation/routes'
import {
  readClaudeToken,
  saveClaudeToken,
  setIsolationEnabled,
} from '../../../src/server/isolation/settings'
import type { TokenCheck } from '../../../src/server/isolation/token-check'
import { destinations } from '../../../src/server/messaging/messages'
import { findTarget, removeAgent, savedAgents } from '../../../src/server/projects/agents'
import { createLauncher } from '../../../src/server/projects/launch'
import { launchCommand } from '../../../src/server/providers/commands'
import { providerOf } from '../../../src/server/providers/providers'
import { createSandbox } from '../../helpers'

const token = 'sk-ant-oat01-' + 'a'.repeat(40)
const request = {
  provider: 'claude',
  folder: 'apps/drum-pad',
  createsFolder: true,
  shown: [{ path: 'assets', directOnly: false }],
  task: ' Build a drum pad ',
}

let dir: string
let root: string
let tokenCheck: TokenCheck
let builds: number
let app: ReturnType<typeof isolationRoutes>

beforeEach(async () => {
  dir = await createSandbox()
  root = dir + '/sandbox'
  await Bun.write(root + '/apps/old/index.html', 'old')
  await Bun.write(root + '/assets/logo.svg', 'logo')
  tokenCheck = 'valid'
  builds = 0
  const events = new HistoryEvents()
  app = isolationRoutes(dir, {
    launch: createLauncher(dir, async () => 't1', events),
    events,
    checkToken: async () => tokenCheck,
    buildImage: async () => {
      builds++
      return 'image'
    },
  })
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function send(method: string, path: string, body?: unknown) {
  const response = await app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

function enable() {
  setIsolationEnabled(dir, true)
  saveClaudeToken(dir, token)
}

test('The token is checked, stored encrypted, and never returned', async () => {
  expect((await send('GET', '/isolation')).body).toEqual({
    claude: { enabled: false, agreed: false },
  })
  await send('PUT', '/isolation', { enabled: true })
  expect(builds).toBe(1)
  tokenCheck = 'invalid'
  expect((await send('PUT', '/isolation/token', { token })).status).toBe(400)
  tokenCheck = 'unconfirmed'
  expect((await send('PUT', '/isolation/token', { token })).status).toBe(503)
  expect((await send('PUT', '/isolation/token', { token: 'sk-ant-api03-key' })).status).toBe(400)
  expect(readClaudeToken(dir)).toBeUndefined()
  tokenCheck = 'valid'
  const wrapped = token.slice(0, 20) + '\n' + token.slice(20)
  const saved = await send('PUT', '/isolation/token', { token: wrapped })
  expect(saved.body.claude).toEqual({
    enabled: true,
    agreed: true,
    tokenRegisteredAt: expect.any(Number),
  })
  expect(readClaudeToken(dir)).toBe(token)
  expect(readFileSync(dir + '/isolation.json', 'utf8')).not.toContain(token)
})

test('Turning the mode off withholds the token and keeps it registered', async () => {
  enable()
  await send('PUT', '/isolation', { enabled: false })
  expect(readClaudeToken(dir)).toBeUndefined()
  await send('PUT', '/isolation', { enabled: true })
  expect(readClaudeToken(dir)).toBe(token)
  await send('DELETE', '/isolation/token')
  expect((await send('GET', '/isolation')).body).toEqual({
    claude: { enabled: true, agreed: true },
  })
})

test('An isolated agent gets its own folder, a copy of the shown ones, and the task', async () => {
  enable()
  const { status, body } = await send('POST', '/agents/claude/isolated-agents', request)
  expect(status).toBe(201)
  const agent = savedAgents(dir).find(({ id }) => id === body.id)!
  expect(agent).toMatchObject({
    name: 'drum-pad',
    worktreeId: 'main',
    permissionMode: 'bypass',
    isolation: {
      sourceAgentId: 'claude',
      folder: 'apps/drum-pad',
      shown: request.shown,
      unsentTask: 'Build a drum pad',
    },
  })
  const agentDir = dir + '/isolated/' + agent.id
  expect(existsSync(root + '/apps/drum-pad')).toBe(true)
  expect(existsSync(agentDir + '/view/assets/logo.svg')).toBe(true)
  expect(existsSync(agentDir + '/view/apps/old')).toBe(false)
  removeAgent(dir, agent.id)
  expect(existsSync(agentDir)).toBe(false)
  expect(existsSync(root + '/apps/drum-pad')).toBe(true)
})

test('Nothing is created while the mode is off or without a token', async () => {
  expect((await send('POST', '/agents/claude/isolated-agents', request)).status).toBe(409)
  setIsolationEnabled(dir, true)
  expect((await send('POST', '/agents/claude/isolated-agents', request)).status).toBe(409)
  expect(existsSync(root + '/apps/drum-pad')).toBe(false)
  expect(savedAgents(dir)).toHaveLength(3)
})

test('Folders outside the project, links, and folders in use are refused', async () => {
  enable()
  mkdirSync(dir + '/outside')
  symlinkSync(dir + '/outside', root + '/apps/link')
  const post = async (changes: object) =>
    (await send('POST', '/agents/claude/isolated-agents', { ...request, ...changes })).status
  for (const folder of ['', '../outside', '/etc', 'apps/../x', 'apps/node_modules', '.git/x'])
    expect(await post({ folder })).toBe(400)
  expect(await post({ shown: [{ path: '../outside', directOnly: false }] })).toBe(400)
  expect(await post({ provider: 'codex' })).toBe(400)
  expect(await post({ folder: 'apps/link', createsFolder: false })).toBe(409)
  expect(await post({ folder: 'apps/link/x' })).toBe(409)
  expect(await post({ folder: 'apps/old' })).toBe(409)
  expect(await post({})).toBe(201)
  expect(await post({ createsFolder: false })).toBe(409)
  expect(await post({ folder: 'apps', createsFolder: false })).toBe(409)
  expect(await post({ folder: 'apps/another' })).toBe(201)
})

test('Requests for overlapping folders at the same time leave only one', async () => {
  enable()
  const post = (folder: string) =>
    send('POST', '/agents/claude/isolated-agents', { ...request, folder, createsFolder: false })
  const results = await Promise.all([post('apps/old'), post('apps/old'), post('apps')])
  expect(results.map(({ status }) => status).sort()).toEqual([201, 409, 409])
  expect(savedAgents(dir).filter(({ isolation }) => isolation)).toHaveLength(1)
})

test('An isolated agent cannot delegate, be messaged, or read the usual history', async () => {
  enable()
  const { body } = await send('POST', '/agents/claude/isolated-agents', request)
  expect((await send('POST', `/agents/${body.id}/isolated-agents`, request)).status).toBe(404)
  expect(destinations(dir).map(({ id }) => id)).not.toContain(body.id)
  const target = findTarget(dir, body.id)!
  const definition = providerOf(target)
  expect(definition.projectThreads).toBeUndefined()
  const home = dir + '/isolated/' + body.id + '/home/.claude'
  const sessionId = crypto.randomUUID()
  await Bun.write(home + '/sessions/7.json', JSON.stringify({ cwd: root, pid: 7, sessionId }))
  expect(await definition.session({ pid: 4321, title: '' }, root)).toBe(sessionId)
})

test('A running container is recognized by its name and launch settings', async () => {
  enable()
  const { body } = await send('POST', '/agents/claude/isolated-agents', request)
  const target = findTarget(dir, body.id)!
  const container = ['docker', 'run', '--name', target.name, 'image:1']
  const command = [...container, ...launchCommand(target), '--resume', 'x']
  expect(matchesIsolatedCommand(target, command)).toBe(true)
  expect(matchesIsolatedCommand({ ...target, model: 'opus' }, command)).toBe(false)
  expect(matchesIsolatedCommand({ ...target, name: 'other' }, command)).toBe(false)
  expect(matchesIsolatedCommand(target, launchCommand(target))).toBe(false)
})
