import { expect, test } from 'bun:test'
import type { Message } from '../../../src/server/conversation/history'
import { parseAgyHistory } from '../../../src/server/providers/agy'
import { parseClaudeHistory } from '../../../src/server/providers/claude'
import { codexMessages } from '../../../src/server/providers/codex'

function idsOf(messages: Message[]) {
  const ids = messages.map(({ id }) => id)
  expect(ids).not.toContain(undefined)
  expect(new Set(ids).size).toBe(ids.length)
  return ids
}

test('Claude messages keep their IDs while later rows and results arrive', () => {
  const row = (uuid: string, type: string, content: unknown, changes = {}) => ({
    uuid,
    type,
    message: { role: type, content },
    sessionId: 'active',
    cwd: '/repo',
    timestamp: '2026-01-01T00:00:01Z',
    ...changes,
  })
  const bash = (id: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } })
  const boundary = {
    ...row('boundary', 'system', ''),
    subtype: 'compact_boundary',
    compactMetadata: { trigger: 'manual' },
    timestamp: '2026-01-01T00:00:03Z',
  }
  const compact =
    '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>'
  const rows = [
    row('ask', 'user', 'question'),
    row('reply', 'assistant', [{ type: 'text', text: 'looking' }, bash('one'), bash('two')]),
    row('result', 'user', [{ type: 'tool_result', tool_use_id: 'one', content: 'done' }]),
    row('shell', 'user', '<bash-input>ls</bash-input>'),
    boundary,
    row('compact', 'user', compact, { timestamp: '2026-01-01T00:00:02Z' }),
  ]
  const read = (count: number) =>
    parseClaudeHistory(
      rows
        .slice(0, count)
        .map((item) => JSON.stringify(item))
        .join('\n'),
      'active',
      '/repo',
    ).messages
  expect(idsOf(read(2))).toEqual(['ask', 'reply', 'one', 'two'])
  expect(idsOf(read(3))).toEqual(idsOf(read(2)))
  expect(idsOf(read(5))).toEqual(['ask', 'reply', 'one', 'two', 'shell', 'boundary'])
  expect(idsOf(read(6))).toEqual(['ask', 'reply', 'one', 'two', 'shell', 'compact', 'boundary'])
})

test('Codex messages are identified by turn and item, and a running command has no output', () => {
  const turn = (id: string, status: 'inProgress' | 'completed') => ({
    id,
    status,
    startedAt: 1,
    completedAt: null,
    durationMs: null,
    items: [
      { id: 'ask', type: 'userMessage' as const, content: [{ type: 'text', text: 'run' }] },
      {
        id: 'run',
        type: 'commandExecution' as const,
        command: 'ls',
        source: 'agent',
        status,
        aggregatedOutput: status === 'completed' ? '' : null,
      },
    ],
  })
  const running = codexMessages(turn('a', 'inProgress'))
  const completed = codexMessages(turn('a', 'completed'))
  expect(idsOf(running)).toEqual(idsOf(completed))
  expect([running[1]?.output, completed[1]?.output]).toEqual([undefined, ''])
  idsOf([...completed, ...codexMessages(turn('b', 'completed'))])
})

test('Antigravity IDs survive appended rows but not a replaced log', () => {
  const transcript = (createdAt: string, ...added: object[]) =>
    [
      {
        type: 'USER_INPUT',
        source: 'USER_EXPLICIT',
        content: '<USER_REQUEST>\nrun\n</USER_REQUEST>',
      },
      {
        type: 'PLANNER_RESPONSE',
        source: 'MODEL',
        content: 'running',
        tool_calls: ['ls', 'pwd'].map((command) => ({
          name: 'run_command',
          args: { CommandLine: JSON.stringify(command) },
        })),
      },
      ...added,
    ]
      .map((row, step_index) => JSON.stringify({ ...row, step_index, created_at: createdAt }))
      .join('\n')
  const first = '2026-01-01T00:00:00Z'
  const before = parseAgyHistory(transcript(first)).messages
  const after = parseAgyHistory(
    transcript(first, { type: 'GENERIC', source: 'MODEL', content: '\nCommand output:\nfile' }),
  ).messages
  expect(idsOf(after)).toEqual(idsOf(before))
  expect(after[2]?.output).toBe('file')
  const replaced = parseAgyHistory(transcript('2026-01-02T00:00:00Z')).messages
  expect(idsOf(replaced).filter((id) => idsOf(before).includes(id))).toEqual([])
})

test('Antigravity rows without a step index stay distinct within the same millisecond', () => {
  const rows = ['first', 'second', 'third'].map((text) =>
    JSON.stringify({
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>`,
      created_at: '2026-01-01T00:00:00Z',
    }),
  )
  const before = idsOf(parseAgyHistory(rows.slice(0, 2).join('\n')).messages)
  const after = idsOf(parseAgyHistory(rows.join('\n')).messages)
  expect(before).toHaveLength(2)
  expect(after.slice(0, 2)).toEqual(before)
})
