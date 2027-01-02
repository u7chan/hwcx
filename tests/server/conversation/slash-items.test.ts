import { afterAll, beforeEach, expect, spyOn, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { createApi } from '../../../src/server/api'
import { SlashItems } from '../../../src/server/conversation/slash-items'
import { findTarget } from '../../../src/server/projects/agents'
import { providerOf } from '../../../src/server/providers/providers'
import type { SlashItem } from '../../../src/shared/slash-items'
import { createSandbox, messageForm, submit } from '../../helpers'

const dir = await createSandbox()
const errors = spyOn(console, 'error').mockImplementation(() => {})
afterAll(() => {
  errors.mockRestore()
  rmSync(dir, { recursive: true, force: true })
})

const agy = findTarget(dir, 'agy')!
const isolatedAgy = {
  ...agy,
  isolation: { dir: dir + '/isolated', folder: 'work' },
} as unknown as typeof agy
const itemOf = (name: string): SlashItem => ({
  name,
  description: '',
  insertText: `/${name} `,
  group: 'skill',
})
const namesOf = (items: { name: string }[]) => items.map(({ name }) => name)

let now = 0
let reads = 0
let answer: () => Promise<ReturnType<typeof itemOf>[]>
beforeEach(() => {
  now = 0
  reads = 0
  answer = async () => [itemOf('review')]
})
const create = () =>
  new SlashItems(
    dir,
    () => () => {
      reads++
      return answer()
    },
    () => now,
  )

test('overlapping requests share one inquiry and its result is kept until it expires', async () => {
  const items = create()
  await Promise.all([items.list(agy), items.list(agy), items.offers(agy, 'review')])
  await items.list(agy)
  expect(reads).toBe(1)
  await items.list({ ...agy, cwd: dir + '/other' })
  expect(reads).toBe(2)
  now = 5 * 60_000
  await items.list(agy)
  expect(reads).toBe(3)
})

test('a failed refresh keeps the known items but the first failure is reported', async () => {
  const items = create()
  const failure = () => Promise.reject(new Error('down'))
  answer = failure
  await expect(items.list(agy)).rejects.toThrow('down')
  answer = async () => [itemOf('review')]
  await items.list(agy)
  now = 5 * 60_000
  answer = failure
  expect(namesOf(await items.list(agy))).toEqual(['new', 'compact', 'review'])
})

test('an inquiry started before a restart does not survive it', async () => {
  const items = create()
  const outdated = Promise.withResolvers<ReturnType<typeof itemOf>[]>()
  answer = () => outdated.promise
  const listing = items.list(agy)
  items.forget(agy)
  outdated.resolve([itemOf('removed')])
  await listing
  answer = async () => [itemOf('added')]
  expect(namesOf(await items.list(agy))).toEqual(['new', 'compact', 'added'])
})

test('commands that hwcx handles itself are neither repeated nor offered by the CLI', async () => {
  const items = create()
  const handled = ['new', 'clear', 'compact', 'resume']
  answer = async () => [...handled, 'review'].map(itemOf)
  expect(namesOf(await items.list(agy))).toEqual(['new', 'compact', 'review'])
  const unreachable = create()
  answer = () => Promise.reject(new Error('down'))
  for (const name of handled) expect(await unreachable.offers(agy, name)).toBe(false)
})

test('Codex skills named like hwcx commands stay listed', async () => {
  const items = create()
  answer = async () => [{ name: 'resume', description: '', insertText: '$resume ', group: 'skill' }]
  expect(namesOf(await items.list({ ...agy, cli: 'codex' }))).toEqual(['new', 'compact', 'resume'])
})

test('agents with skills turned off are not offered skills but can still run them', async () => {
  const items = create()
  answer = async () => [itemOf('review'), { ...itemOf('init'), group: 'builtin' }]
  const claude = { ...agy, cli: 'claude' as const }
  const skillsOff = { ...claude, skillsDisabled: true }
  expect(namesOf(await items.list(skillsOff))).toEqual(['new', 'compact', 'init'])
  expect(await items.offers(skillsOff, 'review')).toBe(true)
  expect(namesOf(await items.list(claude))).toEqual(['new', 'compact', 'review', 'init'])
  now = 5 * 60_000
  answer = () => Promise.reject(new Error('down'))
  expect(namesOf(await items.list(skillsOff))).toEqual(['new', 'compact', 'init'])
})

test('Codex is not asked for its skills while they are turned off', async () => {
  const items = create()
  answer = () => Promise.reject(new Error('down'))
  const skillsOff = { ...agy, cli: 'codex' as const, skillsDisabled: true }
  expect(namesOf(await items.list(skillsOff))).toEqual(['new', 'compact'])
  expect(reads).toBe(0)
})

test('isolated agents never use the skills of the host', async () => {
  const items = new SlashItems(dir)
  for (const cli of ['codex', 'claude', 'agy'] as const) {
    const isolated = { ...isolatedAgy, cli }
    expect(providerOf(isolated).readSlashItems).toBeUndefined()
    expect(namesOf(await items.list(isolated))).toEqual(['new', 'compact'])
    expect(await items.offers(isolated, 'review')).toBe(false)
  }
})

let registered = false

async function open(slashItems: SlashItems) {
  const received: string[] = []
  const app = createApi(dir, {
    slashItems,
    send: async (text) => {
      received.push(text)
      return 'sent' as const
    },
    restart: async () => ({ address: 't1', resumed: true }),
  })
  const login = await submit(app, registered ? 'login' : 'register')
  registered = true
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!
  const send = (text: string) =>
    app.request('/conversation/send?agentId=agy', {
      method: 'POST',
      headers: { cookie },
      body: messageForm({ text, threadPrefix: 'active' }),
    })
  const request = (path: string, method = 'GET') =>
    app.request(path, { method, headers: { cookie } })
  return { app, received, send, request }
}

test('Antigravity accepts only listed commands and checks skills added since', async () => {
  const { received, send } = await open(create())
  expect((await send('/review src/a.ts')).status).toBe(200)
  expect((await send('/model')).status).toBe(400)
  expect((await send('/review-all')).status).toBe(400)
  now = 5 * 60_000
  answer = async () => [itemOf('added')]
  expect((await send('/added\nnow')).status).toBe(200)
  expect(received).toEqual(['/review src/a.ts', '/added\nnow'])
})

test('Antigravity commands are not sent while the list cannot be confirmed', async () => {
  answer = () => Promise.reject(new Error('down'))
  const { received, send } = await open(create())
  const response = await send('/review')
  expect(response.status).toBe(503)
  expect(await response.json()).toHaveProperty('error', expect.stringContaining('送信しません'))
  expect(received).toEqual([])
})

test('the list needs a login and is read again after a restart', async () => {
  const { app, request } = await open(create())
  const path = '/conversation/slash-items?agentId=agy'
  expect((await app.request(path)).status).toBe(401)
  expect(namesOf(await (await request(path)).json())).toEqual(['new', 'compact', 'review'])
  answer = async () => [itemOf('added')]
  expect((await request('/agents/agy/restart', 'POST')).status).toBe(200)
  expect(namesOf(await (await request(path)).json())).toEqual(['new', 'compact', 'added'])
  answer = () => Promise.reject(new Error('down'))
  expect((await request('/conversation/slash-items?agentId=codex')).status).toBe(503)
})
