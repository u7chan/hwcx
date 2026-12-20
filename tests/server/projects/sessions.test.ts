import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { removeAgent } from '../../../src/server/projects/agents'
import {
  readAgentSession,
  resumableSavedSession,
  saveAgentSession,
  syncAgentSession,
} from '../../../src/server/projects/sessions'
import { createSandbox } from '../../helpers'

let dir: string
beforeEach(async () => {
  dir = await createSandbox()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('agent sessions persist valid UUIDs and clear on update or agent removal', () => {
  const first = crypto.randomUUID()
  const second = crypto.randomUUID()
  expect(readAgentSession(dir, 'codex')).toBeUndefined()
  saveAgentSession(dir, 'codex', 'not-a-uuid')
  expect(readAgentSession(dir, 'codex')).toBeUndefined()
  saveAgentSession(dir, 'codex', first)
  expect(readAgentSession(dir, 'codex')).toBe(first)
  saveAgentSession(dir, 'codex', second)
  expect(readAgentSession(dir, 'codex')).toBe(second)
  saveAgentSession(dir, 'codex', undefined)
  expect(readAgentSession(dir, 'codex')).toBeUndefined()
  saveAgentSession(dir, 'claude', first)
  removeAgent(dir, 'claude')
  expect(readAgentSession(dir, 'claude')).toBeUndefined()
})

test('syncAgentSession resolves changed prefixes, skips unchanged ones, and preserves on errors', async () => {
  const first = crypto.randomUUID()
  const second = crypto.randomUUID()
  const calls: string[] = []
  await syncAgentSession(dir, 'codex', 'codex', '/repo', first.slice(0, 18), async (prefix) => {
    calls.push(prefix)
    return first
  })
  expect(readAgentSession(dir, 'codex')).toBe(first)
  await syncAgentSession(dir, 'codex', 'codex', '/repo', first.slice(0, 18), async (prefix) => {
    calls.push(prefix)
    return second
  })
  expect(calls).toEqual([first.slice(0, 18)])
  await syncAgentSession(dir, 'codex', 'codex', '/repo', second.slice(0, 18), async () => {
    throw new Error('temporary')
  })
  expect(readAgentSession(dir, 'codex')).toBe(first)
  await syncAgentSession(dir, 'codex', 'codex', '/repo', second.slice(0, 18), async () => undefined)
  expect(readAgentSession(dir, 'codex')).toBeUndefined()
})

test('resumableSavedSession validates persisted IDs and tolerates missing or failing threads', async () => {
  const saved = crypto.randomUUID()
  const target = {
    id: 'claude',
    cli: 'claude' as const,
    cwd: dir + '/sandbox',
    name: 'hwcx-claude',
  }
  expect(await resumableSavedSession(dir, target, async () => saved)).toBeUndefined()
  saveAgentSession(dir, 'claude', saved)
  expect(await resumableSavedSession(dir, target, async (id) => id)).toBe(saved)
  expect(await resumableSavedSession(dir, target, async () => undefined)).toBeUndefined()
  expect(
    await resumableSavedSession(dir, target, async () => {
      throw new Error('failed')
    }),
  ).toBeUndefined()
})
