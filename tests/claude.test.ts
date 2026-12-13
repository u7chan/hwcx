import { expect, test } from 'bun:test'
import { parseClaudeMessages } from '../src/server/claude'
import { sandbox } from '../src/server/sample-projects'

test('Claude history only includes visible text from the selected sandbox session', () => {
  const row = {
    cwd: sandbox,
    sessionId: 'active',
    type: 'user',
    message: { role: 'user', content: 'hello' },
    timestamp: '2026-01-01T00:00:00Z',
  }
  const content = [
    row,
    { ...row, cwd: '/other' },
    { ...row, sessionId: 'other' },
    { ...row, isMeta: true },
    { ...row, message: { role: 'user', content: [{ type: 'tool_result', content: 'hidden' }] } },
    {
      ...row,
      type: 'assistant',
      message: {
        role: 'assistant',
        content: [
          { type: 'thinking', text: 'hidden' },
          { type: 'text', text: 'hi' },
        ],
      },
    },
  ]
    .map((item) => JSON.stringify(item))
    .join('\n')
  const timestampMs = Date.parse(row.timestamp)
  expect(parseClaudeMessages(content + '\n{', 'active')).toEqual([
    { role: 'user', text: 'hello', timestampMs },
    { role: 'assistant', text: 'hi', timestampMs },
  ])
})
