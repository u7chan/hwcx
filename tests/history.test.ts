import { expect, test } from 'bun:test'
import {
  codexCommandText,
  codexHistoryMessages,
  codexMessages,
} from '../src/server/providers/codex'
import { generatedImageFile } from '../src/server/conversation/generated-images'

const turn = {
  startedAt: 1,
  completedAt: 3,
  durationMs: 2000,
  items: [
    { type: 'userMessage' as const, content: [{ type: 'text', text: 'question' }] },
    { type: 'agentMessage' as const, phase: 'commentary', text: 'partial', completedAtMs: 1500 },
  ],
}

test('interrupted Codex turns keep partial responses and mark only their last message', () => {
  expect(codexMessages({ ...turn, status: 'interrupted' })).toEqual([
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
    })[0]?.commandFailed,
  ).toBe(true)
  expect(codexCommandText('git status')).toBe('git status')
  expect(codexCommandText("/bin/bash -lc 'unterminated")).toBe("/bin/bash -lc 'unterminated")
})

test('Codex marks only the messages added after the one that started the turn', () => {
  const added = { type: 'userMessage' as const, content: [{ type: 'text', text: 'added' }] }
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
  const boundary = { type: 'contextCompaction' as const }
  const messages = codexHistoryMessages(
    [
      { ...turn, status: 'completed', items: [boundary] },
      {
        ...turn,
        status: 'completed',
        items: [
          ...turn.items,
          boundary,
          { type: 'agentMessage', phase: 'final_answer', text: 'done' },
        ],
      },
    ],
    false,
  )
  expect(messages.map((message) => message.role)).toEqual([
    'compaction',
    'user',
    'compaction',
    'assistant',
  ])
})

test('Codex attaches generated images to the next reply or shows them alone until it arrives', () => {
  const threadId = crypto.randomUUID()
  const image = (path: string | null) => ({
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

test('only image names inside a thread folder resolve to a generated image', () => {
  const threadId = crypto.randomUUID()
  expect(generatedImageFile('codex', threadId, 'exec-1.png')?.name).toEndWith(
    `/generated_images/${threadId}/exec-1.png`,
  )
  expect(generatedImageFile('agy', threadId, 'cat_1.jpg')?.name).toEndWith(
    `/brain/${threadId}/cat_1.jpg`,
  )
  for (const name of ['../auth.png', '..', 'auth.json', '.png', 'a/b.png'])
    expect(generatedImageFile('agy', threadId, name)).toBeNull()
  expect(generatedImageFile('codex', '..', 'exec-1.png')).toBeNull()
  expect(generatedImageFile('claude', threadId, 'exec-1.png')).toBeNull()
})
