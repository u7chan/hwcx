import { expect, test } from 'bun:test'
import { sandbox } from '../src/server/projects/sample-projects'
import { agyContext, parseAgyMessages, parseAgyThreads } from '../src/server/providers/agy'

test('Antigravity displays user requests and Markdown without metadata or tool output', () => {
  const created_at = '2026-01-01T12:00:00Z'
  const timestampMs = Date.parse(created_at)
  const transcript = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nfirst\nsecond\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nextra',
    },
    { type: 'TOOL_RESULT', source: 'MODEL', content: 'tool output' },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: '**answer**' },
  ].map((row) => JSON.stringify({ ...row, created_at }))
  expect(parseAgyMessages([...transcript, '{"partial"'].join('\n'))).toEqual([
    { role: 'user', text: 'first\nsecond', timestampMs },
    { role: 'assistant', text: '**answer**', timestampMs },
  ])
})

test('Antigravity lists sandbox threads by last prompt with the first prompt as title', () => {
  const id = crypto.randomUUID()
  const other = crypto.randomUUID()
  const row = { workspace: sandbox, conversationId: id, display: 'first', timestamp: 1000 }
  const history = [
    row,
    { ...row, conversationId: other, timestamp: 2000 },
    { ...row, display: 'last', timestamp: 3000 },
    { ...row, conversationId: other, type: 'slash_command', display: '/new', timestamp: 4000 },
    { ...row, workspace: '/elsewhere', conversationId: crypto.randomUUID() },
    { ...row, conversationId: 'invalid' },
  ]
    .map((item) => JSON.stringify(item))
    .join('\n')
  expect(parseAgyThreads(history)).toEqual([
    { id, title: 'first', updatedAt: 3 },
    { id: other, title: 'first', updatedAt: 2 },
  ])
})

test('Antigravity reports usage against auto-compaction separately from raw capacity', () => {
  const id = crypto.randomUUID()
  const title = `agy ${id} 17719 1048576 3.4607421875`
  expect(agyContext(title, id)).toEqual({
    tokens: 17719,
    window: 1048576,
    compactPercent: 3.4607421875,
  })
  expect(agyContext(title, crypto.randomUUID())).toBeNull()
  expect(agyContext(`agy ${id} 0 0 0`, id)).toBeNull()
  expect(agyContext(`agy ${id} 0 1048576 0`, id)).toEqual({
    tokens: 0,
    window: 1048576,
    compactPercent: 0,
  })
  expect(agyContext(`agy ${id} 1 100 NaN`, id)).toBeNull()
  expect(agyContext('Antigravity', id)).toBeNull()
})
