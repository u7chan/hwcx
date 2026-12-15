import { expect, test } from 'bun:test'
import { formatFinishedTime } from '../../../src/client/projects/clock'

test('finished work shows the time today and the date on other days', () => {
  const now = new Date(2026, 11, 15, 0, 5).getTime()
  expect(formatFinishedTime(new Date(2026, 11, 15, 0, 1).getTime(), now)).toBe('00:01')
  expect(formatFinishedTime(new Date(2026, 11, 14, 23, 59).getTime(), now)).toBe('12/14')
  expect(formatFinishedTime(new Date(2025, 11, 15, 0, 1).getTime(), now)).toBe('12/15')
})
