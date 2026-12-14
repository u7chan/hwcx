import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { contextUsage } from '../src/server/conversation/context'
import { codexContext, readCodexContextFromTail } from '../src/server/providers/codex'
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
  expect(
    parseClaudeHistory(rows.map((row) => JSON.stringify(row)).join('\n'), 'active', '/test/repo')
      .compactedAt,
  ).toBe(Date.parse(boundary.timestamp))
})
