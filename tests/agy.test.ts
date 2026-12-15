import { expect, test } from 'bun:test'
const sandbox = '/test/repo'
import {
  agyContext,
  insertByTime,
  parseAgyMessages,
  parseAgyThreads,
  parseAgyUserShellCommands,
} from '../src/server/providers/agy'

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
  expect(parseAgyThreads(history, sandbox)).toEqual([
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

test('Antigravity shows run_command calls with output and user shell commands by time', () => {
  const created_at = '2026-01-01T12:00:00Z'
  const timestampMs = Date.parse(created_at)
  const call = (name: string, args: object) => ({ name, args })
  const transcript = [
    {
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: '<USER_REQUEST>\nrun\n</USER_REQUEST>',
    },
    {
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      tool_calls: [
        call('read_file', { Path: '"a.txt"' }),
        call('run_command', { CommandLine: '"echo done | wc -c"' }),
      ],
    },
    { type: 'GENERIC', source: 'MODEL', content: 'file contents' },
    {
      type: 'GENERIC',
      source: 'MODEL',
      content:
        'Created At: x\nCompleted At: y\nCommand exited with code 0.\n\nCommand output:\n5\r\n',
    },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', content: 'ok' },
  ].map((row) => JSON.stringify({ ...row, created_at }))
  const messages = parseAgyMessages(transcript.join('\n'))
  expect(
    parseAgyMessages(transcript.join('\n').replace('code 0.', 'code 1.'))[1]?.commandFailed,
  ).toBe(true)
  expect(messages).toEqual([
    { role: 'user', text: 'run', timestampMs },
    { role: 'command', text: 'echo done | wc -c', ranBy: 'agent', output: '5\n', timestampMs },
    { role: 'assistant', text: 'ok', timestampMs },
  ])
  const id = crypto.randomUUID()
  const shell = { display: 'ls -la', workspace: sandbox, type: 'shell' }
  const history = [
    { ...shell, timestamp: timestampMs - 1 },
    { ...shell, conversationId: id, timestamp: timestampMs - 1 },
    { ...shell, conversationId: crypto.randomUUID(), timestamp: timestampMs - 1 },
    { display: 'run', workspace: sandbox, conversationId: id, timestamp: timestampMs },
  ]
    .map((row) => JSON.stringify(row))
    .join('\n')
  const commands = parseAgyUserShellCommands(history, id)
  expect(commands).toEqual([
    {
      role: 'command',
      text: 'ls -la',
      ranBy: 'user',
      outputUnrecorded: true,
      timestampMs: timestampMs - 1,
    },
  ])
  expect(insertByTime(messages, commands).map((message) => message.text)).toEqual([
    'ls -la',
    'run',
    'echo done | wc -c',
    'ok',
  ])
})
