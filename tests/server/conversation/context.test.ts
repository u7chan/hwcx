import { expect, test } from 'bun:test'
import { contextUsage } from '../../../src/server/conversation/context'

test('Context usage keeps the compaction point only when it fits in the window', () => {
  expect(contextUsage(69475, 1000000, 367000)).toEqual({
    tokens: 69475,
    window: 1000000,
    compactAt: 367000,
  })
  for (const compactAt of [undefined, 0, -1, 1000001, NaN])
    expect(contextUsage(69475, 1000000, compactAt)).toStrictEqual({
      tokens: 69475,
      window: 1000000,
    })
})

test('Context usage keeps the window while the used tokens are unknown', () => {
  expect(contextUsage(null, 1000000, 367000)).toStrictEqual({ tokens: null, window: 1000000 })
  expect(contextUsage(null, 0)).toBeNull()
})
