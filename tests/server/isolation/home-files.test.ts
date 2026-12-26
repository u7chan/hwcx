import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { readGeneratedImage } from '../../../src/server/conversation/generated-images'
import type { Target } from '../../../src/server/projects/agents'
import { providerOf } from '../../../src/server/providers/providers'

const agentId = 'a'.repeat(24)
const id = crypto.randomUUID()
const cwd = '/work'
let dir: string
let home: string

beforeEach(() => {
  dir = mkdtempSync(tmpdir() + '/hwcx-home-files-')
  home = `${dir}/isolated/${agentId}/home`
  mkdirSync(home, { recursive: true })
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function target(cli: 'agy' | 'claude'): Target {
  const isolation = {
    sourceAgentId: 'x',
    folder: 'app',
    shown: [],
    dir: dir + '/isolated/' + agentId,
  }
  return { id: agentId, cli, cwd, name: 'isolated', isolation }
}

const jsonLines = (...rows: object[]) => rows.map((row) => JSON.stringify(row)).join('\n')
const agyPrompt = {
  type: 'USER_INPUT',
  source: 'USER_EXPLICIT',
  content: '<USER_REQUEST>\nhello\n</USER_REQUEST>',
}

async function writeAgyHome(agyDir: string) {
  await Bun.write(
    `${agyDir}/brain/${id}/.system_generated/logs/transcript.jsonl`,
    jsonLines(agyPrompt),
  )
  await Bun.write(`${agyDir}/brain/${id}/cat.png`, 'image')
  const db = new Database(agyDir + '/conversation_summaries.db')
  db.run('pragma journal_mode = wal')
  db.run(
    'create table conversation_summaries (conversation_id text, title text, parent_conversation_id text, step_count integer, last_modified_time datetime)',
  )
  db.run('insert into conversation_summaries values (?, ?, ?, ?, ?)', [
    id,
    'Title',
    '',
    1,
    '2026-01-01 00:00:00+00:00',
  ])
  return db
}

async function readAgyHome() {
  const agy = providerOf(target('agy'))
  return {
    messages: (await agy.readHistory(id, target('agy'), false))!.messages.length,
    threads: (await agy.listThreads(cwd)).length,
    title: await agy.title!(id, cwd),
    image: await (await readGeneratedImage('agy-' + agentId, id, 'cat.png', dir))?.text(),
    prompted: await agy.prompted!(id, cwd),
  }
}

const nothing = { messages: 0, threads: 0, title: null, image: undefined, prompted: false }

test('Antigravity is read while its database is still being written', async () => {
  const db = await writeAgyHome(home + '/.gemini/antigravity-cli')
  expect(await readAgyHome()).toEqual({
    messages: 1,
    threads: 1,
    title: 'Title',
    image: 'image',
    prompted: true,
  })
  db.close()
})

test('Antigravity files outside its own home are never read through links', async () => {
  const usual = dir + '/usual'
  ;(await writeAgyHome(usual)).close()
  mkdirSync(home + '/.gemini')
  symlinkSync(usual, home + '/.gemini/antigravity-cli')
  expect(await readAgyHome()).toEqual(nothing)
  rmSync(home + '/.gemini/antigravity-cli')
  const logs = home + `/.gemini/antigravity-cli/brain/${id}/.system_generated/logs`
  mkdirSync(logs, { recursive: true })
  for (const [from, to] of [
    ['conversation_summaries.db', 'conversation_summaries.db'],
    [`brain/${id}/cat.png`, `brain/${id}/cat.png`],
    [
      `brain/${id}/.system_generated/logs/transcript.jsonl`,
      `brain/${id}/.system_generated/logs/transcript.jsonl`,
    ],
  ])
    symlinkSync(usual + '/' + from, home + '/.gemini/antigravity-cli/' + to)
  expect(await readAgyHome()).toEqual(nothing)
})

test('Claude Code files outside its own home are never read through links', async () => {
  const claude = providerOf(target('claude'))
  const usual = dir + '/usual'
  const row = {
    type: 'user',
    sessionId: id,
    cwd,
    timestamp: '2026-01-01T00:00:00Z',
    message: { role: 'user', content: 'hello' },
    origin: { kind: 'human' },
  }
  await Bun.write(`${usual}/projects/-work/${id}.jsonl`, jsonLines(row))
  await Bun.write(usual + '/sessions/1.json', JSON.stringify({ cwd, sessionId: id }))
  const read = async () => ({
    session: await claude.session({ pid: 1, title: '' }, cwd),
    messages: (await claude.readHistory(id, target('claude'), false))!.messages.length,
    prompted: await claude.prompted!(id, cwd),
    threads: (await claude.listThreads(cwd)).length,
  })
  symlinkSync(usual, home + '/.claude')
  expect(await read()).toEqual({ session: undefined, messages: 0, prompted: false, threads: 0 })
  rmSync(home + '/.claude')
  renameSync(usual, home + '/.claude')
  expect(await read()).toEqual({ session: id, messages: 1, prompted: true, threads: 1 })
})

test('A shell command alone does not count as a request', async () => {
  const agyDir = home + '/.gemini/antigravity-cli'
  const command = { conversationId: id, type: 'shell', display: 'ls', timestamp: 1, workspace: cwd }
  await Bun.write(agyDir + '/history.jsonl', jsonLines(command) + '\n')
  const agy = providerOf(target('agy'))
  expect(await agy.resumableThread(id, cwd)).toBe(id)
  expect(await agy.prompted!(id, cwd)).toBe(false)
})
