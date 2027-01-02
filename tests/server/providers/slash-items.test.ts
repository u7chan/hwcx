import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { readAgySlashItems } from '../../../src/server/providers/agy-slash-items'
import { claudeSlashItems } from '../../../src/server/providers/claude-slash-items'
import { readCodexSlashItems } from '../../../src/server/providers/codex-slash-items'
import type { SlashItem } from '../../../src/shared/slash-items'

const dir = mkdtempSync(tmpdir() + '/hwcx-slash-')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('Claude offers every installed skill but only the chosen built-in commands', () => {
  const commands = [
    { name: 'mine', description: 'Mine (user)', descriptionEnding: ' (user)', source: 'user' },
    { name: 'team:deploy', description: 'Deploy', source: 'plugin' },
    { name: 'verify', description: 'Long text', menuDescription: 'Short', builtin: true },
    { name: 'model', description: 'Opens a menu', builtin: true },
    { name: 'added-later', description: 'Unknown', builtin: true },
  ]
  const output = [
    { type: 'system' },
    { type: 'control_response', response: { request_id: 'slash-items', response: { commands } } },
  ]
  expect(claudeSlashItems(output.map((row) => JSON.stringify(row)).join('\n'))).toEqual([
    { name: 'mine', description: 'Mine', insertText: '/mine ', group: 'skill' },
    { name: 'team:deploy', description: 'Deploy', insertText: '/team:deploy ', group: 'skill' },
    { name: 'verify', description: 'Short', insertText: '/verify ', group: 'builtin' },
  ])
  expect(() => claudeSlashItems('')).toThrow()
})

const fakeCodex = (notifies: boolean) => [
  'bun',
  '-e',
  `const skill = (name, fields) => ({ name, description: name + ' long', enabled: true, ...fields })
  let loaded = false
  const write = (message) => console.log(JSON.stringify(message))
  for await (const line of console) {
    const { id, method } = JSON.parse(line)
    if (method === 'initialize') {
      if (${notifies}) { loaded = true; write({ method: 'skills/changed', params: {} }) }
      write({ id, result: {} })
    }
    if (method === 'skills/list') write({ id, result: { data: [{ skills: [
      skill('own', { scope: 'system', interface: { shortDescription: 'short' } }),
      skill('off', { enabled: false }),
      ...(loaded ? [skill('plugin:late', { scope: 'user', interface: null })] : []),
    ] }] } })
  }`,
]

test('Codex lists skills after its plugins are loaded, even if it reported them early', async () => {
  const startedAt = performance.now()
  expect(await readCodexSlashItems(dir, { command: fakeCodex(true), waitMs: 5000 })).toEqual([
    { name: 'own', description: 'short', insertText: '$own ', group: 'builtin' },
    {
      name: 'plugin:late',
      description: 'plugin:late long',
      insertText: '$plugin:late ',
      group: 'skill',
    },
  ])
  expect(performance.now() - startedAt).toBeLessThan(5000)
})

test('Codex lists the skills it has when it never reports a change', async () => {
  const items = await readCodexSlashItems(dir, { command: fakeCodex(false), waitMs: 20 })
  expect(items.map(({ name }) => name)).toEqual(['own'])
})

test('Codex stops waiting for its plugins when it disconnects', async () => {
  const command = [
    'bun',
    '-e',
    `for await (const line of console) {
      console.log(JSON.stringify({ id: JSON.parse(line).id, result: {} }))
      process.exit()
    }`,
  ]
  const startedAt = performance.now()
  await expect(readCodexSlashItems(dir, { command, waitMs: 4000 })).rejects.toThrow('disconnected')
  expect(performance.now() - startedAt).toBeLessThan(3000)
})

const fakeAgy = (log: string, missing = '') => [
  'bun',
  '-e',
  `import { appendFileSync } from 'node:fs'
  const log = (text) => appendFileSync(${JSON.stringify(log)}, text + '\\n')
  const write = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }))
  process.on('SIGTERM', () => setTimeout(() => { log('closed'); process.exit() }, 100))
  for await (const line of console) {
    const { id, method, params } = JSON.parse(line)
    if (method === 'initialize') { write({ id, result: {} }); continue }
    log(method + ' ' + (params.sessionId ?? '') + ' ' + params.cwd.split('/').at(-1))
    if (params.sessionId && params.sessionId === ${JSON.stringify(missing)}) {
      write({ id, error: { code: -32603 } })
      continue
    }
    await Bun.sleep(50)
    write({ id, result: { sessionId: params.sessionId ?? 'created-' + process.pid } })
    log('listed')
    write({ method: 'session/update', params: { update: {
      sessionUpdate: 'available_commands_update',
      availableCommands: [{ name: 'goal', description: 'Goal' }, { name: 'mine' }, { name: 'usage' }],
    } } })
  }`,
]

test('Antigravity reuses one conversation, one inquiry at a time', async () => {
  const state = dir + '/agy'
  const log = state + '/log'
  for (const folder of ['one', 'two']) mkdirSync(`${state}/${folder}`, { recursive: true })
  const lists = await Promise.all(
    ['one', 'two'].map((folder) => readAgySlashItems(`${state}/${folder}`, state, fakeAgy(log))),
  )
  const items: SlashItem[] = [
    { name: 'goal', description: 'Goal', insertText: '/goal ', group: 'builtin' },
    { name: 'mine', description: '', insertText: '/mine ', group: 'skill' },
  ]
  expect(lists).toEqual([items, items])
  const saved = JSON.parse(readFileSync(state + '/agy-slash-session.json', 'utf8'))
  expect(saved).toStartWith('created-')
  expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
    'session/new  one',
    'listed',
    'closed',
    `session/resume ${saved} two`,
    'listed',
    'closed',
  ])

  await readAgySlashItems(state + '/one', state, fakeAgy(log, saved))
  const renewed = JSON.parse(readFileSync(state + '/agy-slash-session.json', 'utf8'))
  expect(renewed).not.toBe(saved)
})

test('a failed Antigravity inquiry does not block the next one', async () => {
  const state = dir + '/agy-failure'
  mkdirSync(state)
  await expect(readAgySlashItems(state, state, ['false'])).rejects.toThrow()
  expect(existsSync(state + '/agy-slash-session.json')).toBe(false)
  expect(await readAgySlashItems(state, state, fakeAgy(state + '/log'))).toHaveLength(2)
})
