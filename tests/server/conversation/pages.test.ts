import { expect, test } from 'bun:test'
import type { DisplayedMessage } from '../../../src/server/conversation/command-output'
import { pageStart } from '../../../src/server/conversation/pages'

type Item = Partial<DisplayedMessage>

function messagesOf(...items: Item[]): DisplayedMessage[] {
  return items.map((item, index) => ({
    id: String(index),
    role: 'user',
    text: '',
    timestampMs: null,
    ...item,
  }))
}

function turns(count: number, replies: number, text = '') {
  return messagesOf(
    ...Array.from({ length: count }, () => [
      { text },
      ...Array.from({ length: replies }, (): Item => ({ role: 'assistant' })),
    ]).flat(),
  )
}

test('a page holds whole turns up to 50 items', () => {
  expect(pageStart(turns(10, 9))).toBe(50)
  expect(pageStart(turns(10, 9), 50)).toBe(0)
  expect(pageStart(turns(10, 10))).toBe(110 - 44)
  expect(pageStart(turns(3, 9))).toBe(0)
  expect(pageStart([])).toBe(0)
})

test('a page stops before 100,000 UTF-8 bytes, but always holds the latest turn', () => {
  const inBytes = 'あ'.repeat(15_000)
  expect(pageStart(turns(4, 0, inBytes))).toBe(2)
  expect(pageStart(turns(4, 0, 'a'.repeat(120_000)))).toBe(3)
  expect(pageStart(turns(4, 80))).toBe(243)
})

test('only requests and notifications start a turn', () => {
  const reply: Item = { role: 'assistant' }
  const filler = Array.from({ length: 48 }, () => reply)
  const startAfter = (...items: Item[]) => pageStart(messagesOf({}, ...items, ...filler))
  const exchange = { kind: 'request', peer: 'a', direction: 'from' } as const
  for (const start of [
    {},
    { exchange },
    { role: 'notification' },
    { role: 'command', ranBy: 'user' },
  ] satisfies Item[])
    expect(startAfter(reply, start)).toBe(2)
  for (const inside of [
    { sentMidTurn: true },
    { continuesMessage: true },
    { role: 'command', ranBy: 'agent' },
    { role: 'exchange' },
    { role: 'compaction' },
  ] satisfies Item[])
    expect(startAfter(reply, inside)).toBe(0)
  expect(pageStart(messagesOf(reply, reply, {}, ...filler))).toBe(0)
  expect(pageStart(messagesOf(reply, reply, {}))).toBe(0)
  expect(pageStart(messagesOf(...filler, ...filler))).toBe(0)
})
