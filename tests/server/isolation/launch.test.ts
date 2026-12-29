import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import type { Isolation } from '../../../src/shared/isolation'
import {
  matchesIsolatedCommand,
  prepareIsolatedCommand,
  removeContainer,
} from '../../../src/server/isolation/container'
import { relayDir, startRelay } from '../../../src/server/isolation/relays'
import { saveClaudeToken, setIsolationEnabled } from '../../../src/server/isolation/settings'
import type { Target } from '../../../src/server/projects/agents'
import { createSandbox } from '../../helpers'

const id = 'c'.repeat(24)
const token = 'sk-ant-oat01-' + 'z'.repeat(40)
const folder = 'my "app", v2'
const originalPath = process.env.PATH
let dir: string
let cwd: string
let agentDir: string
let agent: Target & { isolation: Isolation & { dir: string } }

beforeEach(async () => {
  dir = realpathSync(await createSandbox())
  cwd = dir + '/sandbox'
  agentDir = dir + '/isolated/' + id
  mkdirSync(agentDir + '/view', { recursive: true })
  mkdirSync(`${cwd}/${folder}`)
  mkdirSync(dir + '/bin')
  writeFileSync(
    dir + '/bin/docker',
    `#!/bin/sh
base=$(dirname "$0")/..
case "$1 $2" in
  'container ls') echo "$5" >> "$base/filters"; cat "$base/running" 2>/dev/null; exit 0 ;;
  'rm -f') rm "$base/running" ;;
esac`,
  )
  writeFileSync(dir + '/bin/claude', Buffer.alloc(20_000))
  for (const name of ['docker', 'claude']) chmodSync(`${dir}/bin/${name}`, 0o755)
  process.env.PATH = dir + '/bin:' + originalPath
  setIsolationEnabled(dir, 'claude', true)
  saveClaudeToken(dir, token)
  const isolation = { sourceAgentId: 'claude', folder, shown: [], dir: agentDir }
  agent = { id, cli: 'claude', cwd, name: 'hwcx-' + id, isolation }
})

afterEach(async () => {
  try {
    await removeContainer(agent)
  } finally {
    process.env.PATH = originalPath
    rmSync(dir, { recursive: true, force: true })
  }
})

function mountsIn(command: string[]) {
  return command
    .filter((_, index) => command[index - 1] === '--mount')
    .map((option) => {
      const fields = option
        .slice(1, -1)
        .split('","')
        .map((field) => field.replaceAll('""', '"'))
      const valueOf = (name: string) =>
        fields.find((field) => field.startsWith(name + '='))!.slice(name.length + 1)
      return {
        source: valueOf('source'),
        target: valueOf('target'),
        writable: !fields.includes('readonly'),
      }
    })
}

const launch = async (resumedThread?: string) => prepareIsolatedCommand(agent, resumedThread, dir)

function claimCredentials() {
  return fetch('http://hwcx/credentials', { unix: relayDir(dir, id) + '/relay.sock' })
}

test('A container starts without a network, privileges, or a writable root', async () => {
  const command = await launch()
  expect(command.slice(0, 2)).toEqual(['docker', 'run'])
  expect(command).toContain('--read-only')
  const valueOf = (option: string) => command[command.indexOf(option) + 1]
  expect({
    network: valueOf('--network'),
    droppedCapabilities: valueOf('--cap-drop'),
    security: valueOf('--security-opt'),
    processes: valueOf('--pids-limit'),
    user: valueOf('--user'),
  }).toEqual({
    network: 'none',
    droppedCapabilities: 'ALL',
    security: 'no-new-privileges',
    processes: '512',
    user: `${process.getuid!()}:${process.getgid!()}`,
  })
})

test('Only the work folder and the home are writable, and the project itself is not shown', async () => {
  const command = await launch()
  const quoted = cwd + '/my ""app"", v2'
  expect(command).toContain(`"type=bind","source=${quoted}","target=${quoted}"`)
  const mounts = mountsIn(command)
  const writable = mounts.filter((mount) => mount.writable)
  expect(writable).toHaveLength(2)
  expect(writable).toContainEqual({
    source: `${cwd}/${folder}`,
    target: `${cwd}/${folder}`,
    writable: true,
  })
  expect(writable).toContainEqual({
    source: agentDir + '/home',
    target: '/home/agent',
    writable: true,
  })
  const sourceOf = Object.fromEntries(mounts.map(({ source, target }) => [target, source]))
  expect(sourceOf).toMatchObject({
    [cwd]: agentDir + '/view',
    [dir + '/attachments']: agentDir + '/attachments',
    '/relay': relayDir(dir, id),
  })
  expect(sourceOf).not.toHaveProperty('/generated')
  expect(mounts.map(({ source }) => source)).not.toContain(cwd)
  expect(mounts.every(({ source }) => existsSync(source))).toBe(true)
})

test('Secrets and packages in the work folder are covered after the folder is mounted', async () => {
  await Bun.write(`${cwd}/${folder}/.env`, 'SECRET=1')
  await Bun.write(`${cwd}/${folder}/node_modules/a.js`, 'a')
  const mounts = mountsIn(await launch())
  const position = (path: string) => mounts.findIndex(({ target }) => target === `${cwd}/${path}`)
  const work = position(folder)
  const secret = position(folder + '/.env')
  const packages = position(folder + '/node_modules')
  expect(Math.min(secret, packages)).toBeGreaterThan(work)
  expect(readFileSync(mounts[secret]!.source, 'utf8')).toBe('')
  expect(statSync(mounts[packages]!.source).isDirectory()).toBe(true)
})

test('A work folder replaced by a link is not mounted', async () => {
  mkdirSync(dir + '/outside')
  renameSync(`${cwd}/${folder}`, cwd + '/moved')
  symlinkSync(dir + '/outside', `${cwd}/${folder}`)
  await expect(launch()).rejects.toThrow('フォルダーとして開けません')
})

test('The token is handed over once through the relay and never put in the command', async () => {
  const command = await launch()
  expect(command.join(' ')).not.toContain(token)
  expect(await (await claimCredentials()).json()).toEqual({
    env: { CLAUDE_CODE_OAUTH_TOKEN: token },
  })
  expect((await claimCredentials()).status).toBe(404)
})

test('Settings are rebuilt for each launch and readable only by the owner', async () => {
  await Bun.write(agentDir + '/config/replaced/old.json', 'old')
  const config = mountsIn(await launch()).find(({ target }) => target === '/opt/hwcx/config')!
  expect(existsSync(config.source + '/replaced/old.json')).toBe(false)
  expect(statSync(config.source + '/replaced/.claude/settings.json').mode & 0o777).toBe(0o600)
})

test('Files made by tools are shown only to an agent that has tools', async () => {
  agent.isolation.tools = [{ server: 'media', url: 'http://127.0.0.1:1/mcp', tools: ['draw'] }]
  expect(mountsIn(await launch())).toContainEqual({
    source: agentDir + '/generated',
    target: '/generated',
    writable: false,
  })
})

test('Turning the browser off covers it and limits every program the agent starts', async () => {
  const usual = await launch()
  expect(mountsIn(usual).map(({ target }) => target)).not.toContain('/opt/ms-playwright')
  expect(usual).not.toContain('/opt/hwcx/limit-programs.py')
  agent.isolation.browserDisabled = true
  for (const command of [await launch(), await launch('thread-1')]) {
    const cover = mountsIn(command).find(({ target }) => target === '/opt/ms-playwright')!
    expect(cover.writable).toBe(false)
    expect(readdirSync(cover.source)).toEqual([])
    const program = command.indexOf('claude')
    expect(command.slice(program - 5, program)).toEqual([
      'python3',
      '-I',
      '-S',
      '/opt/hwcx/limit-programs.py',
      '/usr:/opt/hwcx',
    ])
    expect(matchesIsolatedCommand(agent, command)).toBe(true)
  }
})

test('The first task is not sent again when a conversation is resumed', async () => {
  agent.isolation.unsentTask = 'Build a drum pad'
  expect((await launch()).at(-1)).toBe('Build a drum pad')
  const resumed = await launch('thread-1')
  expect(resumed).toContain('thread-1')
  expect(resumed).not.toContain('Build a drum pad')
})

test('Launching replaces a container that is still running', async () => {
  writeFileSync(dir + '/running', '0123456789ab')
  await launch()
  expect(existsSync(dir + '/running')).toBe(false)
})

test('Removing a container closes its relay and also covers its history readers', async () => {
  await startRelay(dir, { id, cli: 'claude' })
  expect((await claimCredentials()).status).toBe(404)
  await removeContainer(agent)
  await expect(claimCredentials()).rejects.toThrow()
  const pattern = new RegExp(
    readFileSync(dir + '/filters', 'utf8')
      .trim()
      .slice('name='.length),
  )
  const matches = (name: string) => pattern.test('/' + name)
  expect(matches(agent.name)).toBe(true)
  expect(matches(agent.name + '-reader-1')).toBe(true)
  expect(matches(agent.name + '1')).toBe(false)
  expect(matches('x' + agent.name)).toBe(false)
})
