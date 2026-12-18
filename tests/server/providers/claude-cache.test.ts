import { expect, test } from 'bun:test'
import { promptCacheTracker } from '../../../src/server/providers/claude-cache'
import { promptCacheTtlMs } from '../../../src/shared/prompt-cache'

const sessionId = 'active'
const startMs = Date.parse('2026-01-01T00:00:00Z')
const minuteMs = 60_000

function request(id: string, atMs: number, querySource = 'repl_main_thread') {
  return {
    type: 'api-request',
    sessionId,
    id,
    querySource,
    timestamp: new Date(atMs).toISOString(),
  }
}

function response(
  requestRef: string,
  usage: { write1h?: number; write5m?: number; read?: number },
  overrides: { model?: string; effort?: string } = {},
) {
  const write1h = usage.write1h ?? 0
  const write5m = usage.write5m ?? 0
  return {
    type: 'assistant',
    sessionId,
    requestRef,
    perTurnEffort: overrides.effort ?? 'low',
    message: {
      role: 'assistant',
      model: overrides.model ?? 'claude-haiku-5-5',
      stop_reason: 'end_turn',
      usage: {
        cache_creation_input_tokens: write1h + write5m,
        cache_read_input_tokens: usage.read ?? 0,
        cache_creation: {
          ephemeral_1h_input_tokens: write1h,
          ephemeral_5m_input_tokens: write5m,
        },
      },
    },
  }
}

function expiry(rows: object[]) {
  const tracker = promptCacheTracker(sessionId)
  for (const row of rows) tracker.read(row)
  return tracker.expiresAt
}

test('Claude prompt cache expires an hour after the request that wrote it for an hour', () => {
  expect(expiry([request('a', startMs), response('a', { write1h: 100 })])).toBe(
    startMs + promptCacheTtlMs,
  )
  expect(expiry([request('a', startMs), response('a', { write1h: 100, write5m: 10 })])).toBeNull()
  expect(expiry([request('a', startMs), response('a', {})])).toBeNull()
  expect(expiry([request('a', startMs, 'compact'), response('a', { write1h: 100 })])).toBeNull()
})

test('Claude prompt cache is extended by a read only while the tracked cache is alive', () => {
  const written = [request('a', startMs), response('a', { write1h: 100 })]
  const readAt = startMs + 30 * minuteMs
  expect(expiry([...written, request('b', readAt), response('b', { read: 100 })])).toBe(
    readAt + promptCacheTtlMs,
  )
  expect(expiry([request('b', readAt), response('b', { read: 100 })])).toBeNull()

  const lateAt = startMs + promptCacheTtlMs
  expect(expiry([...written, request('b', lateAt), response('b', { read: 100 })])).toBeNull()
  expect(
    expiry([...written, request('b', readAt), response('b', { read: 100 }, { effort: 'medium' })]),
  ).toBeNull()
})

test('Claude prompt cache counts each response once and drops it after compaction or a model change', () => {
  const written = [request('a', startMs), response('a', { write1h: 100 })]
  expect(expiry([...written, response('a', { write5m: 10 })])).toBe(startMs + promptCacheTtlMs)

  const boundary = { type: 'system', subtype: 'compact_boundary', sessionId }
  expect(expiry([...written, boundary])).toBeNull()

  const modelChanged = {
    type: 'user',
    sessionId,
    message: {
      role: 'user',
      content:
        '<local-command-stdout>\u001b[2mSet model to `Opus 5.5`\u001b[22m</local-command-stdout>',
    },
  }
  expect(expiry([...written, modelChanged])).toBeNull()
  expect(
    expiry([
      ...written,
      modelChanged,
      request('b', startMs + minuteMs),
      response('b', { read: 1 }),
    ]),
  ).toBeNull()
})
