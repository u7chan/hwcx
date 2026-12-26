import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { writeClaudeMcpToggle } from '../../../src/server/mcp/claude'
import { saveClaudeCompactionWindow } from '../../../src/server/providers/claude-settings'

let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-claude-settings-')
  path = dir + '/settings.json'
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const saved = () => JSON.parse(readFileSync(path, 'utf8'))

test('the compaction length replaces the per-model ones and keeps every other setting', async () => {
  writeFileSync(
    path,
    JSON.stringify({
      theme: 'dark',
      modelSettings: {
        'claude-opus-5-6': { effortLevel: 'medium', autoCompactWindow: 1_000_000 },
        'claude-haiku-5-5': { autoCompactWindow: 1_000_000 },
        'claude-sonnet-5-6': { effortLevel: 'low' },
      },
    }),
  )
  await saveClaudeCompactionWindow(400_000, path)
  expect(saved()).toEqual({
    theme: 'dark',
    modelSettings: {
      'claude-opus-5-6': { effortLevel: 'medium' },
      'claude-sonnet-5-6': { effortLevel: 'low' },
    },
    autoCompactWindow: 400_000,
  })
})

test('saving the same compaction length leaves the file untouched', async () => {
  await saveClaudeCompactionWindow(400_000, path)
  expect(saved()).toEqual({ autoCompactWindow: 400_000 })
  const { ino } = statSync(path)
  await saveClaudeCompactionWindow(400_000, path)
  expect(statSync(path).ino).toBe(ino)
})

test('a compaction length and an MCP toggle saved at the same time are both kept', async () => {
  const denyServer = (id: string) =>
    writeClaudeMcpToggle({ target: 'server', source: 'user', id, enabled: false }, path)
  await Promise.all([
    denyServer('first'),
    saveClaudeCompactionWindow(700_000, path),
    denyServer('second'),
  ])
  expect(saved()).toEqual({
    autoCompactWindow: 700_000,
    deniedMcpServers: [{ serverName: 'first' }, { serverName: 'second' }],
  })
})

test('a linked settings file is updated in place and a broken link is left alone', async () => {
  mkdirSync(dir + '/dotfiles')
  const target = dir + '/dotfiles/claude.json'
  symlinkSync(target, path)
  await expect(saveClaudeCompactionWindow(400_000, path)).rejects.toThrow()
  expect(readdirSync(dir + '/dotfiles')).toEqual([])
  writeFileSync(target, JSON.stringify({ theme: 'dark' }))
  await saveClaudeCompactionWindow(400_000, path)
  expect(lstatSync(path).isSymbolicLink()).toBe(true)
  expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({
    theme: 'dark',
    autoCompactWindow: 400_000,
  })
})

test('an unreadable settings file is not overwritten', async () => {
  writeFileSync(path, '{ broken')
  await expect(saveClaudeCompactionWindow(400_000, path)).rejects.toThrow()
  expect(readFileSync(path, 'utf8')).toBe('{ broken')
})
