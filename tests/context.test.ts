import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { contextUsage } from '../src/server/conversation/context'
import {
  codexContext,
  codexThreadStats,
  readCodexContextFromTail,
} from '../src/server/providers/codex'
import { agyThreadStats } from '../src/server/providers/agy'
import { parseClaudeHistory } from '../src/server/providers/claude'

function usage(tokens: number) {
  return JSON.stringify({
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: { total_tokens: 1000000 },
        last_token_usage: { total_tokens: tokens },
        model_context_window: 200000,
      },
    },
  })
}

test('Codex uses the latest window, ignoring cumulative usage and incomplete writes', () => {
  expect(codexContext([usage(400), usage(500), '{"type":"token_count"'].join('\n'))).toEqual({
    tokens: 500,
    window: 200000,
  })
  expect(codexContext(usage(500) + '\n{"type":"compacted"}')).toBeNull()
  expect(codexContext(usage(-1))).toBeNull()
  expect(contextUsage(5, 0)).toBeNull()
})

test('Codex reads a usage record spanning chunks behind large tool output', async () => {
  const dir = await mkdtemp(tmpdir() + '/hwcx-context-')
  try {
    const path = dir + '/rollout.jsonl'
    await Bun.write(path, usage(300) + '\n' + usage(600) + '\n' + 'x'.repeat(131050))
    expect(await readCodexContextFromTail(path)).toEqual({ tokens: 600, window: 200000 })
  } finally {
    await rm(dir, { recursive: true })
  }
})

test('Claude keeps the compaction time of the main conversation only', () => {
  const boundary = {
    type: 'system',
    subtype: 'compact_boundary',
    sessionId: 'active',
    timestamp: '2026-01-01T00:00:00Z',
  }
  const rows = [boundary, { ...boundary, isSidechain: true, timestamp: '2026-01-02T00:00:00Z' }]
  const summary = {
    type: 'user',
    sessionId: 'active',
    cwd: '/test/repo',
    isCompactSummary: true,
    message: { role: 'user', content: 'summary' },
  }
  const history = parseClaudeHistory(
    [...rows, summary].map((row) => JSON.stringify(row)).join('\n'),
    'active',
    '/test/repo',
  )
  expect(history.compactedAt).toBe(Date.parse(boundary.timestamp))
  expect(history.messages).toEqual([
    { role: 'compaction', text: '', timestampMs: history.compactedAt },
  ])
})

test('Codex thread stats count started turns and the latest context', () => {
  const started = JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } })
  expect(codexThreadStats([started, usage(400), started, usage(700)].join('\n'))).toEqual({
    turns: 2,
    contextTokens: 700,
  })
  expect(codexThreadStats('')).toEqual({ turns: 0, contextTokens: null })
})

test('Claude context tokens follow the latest main reply and reset on compaction', () => {
  const reply = (input: number) => ({
    type: 'assistant',
    sessionId: 'active',
    cwd: '/test/repo',
    timestamp: '2026-01-01T00:00:00Z',
    message: {
      role: 'assistant',
      content: 'ok',
      usage: { input_tokens: input, cache_creation_input_tokens: 20, cache_read_input_tokens: 300 },
    },
  })
  const boundary = { type: 'system', subtype: 'compact_boundary', sessionId: 'active' }
  const parse = (rows: object[]) =>
    parseClaudeHistory(rows.map((row) => JSON.stringify(row)).join('\n'), 'active', '/test/repo')
      .contextTokens
  expect(parse([reply(1), { ...reply(9000), isSidechain: true }, reply(5)])).toBe(325)
  expect(parse([reply(5), boundary])).toBeNull()
})

test('Antigravity thread stats count explicit user inputs and the latest input tokens', () => {
  const rows = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nhi\n</USER_REQUEST>',
      created_at: '2026-01-01T00:00:00Z',
    },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', input_tokens: 10, cache_read_tokens: 90 },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', input_tokens: 20, cache_read_tokens: 180 },
  ]
  expect(agyThreadStats(rows.map((row) => JSON.stringify(row)).join('\n'))).toEqual({
    turns: 1,
    contextTokens: 200,
  })
})
