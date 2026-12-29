import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, readdirSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { HistoryEvents } from '../../../src/server/conversation/events'
import {
  generatedImageAt,
  generatedImageFile,
} from '../../../src/server/conversation/generated-images'
import { recordAccess, saveAccessLogs } from '../../../src/server/isolation/access-log'
import { claudeCli } from '../../../src/server/isolation/claude-cli'
import { matchesIsolatedCommand } from '../../../src/server/isolation/container'
import { createIsolatedAgent } from '../../../src/server/isolation/create-agent'
import { startRelay, stopRelay, relayDir } from '../../../src/server/isolation/relays'
import { isolationRoutes } from '../../../src/server/isolation/routes'
import {
  readClaudeToken,
  readIsolationSettings,
  saveClaudeToken,
  setIsolationEnabled,
} from '../../../src/server/isolation/settings'
import type { TokenCheck } from '../../../src/server/isolation/token-check'
import { recordCall, readToolLog } from '../../../src/server/isolation/tool-log'
import { writeRemoteMcp } from '../../../src/server/mcp/remote-registry'
import { destinations } from '../../../src/server/messaging/messages'
import {
  findTarget,
  removeAgent,
  savedAgents,
  updateAgent,
} from '../../../src/server/projects/agents'
import { createLauncher } from '../../../src/server/projects/launch'
import { launchCommand } from '../../../src/server/providers/commands'
import { providerOf } from '../../../src/server/providers/providers'
import { isolationUnavailableReason } from '../../../src/shared/isolation'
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
  setIsolationEnabled(dir, 'claude', true)
  saveClaudeToken(dir, token)
}

test('The token is checked, stored encrypted, and never returned', async () => {
  expect((await send('GET', '/isolation')).body.claude).toEqual({ enabled: false, agreed: false })
  await send('PUT', '/isolation', { provider: 'claude', enabled: true })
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
  await send('PUT', '/isolation', { provider: 'claude', enabled: false })
  expect(readClaudeToken(dir)).toBeUndefined()
  await send('PUT', '/isolation', { provider: 'claude', enabled: true })
  expect(readClaudeToken(dir)).toBe(token)
  await send('DELETE', '/isolation/token')
  expect((await send('GET', '/isolation')).body.claude).toEqual({ enabled: true, agreed: true })
})

test('Each CLI is turned on separately without losing the token', async () => {
  enable()
  expect((await send('PUT', '/isolation', { provider: 'other', enabled: true })).status).toBe(400)
  const { body } = await send('PUT', '/isolation', { provider: 'agy', enabled: true })
  expect(body).toMatchObject({ claude: { enabled: true }, agy: { enabled: true, agreed: true } })
  expect(readClaudeToken(dir)).toBe(token)
  await send('PUT', '/isolation', { provider: 'agy', enabled: false })
  const agyRequest = { ...request, provider: 'agy' }
  const refused = await send('POST', '/agents/claude/isolated-agents', agyRequest)
  expect(refused).toMatchObject({ status: 409, body: { error: expect.stringContaining('オフ') } })
  await send('DELETE', '/isolation/token')
  expect(readIsolationSettings(dir, false)).toEqual({
    claude: { enabled: true, agreed: true },
    agy: { enabled: false, agreed: true, loggedIn: false },
    codex: { enabled: false, agreed: false },
  })
})

test('Antigravity needs its usual login', () => {
  setIsolationEnabled(dir, 'agy', true)
  const reason = (loggedIn: boolean) =>
    isolationUnavailableReason(readIsolationSettings(dir, loggedIn), 'agy')
  expect(reason(false)).toContain('ログイン')
  expect(reason(true)).toBeUndefined()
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

test('The choice to turn the browser off is saved with the agent', async () => {
  enable()
  const post = (changes: object) =>
    send('POST', '/agents/claude/isolated-agents', { ...request, ...changes })
  expect((await post({ browserDisabled: 'yes' })).status).toBe(400)
  const { body } = await post({ browserDisabled: true })
  expect(findTarget(dir, body.id)?.isolation?.browserDisabled).toBe(true)
  const usual = await post({ folder: 'apps/usual', browserDisabled: false })
  expect(findTarget(dir, usual.body.id)?.isolation?.browserDisabled).toBeUndefined()
})

test('Nothing is created while the mode is off or without a token', async () => {
  expect((await send('POST', '/agents/claude/isolated-agents', request)).status).toBe(409)
  setIsolationEnabled(dir, 'claude', true)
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
  expect(await post({ provider: 'other' })).toBe(400)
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
  expect(matchesIsolatedCommand(target, ['other', ...command.slice(1)])).toBe(false)
})

test('An isolated Antigravity reads the conversation and images from its own home', async () => {
  const source = { agent: savedAgents(dir).find(({ id }) => id === 'agy')!, root }
  const launch = createLauncher(dir, async () => 't1', new HistoryEvents())
  const { agent } = await createIsolatedAgent(
    dir,
    source,
    { ...request, tools: [], provider: 'agy' as const },
    launch,
  )
  const target = findTarget(dir, agent.id)!
  const definition = providerOf(target)
  const id = crypto.randomUUID()
  expect(await definition.session({ pid: 1, title: `agy ${id} 0 0 0 []` }, root)).toBe(id)
  const brain = dir + '/isolated/' + agent.id + '/home/.gemini/antigravity-cli/brain/' + id
  const image = `/home/agent/.gemini/antigravity-cli/brain/${id}/cat.png`
  const rows = [
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '<USER_REQUEST>\nhi\n</USER_REQUEST>' },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: `![cat](file://${image})` },
  ]
  await Bun.write(
    brain + '/.system_generated/logs/transcript.jsonl',
    rows.map((row) => JSON.stringify(row)).join('\n'),
  )
  await Bun.write(brain + '/cat.png', 'png')
  expect(await definition.resumableThread(id, root)).toBe(id)
  const history = await definition.readHistory(id, target, false)
  const url = `/api/conversation/generated-images/agy-${agent.id}/${id}/cat.png`
  expect(history!.messages[1]!.images).toEqual([url])
  expect(generatedImageAt(image, target)?.url).toBe(url)
  expect(generatedImageFile('agy-' + agent.id, id, 'cat.png', dir)!.name).toBe(brain + '/cat.png')
  expect(generatedImageFile('agy-../x', id, 'cat.png', dir)).toBeNull()
})

test('Access logs are listed without their hosts and opened one at a time', async () => {
  enable()
  const { body } = await send('POST', '/agents/claude/isolated-agents', request)
  const agent = savedAgents(dir).find(({ id }) => id === body.id)!
  expect((await send('GET', '/isolation/logs/' + agent.id)).status).toBe(404)
  recordAccess(dir, agent, 'other.example', false)
  saveAccessLogs()
  const list = await send('GET', '/isolation/logs')
  expect(list.body).toEqual([
    expect.objectContaining({ agentId: agent.id, name: 'drum-pad', ended: false, hostCount: 1 }),
  ])
  expect(list.body[0].hosts).toBeUndefined()
  const detail = await send('GET', '/isolation/logs/' + agent.id)
  expect(detail.body.hosts).toMatchObject([{ host: 'other.example', allowed: false }])
  expect((await send('GET', '/isolation/logs/' + 'b'.repeat(24))).status).toBe(404)
})

test('Only tools of registered and enabled servers can be given to an isolated agent', async () => {
  enable()
  const url = 'http://192.0.2.10:8000/mcp'
  writeRemoteMcp(dir, [
    { name: 'media', url },
    { name: 'off', url, enabled: false },
  ])
  const create = (tools: unknown, folder: string) =>
    send('POST', '/agents/claude/isolated-agents', { ...request, folder, tools })
  const media = { server: 'media', url, tools: ['draw'] }
  for (const tools of [
    'media',
    [{ ...media, tools: [] }],
    [{ ...media, tools: [1] }],
    [{ ...media, url: undefined }],
    [{ ...media, descriptions: { draw: 1 } }],
    [{ ...media, descriptions: null }],
    [media, media],
  ])
    expect((await create(tools, 'apps/refused')).status).toBe(400)
  const changed = { url: 'http://192.0.2.99/mcp' }
  for (const difference of [{ server: 'off' }, { server: 'other' }, changed])
    expect((await create([{ ...media, ...difference }], 'apps/refused')).status).toBe(409)
  expect(existsSync(root + '/apps/refused')).toBe(false)
  const descriptions = { draw: 'Draws\n an image', erase: 'Not chosen' }
  const { body } = await create([{ ...media, descriptions }], 'apps/with-tools')
  expect(body.isolation.tools).toEqual([{ ...media, descriptions: { draw: 'Draws an image' } }])
  const target = findTarget(dir, body.id)!
  const isolated = { ...target, isolation: target.isolation! }
  const options = claudeCli.options(isolated, { dir })
  expect(JSON.parse(options[options.indexOf('--mcp-config') + 1]!)).toEqual({
    mcpServers: { media: { type: 'http', url: 'http://127.0.0.1:3128/mcp/media' } },
  })
  expect(options.join('\n')).toContain('`draw`（media）: Draws an image')
  const plain = (await create([], 'apps/plain')).body
  expect(plain.isolation.tools).toBeUndefined()
})

test('Tool calls appear in the log without their input, which is opened one at a time', async () => {
  enable()
  const url = 'http://192.0.2.10:8000/mcp'
  writeRemoteMcp(dir, [{ name: 'media', url }])
  const tools = [{ server: 'media', url, tools: ['draw'] }]
  const { body } = await send('POST', '/agents/claude/isolated-agents', { ...request, tools })
  const agent = savedAgents(dir).find(({ id }) => id === body.id)!
  recordAccess(dir, agent, 'allowed.example', true)
  const path = '/isolation/logs/' + agent.id
  expect((await send('GET', path)).body).toMatchObject({ callCount: 0, calls: [] })
  const callId = recordCall(dir, agent, { server: 'media', tool: 'draw', input: { prompt: 'cat' } })
  const { body: log } = await send('GET', path)
  expect(log).toMatchObject({ callCount: 1, calls: [{ id: callId, tool: 'draw' }] })
  expect(JSON.stringify(log)).not.toContain('cat')
  expect((await send('GET', `${path}/calls/${callId}`)).body).toMatchObject({
    input: [{ name: 'prompt', value: 'cat' }],
  })
  expect((await send('GET', path + '/calls/x')).status).toBe(404)
  removeAgent(dir, agent.id)
  saveAccessLogs()
  rmSync(`${dir}/isolation-log/${agent.id}.json`)
  const [ended] = (await send('GET', '/isolation/logs')).body
  expect(ended).toMatchObject({ name: 'drum-pad', ended: true, callCount: 1, hostCount: 0 })
  expect(ended.calls).toBeUndefined()
})

test('An agent can name one new root folder without seeing sibling projects or files', async () => {
  enable()
  await Bun.write(root + '/AGENTS.md', 'rules')
  await Bun.write(root + '/other.txt', 'private')
  symlinkSync('AGENTS.md', root + '/CLAUDE.md')
  const listed = await send('GET', '/agents/claude/folders')
  expect(listed.body.fileNames).not.toContain('CLAUDE.md')
  expect(listed.body.fileNames).toContain('AGENTS.md')
  const input = {
    ...request,
    folder: '',
    createsFolder: false,
    agentCreatesFolder: true,
    shown: [{ path: 'AGENTS.md', directOnly: true, file: true }],
  }
  const path = '/agents/claude/isolated-agents'
  expect((await send('POST', path, { ...input, agentCreatesFolder: false })).status).toBe(400)
  expect((await send('POST', path, { ...input, folder: 'apps' })).status).toBe(400)
  const { status, body } = await send('POST', path, input)
  expect(status).toBe(201)
  const id = body.id
  const view = dir + '/isolated/' + id + '/view'
  expect(readFileSync(view + '/AGENTS.md', 'utf8')).toBe('rules')
  expect(existsSync(view + '/other.txt')).toBe(false)
  expect(existsSync(view + '/apps')).toBe(false)
  await startRelay(dir, { id, cli: 'claude' })
  async function create(name: string) {
    const response = await fetch('http://localhost/folder', {
      unix: relayDir(dir, id) + '/relay.sock',
      method: 'POST',
      headers: { 'X-Folder': name },
    })
    return response.status
  }
  try {
    const read = await fetch('http://localhost/folder', {
      unix: relayDir(dir, id) + '/relay.sock',
      headers: { 'X-Folder': 'by-get' },
    })
    expect(read.status).toBe(403)
    const agent = savedAgents(dir).find((a) => a.id === id)!
    recordAccess(dir, agent, 'example.com', true)
    saveAccessLogs()
    recordCall(dir, agent, { server: 'media', tool: 'draw', input: {} })
    for (const name of [
      '-rf',
      '../escape',
      'apps',
      'AGENTS.md',
      'node_modules',
      'apps/child',
      '.git',
    ])
      expect(await create(name)).toBe(409)
    expect(await create('new-game')).toBe(201)
    expect(await create('second')).toBe(409)
    expect(readToolLog(dir, id)?.folder).toBe('new-game')
    expect((await send('GET', '/isolation/logs/' + id)).body.folder).toBe('new-game')
    expect(existsSync(view + '/new-game')).toBe(true)
    expect(existsSync(root + '/new-game')).toBe(true)
    expect(readFileSync(root + '/apps/old/index.html', 'utf8')).toBe('old')
    expect(savedAgents(dir).find((agent) => agent.id === id)?.isolation?.folder).toBe('new-game')
  } finally {
    await stopRelay(id)
  }
})

test('Failed preparation removes the empty temporary output directory', async () => {
  const source = { agent: savedAgents(dir)[0]!, root }
  const launch = createLauncher(dir, async () => 't1', new HistoryEvents())
  await Bun.write(dir + '/isolated', 'blocked')
  const before = readdirSync(root)
  await expect(
    createIsolatedAgent(
      dir,
      source,
      {
        ...request,
        provider: 'claude',
        agentCreatesFolder: true,
        folder: '',
        createsFolder: false,
        tools: [],
      },
      launch,
    ),
  ).rejects.toThrow()
  expect(readdirSync(root)).toEqual(before)
})

test('a paused parent can create an isolated agent without becoming a messaging destination', async () => {
  enable()
  updateAgent(dir, 'claude', { paused: true })
  const { status, body } = await send('POST', '/agents/claude/isolated-agents', request)
  expect(status).toBe(201)
  expect(findTarget(dir, body.id)?.isolation?.sourceAgentId).toBe('claude')
  expect(findTarget(dir, body.id)?.paused).toBeUndefined()
  expect(findTarget(dir, 'claude')?.paused).toBe(true)
  expect(destinations(dir).map(({ id }) => id)).not.toContain('claude')
})
