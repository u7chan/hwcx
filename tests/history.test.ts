import { expect, test } from 'bun:test'
import { codexMessages } from '../src/server/providers/codex'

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
      turnStatus: 'interrupted',
    },
  ])
  expect(
    codexMessages({ ...turn, status: 'interrupted', items: turn.items.slice(0, 1) })[0]?.turnStatus,
  ).toBe('interrupted')
})

test('Codex distinguishes active, completed and failed turns without exposing progress messages', () => {
  for (const status of ['inProgress', 'completed', 'failed'] as const) {
    const messages = codexMessages({ ...turn, status })
    expect(messages).toHaveLength(1)
    expect(messages[0]?.turnStatus).toBe(status === 'inProgress' ? 'working' : status)
  }
})
