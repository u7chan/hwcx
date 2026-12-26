import { expect, test } from 'bun:test'
import { currentTurn } from '../../../src/server/terminal/terminal'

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
