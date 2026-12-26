import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import {
  isolatedCodexHome,
  listCodexThreads,
  promptedCodexThread,
  readCodexHistory,
  type CodexHome,
} from '../../../src/server/providers/codex'

const threadId = '01a2b17b-c6d3-7092-b434-25497366cdca'
const day = '/sessions/2026/12/26/'
const rolloutName = `rollout-2026-12-26T17-00-00-${threadId}.jsonl`
const lastMessage = (text: string) =>
  JSON.stringify({
    type: 'event_msg',
    payload: { type: 'task_complete', last_agent_message: text },
  }) + '\n'
const started = JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } }) + '\n'

let root: string
let home: CodexHome

function writeRollout(folder: string, content: string) {
  mkdirSync(folder + day, { recursive: true })
  writeFileSync(folder + day + rolloutName, content)
}

async function answerWith(results: Record<string, unknown>) {
  const reader = root + '/reader.ts'
  await Bun.write(
    reader,
    `const results = ${JSON.stringify(results)}
    for await (const line of console) {
      const { id, method } = JSON.parse(line)
      if (id) console.log(JSON.stringify({ id, result: results[method] ?? {} }))
    }`,
  )
  home.withReader = (read) => read([process.execPath, reader])
}

beforeEach(() => {
  root = mkdtempSync(tmpdir() + '/hwcx-codex-history-')
  home = isolatedCodexHome({ isolation: { dir: root + '/isolated/' + 'a'.repeat(24) } })
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

test('An isolated conversation counts as started once a task has begun', async () => {
  expect(await promptedCodexThread(threadId.slice(0, 24), home)).toBeUndefined()
  writeRollout(home.dir, '')
  expect(await promptedCodexThread(threadId.slice(0, 24), home)).toBeUndefined()
  rmSync(home.dir + day + rolloutName)
  writeRollout(home.dir, started + started)
  expect(await promptedCodexThread(threadId.slice(0, 24), home)).toBe(threadId)
})

test('Records outside the isolated home are never read, whatever the container claims', async () => {
  writeRollout(home.dir, started + lastMessage('inside'))
  writeRollout(root + '/usual', started + lastMessage('outside'))
  const thread = { id: threadId, cwd: '/work', name: 'title', updatedAt: 1 }
  const paths = [
    home.dirSeenByCli + day + rolloutName,
    root + '/usual' + day + rolloutName,
    home.dirSeenByCli + '/../../../../usual' + day + rolloutName,
  ]
  await answerWith({
    'thread/list': { data: paths.map((path) => ({ ...thread, path })), nextCursor: null },
  })
  const threads = await listCodexThreads('/work', home)
  expect(threads.map(({ turns }) => turns)).toEqual([1, 0, 0])
  expect(JSON.stringify(threads)).not.toContain('outside')
})

test('Image links in isolated conversations never point to the usual Codex images', async () => {
  const items = [
    { type: 'userMessage', content: [{ type: 'text', text: 'draw' }] },
    { type: 'imageGeneration', savedPath: `/x/generated_images/${threadId}/a.png` },
    { type: 'agentMessage', phase: 'final_answer', text: 'done' },
  ]
  const turn = { status: 'completed', startedAt: 1, completedAt: 2, items }
  await answerWith({
    'thread/list': { data: [{ id: threadId, cwd: '/work', path: null }], nextCursor: null },
    'thread/turns/list': { data: [turn], nextCursor: null },
  })
  const history = await readCodexHistory(threadId, '/work', false, home)
  expect(history?.messages.map(({ text }) => text)).toEqual(['draw', 'done'])
})
