import { afterEach, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { readAgentSession, saveAgentSession } from '../../../src/server/projects/sessions'
import { currentTurn, restartTerminal } from '../../../src/server/terminal/terminal'

const originalPath = process.env.PATH
afterEach(() => {
  process.env.PATH = originalPath
})

const reportedWorking = (msg?: string) => ({
  cwd: '/test/repo',
  status: { state: 'working', msg },
  status_ms: 1000,
})

test('Claude work is done once only shells or monitors are left running', async () => {
  for (const msg of [
    '1 shell still running',
    '2 shells still running',
    '1 monitor still running',
    '1 shell, 1 monitor still running',
  ])
    expect(await currentTurn({ id: 'claude', cli: 'claude' }, reportedWorking(msg))).toMatchObject({
      state: 'done',
      onlyBackgroundTasks: true,
    })
})

test('Claude keeps working while a turn runs or a subagent is awaited', async () => {
  for (const msg of [undefined, 'Checking which shell is still running'])
    expect(await currentTurn({ id: 'claude', cli: 'claude' }, reportedWorking(msg))).toEqual({
      state: 'working',
      sinceMs: 1000,
      repliedAtMs: undefined,
      onlyBackgroundTasks: false,
    })
})

test('A stopped agent keeps its conversation when the history cannot be read', async () => {
  const dir = mkdtempSync(tmpdir() + '/hwcx-restart-')
  const id = 'a'.repeat(24)
  const session = crypto.randomUUID()
  const agentDir = dir + '/isolated/' + id
  const transcript = `${agentDir}/home/.gemini/antigravity-cli/brain/${session}/.system_generated/logs/transcript.jsonl`
  const isolation = { sourceAgentId: 'x', folder: 'app', shown: [], dir: agentDir }
  const agent = { id, cli: 'agy' as const, cwd: dir, name: 'hwcx-' + id, isolation }
  const calls = dir + '/calls'
  writeFileSync(dir + '/hc', `#!/bin/sh\necho "$1" >> ${calls}\necho '{"terminals":[]}'\n`)
  chmodSync(dir + '/hc', 0o755)
  process.env.PATH = dir + ':' + originalPath
  try {
    await Bun.write(transcript, '')
    saveAgentSession(dir, id, session)
    chmodSync(transcript, 0)
    await expect(restartTerminal(agent, undefined, dir)).rejects.toThrow()
    expect(readAgentSession(dir, id)).toBe(session)
    expect(new Set(readFileSync(calls, 'utf8').trim().split('\n'))).toEqual(new Set(['ls']))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
