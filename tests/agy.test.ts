import { expect, test } from 'bun:test'
import { sandbox } from '../src/server/sample-projects'
import { parseAgyMessages, parseAgyThreads } from '../src/server/agy'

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
