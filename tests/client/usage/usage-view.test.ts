import { expect, test } from 'bun:test'
import { fetchedText, usageView } from '../../../src/client/usage/usage-view'

const at = Date.parse('2026-12-30T12:00:00Z')

test('usage can be read as used or remaining while levels follow the used amount', () => {
  const usage = {
    provider: 'claude' as const,
    failed: false,
    fiveHour: { percent: 89.5, resetsAt: at + 90 * 60_000 },
    week: { percent: 12.3, resetsAt: at },
    fetchedAt: at,
  }
  expect(usageView(usage, at, 'used').fiveHour).toMatchObject({
    fill: 89.5,
    label: '89%',
    level: 'warn',
    note: 'あと 1時間30分',
  })
  expect(usageView(usage, at, 'remaining').fiveHour).toMatchObject({
    fill: 10.5,
    label: '11%',
    level: 'warn',
  })
  expect(usageView(usage, at, 'used').week.label).toBe('—')
})

test('a spent week stops only an existing five hour window', () => {
  const week = { percent: 100, resetsAt: null }
  const view = (fiveHour: { percent: number; resetsAt: null } | 'unlimited') =>
    usageView({ provider: 'codex', failed: false, fiveHour, week, fetchedAt: at }, at, 'remaining')
  expect(view({ percent: 10, resetsAt: null }).fiveHour.note).toBe('週の上限で停止')
  expect(view({ percent: 10, resetsAt: null }).week).toMatchObject({ fill: 0, label: '上限' })
  expect(view('unlimited').fiveHour).toMatchObject({ note: '上限なし', stopped: false })
})

test('the fetched time rounds down to whole minutes', () => {
  expect(fetchedText([at], at + 59_000)).toBe('たった今取得')
  expect(fetchedText([at, at + 60_000], at + 119_000)).toBe('1分前に取得')
})
