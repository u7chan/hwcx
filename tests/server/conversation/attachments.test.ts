import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { withAttachments } from '../../../src/server/conversation/attachments'

let dir: string
let agentDir: string
const file = () => new File(['note'], 'note.txt')

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-attachments-')
  agentDir = dir + '/isolated/agent'
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const batchesIn = (folder: string) => {
  const path = folder + '/attachments'
  return existsSync(path) ? readdirSync(path) : []
}

test('A sent attachment is shared with the isolated agent', async () => {
  await withAttachments(dir, 'read', [file()], [], async () => 'sent', agentDir)
  expect(batchesIn(agentDir)).toHaveLength(1)
  expect(batchesIn(agentDir)).toEqual(batchesIn(dir))
})

test('An attachment that was not sent is removed from both places', async () => {
  await withAttachments(dir, 'read', [file()], [], async () => 'blocked', agentDir)
  const failing = withAttachments(
    dir,
    'read',
    [file()],
    [],
    async () => {
      throw new Error('failed')
    },
    agentDir,
  )
  await expect(failing).rejects.toThrow('failed')
  expect([...batchesIn(dir), ...batchesIn(agentDir)]).toEqual([])
})

test('An attachment is removed when it cannot be copied to the isolated agent', async () => {
  writeFileSync(dir + '/isolated', '')
  const send = withAttachments(dir, 'read', [file()], [], async () => 'sent', agentDir)
  await send.catch(() => {})
  expect(batchesIn(dir)).toEqual([])
})
