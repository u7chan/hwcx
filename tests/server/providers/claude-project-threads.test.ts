import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { logFolderName, parseClaudeHistory } from '../../../src/server/providers/claude'
import {
  copyClaudeProjectThread,
  listClaudeProjectThreads,
  maxProjectThreads,
} from '../../../src/server/providers/claude-project-threads'

let dir: string
let main: string
let logs: string
let worktree: string

beforeEach(async () => {
  dir = await mkdtemp(tmpdir() + '/hwcx-project-threads-')
  main = dir + '/app'
  worktree = main + '-hwcx-0000000a'
  logs = dir + '/logs'
  await Bun.$`git init -q -b main ${main}`
  await Bun.$`git -C ${main} -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m init`
  await Bun.$`git -C ${main} worktree add -q -b work ${worktree}`.quiet()
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const startMs = Date.parse('2026-01-01T00:00:00Z')

async function addThread(cwd: string, minute: number, rows: object[] = []) {
  const sessionId = crypto.randomUUID()
  const message = {
    type: 'user',
    cwd,
    message: { role: 'user', content: 'message ' + minute },
    timestamp: new Date(startMs + minute * 60_000).toISOString(),
  }
  const lines = [message, ...rows].map((row) => JSON.stringify({ ...row, sessionId }) + '\n')
  await Bun.write(`${logs}/${logFolderName(cwd)}/${sessionId}.jsonl`, lines.join(''))
  return sessionId
}

const listedIds = async () => (await listClaudeProjectThreads(main, logs)).map(({ id }) => id)

test('project threads cover registered and removed worktrees, newest first', async () => {
  const outside = dir + '/elsewhere'
  await Bun.$`git -C ${main} worktree add -q -b outside ${outside}`.quiet()
  const pullRequests = [7, 12].map((prNumber) => ({ type: 'pr-link', prNumber }))
  const inMain = await addThread(main, 1)
  const inRemoved = await addThread(main + '-hwcx-0000000b', 4, pullRequests)
  const inWorktree = await addThread(worktree, 2)
  const inOutside = await addThread(outside, 3)
  expect(await listClaudeProjectThreads(worktree, logs)).toMatchObject([
    { id: inRemoved, otherWorktree: 'app-hwcx-0000000b', pullRequest: 12 },
    { id: inOutside, otherWorktree: 'elsewhere' },
    { id: inWorktree },
    { id: inMain, otherWorktree: 'app' },
  ])
  const own = (await listClaudeProjectThreads(worktree, logs)).find(({ id }) => id === inWorktree)
  expect(own).not.toHaveProperty('otherWorktree')
})

test('project threads leave out folders that belong to other repositories', async () => {
  const existing = main + '-hwcx-0000000c'
  await mkdir(existing)
  await addThread(existing, 1)
  await addThread(main + '-hwcx-0000000d/nested', 2)
  await addThread(main + '-hwcx-0000000', 3)
  await addThread(main + '-hwcx-0000000e-copy', 4)
  await addThread(main + '2-hwcx-0000000e', 5)
  await addThread(main.replace(/\/app$/, '-app') + '-hwcx-0000000f', 6)
  await addThread(main.replace(/\/app$/, '-app'), 7)
  expect(await listedIds()).toEqual([])
})

test('project threads stop at the newest ones across worktrees', async () => {
  const added = []
  for (let minute = 0; minute < maxProjectThreads + 5; minute++) {
    const folder = main + '-hwcx-' + String(minute % 8).padStart(8, '0')
    added.push(await addThread(folder, minute))
  }
  expect(await listedIds()).toEqual(added.slice(5).reverse())
})

test('a copied thread continues in the current worktree and leaves the original as it was', async () => {
  const removed = main + '-hwcx-0000000b'
  const id = await addThread(removed, 1, [
    { type: 'pr-link', prNumber: 12 },
    {
      type: 'assistant',
      cwd: removed + '/src',
      message: { role: 'assistant', content: 'edited ' + removed + '/src/a.ts' },
    },
  ])
  const original = `${logs}/${logFolderName(removed)}/${id}.jsonl`
  const before = await Bun.file(original).text()

  const copiedId = (await copyClaudeProjectThread(id, worktree, logs))!
  const copy = `${logs}/${logFolderName(worktree)}/${copiedId}.jsonl`
  const content = await Bun.file(copy).text()
  expect(copiedId).not.toBe(id)
  expect((await stat(copy)).mode & 0o777).toBe(0o600)
  expect(content).not.toContain(id)
  expect(parseClaudeHistory(content, copiedId, worktree).messages).toMatchObject([
    { role: 'user', text: 'message 1' },
    { role: 'assistant', text: 'edited ' + removed + '/src/a.ts' },
  ])
  expect(await Bun.file(original).text()).toBe(before)
})

test('threads outside the project cannot be copied', async () => {
  const id = await addThread(dir + '/other', 1)
  expect(await copyClaudeProjectThread(id, worktree, logs)).toBeUndefined()
  expect(await copyClaudeProjectThread('../' + id, worktree, logs)).toBeUndefined()
  expect(await readdir(logs)).toEqual([logFolderName(dir + '/other')])
})
