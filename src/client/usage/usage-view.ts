import type { ProviderUsage, UsageWindow } from '../../shared/usage'
import { formatClock } from '../projects/clock'

export function resetTimeText(resetsAt: number, at: number) {
  const date = new Date(resetsAt)
  const today = new Date(at)
  const tomorrow = new Date(at)
  tomorrow.setDate(today.getDate() + 1)
  const time = formatClock(resetsAt)
  if (date.toDateString() === today.toDateString()) return `今日 ${time}`
  if (date.toDateString() === tomorrow.toDateString()) return `明日 ${time}`
  return `${date.getMonth() + 1}/${date.getDate()}(${'日月火水木金土'[date.getDay()]}) ${time}`
}

type UsageDirection = 'used' | 'remaining'

const minuteMs = 60_000
const staleMs = 30 * minuteMs

function durationText(ms: number) {
  const minutes = Math.ceil(ms / minuteMs)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days) return `${days}日${hours ? `${hours}時間` : ''}`
  if (hours) return `${hours}時間${minutes % 60 ? `${minutes % 60}分` : ''}`
  return `${minutes}分`
}

function resetDurationText(ms: number) {
  const minutes = Math.ceil(ms / minuteMs)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days) return `${days}d${hours ? `${hours}h` : ''}`
  if (hours) return `${hours}h${minutes % 60 ? `${minutes % 60}m` : ''}`
  return `${minutes}m`
}

export function fetchedText(fetchedAt: number[], at: number) {
  if (!fetchedAt.length) return ''
  const minutes = Math.floor((at - Math.min(...fetchedAt)) / minuteMs)
  return minutes < 1 ? 'たった今取得' : `${durationText(minutes * minuteMs)}前に取得`
}

export type WindowView = {
  fill: number
  level: 'ok' | 'warn' | 'full' | 'unlimited' | 'unknown'
  label: string
  reset: string | null
  resetsAt?: number | null
  note: string
  stopped: boolean
}

export function usageLevel(percent: number): WindowView['level'] {
  return percent >= 90 ? 'full' : percent >= 70 ? 'warn' : 'ok'
}

function windowView(window: UsageWindow | null, at: number, direction: UsageDirection): WindowView {
  if (window === 'unlimited')
    return {
      fill: 0,
      level: 'unlimited',
      label: 'なし',
      reset: null,
      note: '上限なし',
      stopped: false,
    }
  if (!window)
    return {
      fill: 0,
      level: 'unknown',
      label: '—',
      reset: null,
      note: '取得できません',
      stopped: false,
    }
  const { percent, resetsAt } = window
  if (resetsAt && resetsAt <= at)
    return {
      fill: 0,
      level: 'unknown',
      label: '—',
      reset: null,
      note: 'リセット済み',
      stopped: false,
    }
  const used = Math.min(100, percent)
  const remaining = 100 - used
  const showsRemaining = direction === 'remaining'
  const reset = resetsAt ? resetDurationText(resetsAt - at) : null
  return {
    fill: showsRemaining ? remaining : used,
    level: usageLevel(percent),
    label: percent >= 100 ? '上限' : `${showsRemaining ? Math.ceil(remaining) : Math.floor(used)}%`,
    reset,
    resetsAt,
    note: reset ? `あと ${reset}` : 'リセット時刻は不明',
    stopped: percent >= 100,
  }
}

export function usageView(
  usage: Pick<ProviderUsage, 'fiveHour' | 'week' | 'failed' | 'fetchedAt'>,
  at: number,
  direction: UsageDirection,
) {
  const week = windowView(usage.week, at, direction)
  const fiveHour = windowView(usage.fiveHour, at, direction)
  const hasFiveHourLimit = fiveHour.level !== 'unlimited' && fiveHour.level !== 'unknown'
  return {
    week,
    fiveHour:
      week.stopped && hasFiveHourLimit
        ? { ...fiveHour, resetsAt: null, stopped: true, note: '週の上限で停止' }
        : fiveHour,
    outdated: usage.failed || at - (usage.fetchedAt ?? 0) > staleMs,
  }
}
