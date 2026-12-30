import { expect, test } from 'bun:test'
import { Compactions } from '../../../src/server/conversation/compaction'
import type { Message } from '../../../src/server/conversation/history'

const request: Message = { role: 'user', text: '/compact', timestampMs: 1000 }
const temporaryRequest: Message = { ...request, id: 'compact-1000' }
const boundary: Message = { role: 'compaction', text: '', timestampMs: 3000 }
const idle = { threadPrefix: 'active', working: false, blocked: false, messages: [] as Message[] }
const running = { ...idle, working: true, statusSinceMs: 1250 }
const completed = { ...idle, messages: [request, boundary] }
const tracker = () => new Compactions(() => {})

test('delayed start survives idle reads and resubscription only for the same conversation', () => {
  const state = tracker()
  state.accept('a', idle, 1100)
  expect(state.apply('a', idle, 5000)).toEqual({
    compactingSinceMs: 1100,
    messages: [{ ...request, id: 'compact-1100', timestampMs: 1100 }],
  })
  expect(state.apply('b', idle, 5000).messages).toEqual([])
  expect(state.apply('a', { ...idle, threadPrefix: 'other' }, 5000).messages).toEqual([])
  expect(state.apply('a', running, 6000).compactingSinceMs).toBe(1100)
  expect(state.apply('a', running, 20000).compactingSinceMs).toBe(1100)
  expect(
    state.apply('a', { ...running, messages: completed.messages }).compactingSinceMs,
  ).toBeUndefined()
  expect(state.apply('a', completed).messages).toEqual(completed.messages)
})

test('a recorded request replaces the temporary bubble and retains the GUI clock', () => {
  const state = tracker()
  state.accept('a', idle, 1100)
  const inProgress = { ...running, messages: [request] }
  expect(state.apply('a', inProgress)).toEqual({ messages: [request], compactingSinceMs: 1100 })
  expect(state.apply('a', inProgress).compactingSinceMs).toBe(1100)
  expect(state.apply('a', completed).messages).toEqual(completed.messages)
  expect(state.apply('a', completed).compactingSinceMs).toBeUndefined()
})

test('an interrupted operation without a CLI record stays before the next successful request', () => {
  const state = tracker()
  state.accept('a', idle, 1000)
  state.apply('a', running)
  expect(state.apply('a', idle, 1200)).toEqual({
    messages: [temporaryRequest],
    compactingSinceMs: undefined,
  })
  state.accept('a', idle, 1400)
  expect(state.apply('a', running).messages).toHaveLength(2)
  for (let i = 0; i < 2; i++)
    expect(state.apply('a', completed).messages).toEqual([temporaryRequest, request, boundary])
  state.accept('a', completed, 4000)
  expect(state.apply('a', completed, 4100).compactingSinceMs).toBe(4000)
  expect(state.apply('a', completed, 4100).messages).toHaveLength(4)
})

test('no start or a terminal returning to idle does not create a completion', () => {
  for (const snapshot of [idle, { ...idle, statusSinceMs: 1300 }, { ...idle, blocked: true }]) {
    const state = tracker()
    state.accept('a', idle, 1000)
    const result = state.apply('a', snapshot, snapshot === idle ? 12000 : 1400)
    expect(result).toEqual({ messages: [temporaryRequest], compactingSinceMs: undefined })
  }
})

test('only a current TUI request can restore compaction without server state', () => {
  const state = tracker()
  expect(state.apply('a', running).compactingSinceMs).toBeUndefined()
  expect(state.apply('a', { ...running, messages: [request] }).compactingSinceMs).toBe(1000)
  expect(
    state.apply('a', { ...running, statusSinceMs: 3000, messages: [request] }).compactingSinceMs,
  ).toBeUndefined()
  expect(state.apply('a', completed).compactingSinceMs).toBeUndefined()
})

test('confirmed stop keeps an interrupted request across reads and later turns', () => {
  const state = tracker()
  state.accept('a', idle, 1000)
  state.apply('a', running)
  state.stop('a', 'active')
  const stopped: Message = { ...temporaryRequest, turnEndStatus: 'interrupted' }
  expect(state.apply('a', idle)).toEqual({ messages: [stopped], compactingSinceMs: undefined })
  expect(state.apply('a', completed).messages).toEqual([stopped, request, boundary])
})

test('an explicit CLI failure ends the clock before hc returns to idle', () => {
  const state = tracker()
  state.accept('a', idle, 1000)
  const failed = { ...request, turnEndStatus: 'failed' as const }
  const snapshot = { ...running, messages: [failed] }
  expect(state.apply('a', snapshot)).toEqual({ messages: [failed], compactingSinceMs: undefined })
  expect(state.apply('a', snapshot).compactingSinceMs).toBeUndefined()
})
