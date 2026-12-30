import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createApi } from '../../../src/server/api'
import type { Message } from '../../../src/server/conversation/history'
import { TemporaryFiles } from '../../../src/server/conversation/temporary-files'
import { createSandbox, messagesInConversation, submit } from '../../helpers'

const reply = (id: string, text: string) => ({ id, role: 'assistant' as const, text })
const paths = (...names: string[]) => new Set(names.map((name) => '/tmp/' + name))

function setup() {
  const session = { current: 'first' as string | undefined }
  const files = new TemporaryFiles(async () => session.current)
  const allowed = async () => [...((await files.allowedPaths('agent', '/tmp/a')) ?? [])].sort()
  return { session, files, allowed }
}

test('each reply keeps its own files until it changes or disappears', async () => {
  const { files, allowed } = setup()
  const [one, two] = [reply('1', 'a and shared'), reply('2', 'shared')]
  files.follow('agent', files.startReading(), 'first', [one, two])
  files.allow('agent', 'first', one, paths('a', 'shared'))
  files.allow('agent', 'first', two, paths('shared'))
  files.follow('agent', files.startReading(), 'first', [one, two])
  expect(await allowed()).toEqual(['/tmp/a', '/tmp/shared'])
  files.follow('agent', files.startReading(), 'first', [reply('1', 'edited'), two])
  expect(await allowed()).toEqual(['/tmp/shared'])
  files.follow('agent', files.startReading(), 'first', [])
  expect(await allowed()).toEqual([])
})

test('files are refused once the conversation changes, even before it is read again', async () => {
  const { session, files, allowed } = setup()
  const one = reply('1', 'a')
  files.follow('agent', files.startReading(), 'first-session', [one])
  files.allow('agent', 'first-session', one, paths('a'))
  expect(await allowed()).toEqual(['/tmp/a'])
  expect(await files.allowedPaths('other', '/tmp/a')).toBeUndefined()
  session.current = 'second'
  expect(await allowed()).toEqual([])
  session.current = undefined
  expect(await allowed()).toEqual([])
  session.current = 'first'
  files.follow('agent', files.startReading())
  expect(await allowed()).toEqual([])
})

test('files are refused while the current conversation cannot be confirmed', async () => {
  const files = new TemporaryFiles(async () => {
    throw new Error('unavailable')
  })
  const one = reply('1', 'a')
  files.follow('agent', files.startReading(), 'first', [one])
  files.allow('agent', 'first', one, paths('a'))
  expect(await files.allowedPaths('agent', '/tmp/a')).toBeUndefined()
})

test('a late read cannot bring back files of a replaced conversation or reply', async () => {
  const { session, files, allowed } = setup()
  const one = reply('1', 'a')
  const lateRead = files.startReading()
  files.follow('agent', files.startReading(), 'second', [one])
  session.current = 'second'
  files.follow('agent', lateRead, 'first', [one])
  files.allow('agent', 'first', one, paths('a'))
  expect(await allowed()).toEqual([])
  files.follow('agent', files.startReading(), 'second', [reply('1', 'edited')])
  files.allow('agent', 'second', one, paths('a'))
  expect(await allowed()).toEqual([])
})

test('a late read of the same conversation cannot bring back files of an edited reply', async () => {
  const { files, allowed } = setup()
  const original = reply('1', 'a')
  const lateRead = files.startReading()
  files.follow('agent', files.startReading(), 'first', [reply('1', 'edited')])
  files.follow('agent', lateRead, 'first', [original])
  files.allow('agent', 'first', original, paths('a'))
  expect(await allowed()).toEqual([])
})

test('a conversation holding the same reply does not inherit its files', async () => {
  const { session, files, allowed } = setup()
  const one = reply('1', 'a')
  files.follow('agent', files.startReading(), 'first', [one])
  files.allow('agent', 'first', one, paths('a'))
  session.current = 'second'
  files.follow('agent', files.startReading(), 'second', [one])
  expect(await allowed()).toEqual([])
})

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('a tab reading the latest page does not close files shown by a tab on an older page', async () => {
  await Bun.write(dir + '/old.txt', 'old')
  await Bun.write(dir + '/new.txt', 'new')
  const messages = Array.from({ length: 80 }, (_, index): Message => ({
    id: String(index),
    role: index % 10 ? 'assistant' : 'user',
    text: index === 1 ? dir + '/old.txt' : index === 71 ? dir + '/new.txt' : 'text',
    timestampMs: null,
  }))
  let threadPrefix = 'thread'
  const app = createApi(dir, {
    messages: messagesInConversation(dir, () => threadPrefix),
    getHistory: async () => ({
      messages: structuredClone(messages),
      modelInfo: null,
      threadPrefix: 'thread',
      working: false,
      blocked: false,
    }),
  })
  const register = await submit(app, 'register')
  const headers = { cookie: register.headers.get('set-cookie')!.split(';')[0]! }
  const get = (path: string, query: Record<string, string> = {}) =>
    app.request(path + '?' + new URLSearchParams({ agentId: 'claude', ...query }), { headers })
  const status = async (name: string) =>
    (await get('/conversation/workspace-files', { path: `${dir}/${name}` })).status

  const latest = await (await get('/conversation/history')).json()
  expect([await status('old.txt'), await status('new.txt')]).toEqual([404, 200])
  const older = await get('/conversation/history', {
    conversation: 'thread',
    head: latest.before,
    before: latest.before,
    version: latest.olderVersion,
  })
  expect(older.status).toBe(200)
  await get('/conversation/history')
  expect([await status('old.txt'), await status('new.txt')]).toEqual([200, 200])
  threadPrefix = 'other'
  expect([await status('old.txt'), await status('new.txt')]).toEqual([404, 404])
})
