import { expect, test } from 'bun:test'
import { parseClaudeHistory } from '../src/server/providers/claude'
const sandbox = '/test/repo'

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
        model: 'claude-haiku-5-5',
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
  const history = parseClaudeHistory(content + '\n{', 'active', sandbox)
  expect(history.modelId).toBe('claude-haiku-5-5')
  expect(history.messages).toEqual([
    { role: 'user', text: 'hello', timestampMs },
    { role: 'assistant', text: 'hi', timestampMs },
  ])
})

test('Claude /clear leaves the new conversation empty until the first message', () => {
  const user = (content: string) =>
    JSON.stringify({
      type: 'user',
      cwd: sandbox,
      sessionId: 'new',
      message: { role: 'user', content },
    })
  const clear = user(
    '<command-name>/clear</command-name>\n    <command-message>clear</command-message>\n    <command-args></command-args>',
  )
  expect(parseClaudeHistory(clear, 'new', sandbox).messages).toEqual([])
  const text = '/clear の使い方を教えて'
  expect(parseClaudeHistory(clear + '\n' + user(text), 'new', sandbox).messages).toEqual([
    { role: 'user', text, timestampMs: null },
  ])
})

test('Claude interruption markers belong to the previous turn and are not user prompts', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const history = [
    row('user', 'first'),
    row('assistant', 'partial'),
    row('user', [{ type: 'text', text: '[Request interrupted by user for tool use]' }]),
    row('user', 'second'),
    row('user', '[Request interrupted by user]'),
    row('user', 'third'),
  ]
  expect(
    parseClaudeHistory(history.join('\n'), 'active', sandbox).messages.map((m) => [
      m.text,
      m.turnEndStatus,
    ]),
  ).toEqual([
    ['first', undefined],
    ['partial', 'interrupted'],
    ['second', 'interrupted'],
    ['third', undefined],
  ])
})

test('Claude shows user shell commands and Bash tool calls with their output', () => {
  const row = (role: string, content: unknown) =>
    JSON.stringify({ type: role, cwd: sandbox, sessionId: 'active', message: { role, content } })
  const history = [
    row('user', '<bash-input>ls -la</bash-input>'),
    row('user', '<bash-stdout>a.txt</bash-stdout><bash-stderr>warn</bash-stderr>'),
    row('user', 'run it'),
    row('assistant', [
      { type: 'tool_use', id: 'one', name: 'Bash', input: { command: 'cat a.txt' } },
    ]),
    row('assistant', [{ type: 'tool_use', id: 'two', name: 'Read', input: { path: 'a.txt' } }]),
    row('user', [
      { type: 'tool_result', tool_use_id: 'one', content: [{ type: 'text', text: 'hello' }] },
    ]),
    row('assistant', 'ok'),
  ]
  expect(parseClaudeHistory(history.join('\n'), 'active', sandbox).messages).toEqual([
    { role: 'command', text: 'ls -la', ranBy: 'user', output: 'a.txt\nwarn', timestampMs: null },
    { role: 'user', text: 'run it', timestampMs: null },
    { role: 'command', text: 'cat a.txt', ranBy: 'agent', output: 'hello', timestampMs: null },
    { role: 'assistant', text: 'ok', timestampMs: null },
  ])
})
