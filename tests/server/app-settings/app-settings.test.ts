import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import { readLastChoices } from '../../../src/server/app-settings/last-choices'
import { savedAgents } from '../../../src/server/projects/agents'
import { writeSettings } from '../../../src/server/settings'
import { defaultAppSettings } from '../../../src/shared/app-settings'
import { createSandbox, submit } from '../../helpers'

let dir: string
let savedCompactions: number[]
let failsToSaveCompaction: boolean
let request: (method: string, path: string, body?: unknown) => Promise<Response>

beforeEach(async () => {
  dir = await createSandbox()
  savedCompactions = []
  failsToSaveCompaction = false
  const app = createApi(dir, {
    saveStandardCompaction: async (window) => {
      if (failsToSaveCompaction) throw new Error('broken settings')
      savedCompactions.push(window)
    },
  })
  expect((await app.request('/settings')).status).toBe(401)
  expect((await app.request('/last-choices')).status).toBe(401)
  const cookie = (await submit(app, 'register')).headers.get('set-cookie')!.split(';')[0]!
  const headers = { cookie, origin: 'http://localhost', 'Content-Type': 'application/json' }
  request = async (method, path, body) =>
    app.request(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const settings = async () => (await request('GET', '/settings')).json()

test('changing one setting keeps the others, including the ones already saved', async () => {
  expect(await settings()).toEqual(defaultAppSettings)
  writeSettings(dir + '/settings.json', { autoStartAgents: true })
  expect(await settings()).toEqual({ ...defaultAppSettings, autoStartAgents: true })
  await request('PATCH', '/settings', { title: 'Home' })
  const changed = await request('PATCH', '/settings', { usageDisplay: 'hidden', splitDiff: true })
  const expected = {
    ...defaultAppSettings,
    autoStartAgents: true,
    title: 'Home',
    usageDisplay: 'hidden',
    splitDiff: true,
  }
  expect(await changed.json()).toEqual(expected)
  expect(await settings()).toEqual(expected)
})

test('invalid settings are rejected without saving anything', async () => {
  for (const invalid of [
    null,
    { autoStartAgents: 'yes' },
    { offersClaudeInAgy: 'yes' },
    { title: 'a'.repeat(31) },
    { usageDisplay: 'other' },
    { standardCompactionWindow: 1_000_000 },
    { postponedCompactionWindow: 400_000 },
    { agyStandardCompactionWindow: 700_000 },
    { agyPostponedCompactionWindow: 512_000 },
    { unknown: true },
    { splitDiff: true, title: 1 },
  ])
    expect((await request('PATCH', '/settings', invalid)).status).toBe(400)
  expect(await settings()).toEqual(defaultAppSettings)
})

test('Antigravity compaction settings are saved independently of Claude Code', async () => {
  const changes = { agyStandardCompactionWindow: 400_000, agyPostponedCompactionWindow: 1_000_000 }
  expect((await request('PATCH', '/settings', changes)).status).toBe(200)
  expect(await settings()).toEqual({ ...defaultAppSettings, ...changes })
  expect(savedCompactions).toEqual([])
})

test('only the standard compaction length is written to Claude Code', async () => {
  await request('PATCH', '/settings', { postponedCompactionWindow: 1_000_000 })
  expect(savedCompactions).toEqual([])
  await request('PATCH', '/settings', { standardCompactionWindow: 700_000 })
  expect(savedCompactions).toEqual([700_000])
  const expected = {
    ...defaultAppSettings,
    standardCompactionWindow: 700_000,
    postponedCompactionWindow: 1_000_000,
  }
  expect(await settings()).toEqual(expected)
  failsToSaveCompaction = true
  const failed = await request('PATCH', '/settings', { standardCompactionWindow: 400_000 })
  expect(failed.status).toBe(500)
  expect(await settings()).toEqual(expected)
})

test('last choices are saved one by one and an empty value removes one', async () => {
  const save = async (key: unknown, value: unknown) =>
    (await request('PUT', '/last-choices', { key, value })).status
  expect(await save('project-folder', '/tmp')).toBe(200)
  expect(await save('sandbox:model:claude', 'opus')).toBe(200)
  expect(await save('sandbox:effort:codex:gpt-6[1m]', 'high')).toBe(200)
  expect(await save('sandbox:model:claude', '')).toBe(200)
  expect(await save('delegation-trigger', 'completed')).toBe(200)
  expect(await save('add-agent-after-removal', 'on')).toBe(200)
  for (const [key, value] of [
    ['other', 'x'],
    ['missing:provider', 'codex'],
    ['sandbox:draft', 'x'],
    ['sandbox:provider', 1],
    ['project-folder', 'a'.repeat(4097)],
  ])
    expect(await save(key, value)).toBe(400)
  expect(await (await request('GET', '/last-choices')).json()).toEqual({
    'project-folder': '/tmp',
    'sandbox:effort:codex:gpt-6[1m]': 'high',
    'delegation-trigger': 'completed',
    'add-agent-after-removal': 'on',
  })
})

test('unregistering a project forgets only its choices', async () => {
  await request('PUT', '/last-choices', { key: 'sandbox:provider', value: 'claude' })
  await request('PUT', '/last-choices', { key: 'delegation-prompt', value: 'review' })
  writeSettings(
    dir + '/agents.json',
    savedAgents(dir).filter(({ projectId }) => projectId !== 'sandbox'),
  )
  expect((await request('DELETE', '/projects/sandbox')).status).toBe(200)
  expect(readLastChoices(dir)).toEqual({ 'delegation-prompt': 'review' })
})
