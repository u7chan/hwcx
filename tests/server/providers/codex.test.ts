import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { expect, test } from 'bun:test'
import { withoutIds } from '../../helpers'
import { contextUsage } from '../../../src/server/conversation/context'
import {
  codexCommandText,
  codexConversationLocked,
  codexContext,
  codexHistoryMessages,
  codexMessages,
  codexRejectedCommand,
  codexThreadStats,
  readCodexContextFromTail,
} from '../../../src/server/providers/codex'

const turn = {
  id: 'turn',
  startedAt: 1,
  completedAt: 3,
  durationMs: 2000,
  items: [
    {
      id: 'userMessage',
      type: 'userMessage' as const,
      content: [{ type: 'text', text: 'question' }],
    },
    {
      id: 'agentMessage',
      type: 'agentMessage' as const,
      phase: 'commentary',
      text: 'partial',
      completedAtMs: 1500,
    },
  ],
}

test('interrupted Codex turns keep partial responses and mark only their last message', () => {
  expect(withoutIds(codexMessages({ ...turn, status: 'interrupted' }))).toEqual([
    { role: 'user', text: 'question', timestampMs: 1000 },
    {
      role: 'assistant',
      text: 'partial',
      timestampMs: 1500,
      durationMs: 2000,
      turnEndStatus: 'interrupted',
    },
  ])
  expect(
    codexMessages({ ...turn, status: 'interrupted', items: turn.items.slice(0, 1) })[0]
      ?.turnEndStatus,
  ).toBe('interrupted')
})

test('Codex distinguishes active, completed and failed turns without exposing progress messages', () => {
  for (const status of ['inProgress', 'completed', 'failed'] as const) {
    const messages = codexMessages({ ...turn, status })
    expect(messages).toHaveLength(1)
    expect(messages[0]?.turnEndStatus).toBe(status === 'inProgress' ? 'working' : status)
  }
})

test('a live Codex turn does not show a stop while earlier interruptions remain visible', () => {
  const interrupted = { ...turn, status: 'interrupted' as const }
  const messages = codexHistoryMessages([interrupted, interrupted], true)
  expect(messages.map((message) => [message.text, message.turnEndStatus])).toEqual([
    ['question', undefined],
    ['partial', 'interrupted'],
    ['question', 'working'],
  ])
  expect(codexHistoryMessages([interrupted], false)).toEqual(codexMessages(interrupted))
  expect(codexHistoryMessages([{ ...turn, status: 'failed' }], true)[0]?.turnEndStatus).toBe(
    'failed',
  )
})

test('Codex shows user and agent shell commands without the login shell wrapper', () => {
  const command = (raw: string, source: string) => ({
    id: 'commandExecution',
    type: 'commandExecution' as const,
    command: raw,
    source,
    aggregatedOutput: 'out',
    startedAtMs: 1200,
  })
  const messages = codexMessages({
    ...turn,
    status: 'completed',
    items: [
      command("/bin/bash -lc 'ls -la'", 'userShell'),
      command(
        `/bin/bash -lc "rg -g '"'!node_modules'"' x && printf '\\\\n'"`,
        'unifiedExecStartup',
      ),
    ],
  })
  expect(messages.map(({ text, ranBy, output }) => [text, ranBy, output])).toEqual([
    ['ls -la', 'user', 'out'],
    ["rg -g '!node_modules' x && printf '\\n'", 'agent', 'out'],
  ])
  expect(
    codexMessages({
      ...turn,
      status: 'completed',
      items: [{ ...command('false', 'agent'), exitCode: 1 }],
    })[0],
  ).toMatchObject({ exitCode: 1, commandFailed: true })
  expect(
    codexMessages({
      ...turn,
      status: 'completed',
      items: [{ ...command('sleep 2', 'agent'), durationMs: 2004 }],
    })[0]?.durationMs,
  ).toBe(2004)
  expect(codexCommandText('git status')).toBe('git status')
  expect(codexCommandText("/bin/bash -lc 'unterminated")).toBe("/bin/bash -lc 'unterminated")
})

test('Codex shows MCP tool calls with arguments and results, except the built-in server', () => {
  const call = (changes: object) => ({
    id: 'mcpToolCall',
    type: 'mcpToolCall' as const,
    server: 'demo-calc',
    tool: 'divide',
    arguments: { a: 1, b: 2 },
    status: 'completed',
    result: { content: [{ type: 'text', text: '0.5' }, { type: 'image' }] },
    durationMs: 12,
    startedAtMs: 1200,
    ...changes,
  })
  const messages = codexMessages({
    ...turn,
    status: 'completed',
    items: [
      call({}),
      call({ server: 'hwcx' }),
      call({ status: 'failed', result: null, error: { message: 'rejected' } }),
      call({ status: 'inProgress', result: null, durationMs: null }),
    ],
  })
  expect(messages[0]).toEqual({
    id: 'turn/mcpToolCall',
    role: 'command',
    text: '{"a":1,"b":2}',
    mcpTool: { server: 'demo-calc', name: 'divide' },
    ranBy: 'agent',
    output: '0.5',
    durationMs: 12,
    timestampMs: 1200,
  })
  expect(messages.map(({ output, commandFailed }) => [output, commandFailed])).toEqual([
    ['0.5', undefined],
    ['rejected', true],
    ['', undefined],
  ])
})

test('Codex marks only the messages added after the one that started the turn', () => {
  const added = {
    id: 'userMessage',
    type: 'userMessage' as const,
    content: [{ type: 'text', text: 'added' }],
  }
  const messages = codexMessages({
    ...turn,
    status: 'completed',
    items: [...turn.items, { ...added, startedAtMs: 2000 }],
  })
  expect(messages.map((message) => [message.text, message.sentMidTurn])).toEqual([
    ['question', undefined],
    ['added', true],
  ])
})

test('Codex keeps standalone and mid-turn compaction boundaries in order', () => {
  const boundary = { id: 'contextCompaction', type: 'contextCompaction' as const }
  const messages = codexHistoryMessages(
    [
      { ...turn, status: 'completed', items: [boundary] },
      {
        ...turn,
        status: 'completed',
        items: [
          ...turn.items,
          boundary,
          { id: 'agentMessage', type: 'agentMessage', phase: 'final_answer', text: 'done' },
        ],
      },
    ],
    false,
  )
  expect(messages[0]).toEqual({
    id: 'turn/contextCompaction/command',
    role: 'user',
    text: '/compact',
    timestampMs: 1000,
  })
  expect(messages.map((message) => message.role)).toEqual([
    'user',
    'compaction',
    'user',
    'compaction',
    'assistant',
  ])
})

test('Codex attaches generated images to the next reply or shows them alone until it arrives', () => {
  const threadId = crypto.randomUUID()
  const image = (path: string | null) => ({
    id: 'imageGeneration',
    type: 'imageGeneration' as const,
    completedAtMs: 1800,
    savedPath: path,
  })
  const items = [
    ...turn.items,
    image(`/home/me/.codex/generated_images/${threadId}/exec-1.png`),
    image(null),
    image(`/home/me/.codex/${threadId}/auth.png`),
  ]
  const images = [`/api/conversation/generated-images/codex/${threadId}/exec-1.png`]
  expect(codexMessages({ ...turn, status: 'inProgress', items }).slice(1)).toMatchObject([
    { role: 'assistant', text: '', images, timestampMs: 1800 },
  ])
  const answer = (text: string) => ({
    id: 'agentMessage',
    type: 'agentMessage' as const,
    phase: 'final_answer',
    text,
  })
  const answered = codexMessages({
    ...turn,
    status: 'completed',
    items: [...items, answer('done'), answer('more')],
  })
  expect(answered.map(({ text, images }) => [text, images])).toEqual([
    ['question', undefined],
    ['done', images],
    ['more', undefined],
  ])
})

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

test('Codex hides the usage emitted during compaction until the next token count', () => {
  const completed = JSON.stringify({
    type: 'event_msg',
    payload: { type: 'item_completed', item: { type: 'ContextCompaction' } },
  })
  const log = [usage(400), '{"type":"compacted"}', usage(500), completed].join('\n')
  expect(codexContext(log)).toBeNull()
  expect(codexThreadStats(log).contextTokens).toBeNull()
  expect(codexContext(log + '\n' + usage(600))?.tokens).toBe(600)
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

test('Codex thread stats count started turns and the latest context and final answer', () => {
  const reply = (phase: string, text: string) =>
    JSON.stringify({
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        phase,
        content: [{ type: 'output_text', text }],
      },
    })
  const started = JSON.stringify({ type: 'event_msg', payload: { type: 'task_started' } })
  const rows = [
    started,
    reply('final_answer', '**done**'),
    usage(400),
    started,
    reply('commentary', 'checking'),
    usage(700),
  ]
  expect(codexThreadStats(rows.join('\n'))).toEqual({
    turns: 2,
    contextTokens: 700,
    lastReply: 'done',
  })
  expect(codexThreadStats('')).toEqual({ turns: 0, contextTokens: null, lastReply: null })
})

test('Codex rejects a command only while it remains in the input', () => {
  const error = `• Unrecognized command '/hlep'. Type "/" for a list of supported commands.`
  const footer = '  GPT-6-Luna medium · Ask for approval'
  const screen = (input: string) => [error, '', input, footer].join('\n')
  expect(codexRejectedCommand(screen('› /hlep 一行目\n  二行目'), '/hlep')).toBe(true)
  expect(codexRejectedCommand(screen('› Ask Codex to do anything'), '/hlep')).toBe(false)
  expect(codexRejectedCommand(screen('› /help'), '/help')).toBe(false)
})

test('recognizes the Codex lock screen only at the terminal footer', () => {
  const lock = [
    '  🔒  This conversation is open in another app     r to retry',
    '      Close it there and press R to continue here.',
    '',
    '   r retry   f fork   ←/esc command center   ^c/q exit   ^t transcript',
  ].join('\n')
  expect(codexConversationLocked(lock + '\n')).toBe(true)
  expect(codexConversationLocked('This conversation is open in another app')).toBe(false)
  expect(codexConversationLocked(lock + '\n› Ask Codex')).toBe(false)
})

test('standalone Codex compaction requires success before displaying a divider', () => {
  for (const status of ['failed', 'interrupted', 'inProgress'] as const) {
    const messages = codexMessages({
      ...turn,
      status,
      items: [{ id: 'contextCompaction', type: 'contextCompaction' }],
    })
    expect(messages.map((m) => m.role)).toEqual(['user'])
  }
})
