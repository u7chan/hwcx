import type { UsageWindow, UsageWindows } from '../../shared/usage'
import { withCodex } from '../providers/codex'

type RateLimitWindow = {
  usedPercent: number
  windowDurationMins: number
  resetsAt: number | null
}
export type RateLimits = {
  rateLimits: { primary: RateLimitWindow | null; secondary: RateLimitWindow | null }
}

const fiveHourMaxMinutes = 6 * 60
const weekMaxMinutes = 8 * 24 * 60

function readWindow(window?: RateLimitWindow): UsageWindow {
  if (!window) return 'unlimited'
  if (typeof window.usedPercent !== 'number') throw new Error('Codex usage is unreadable')
  return {
    percent: window.usedPercent,
    resetsAt: window.resetsAt ? window.resetsAt * 1000 : null,
  }
}

export function parseCodexUsage({ rateLimits }: RateLimits): UsageWindows {
  const windows = [rateLimits.primary, rateLimits.secondary].filter((window) => window !== null)
  const fiveHour = windows.find((window) => window.windowDurationMins <= fiveHourMaxMinutes)
  const week = windows.find(
    ({ windowDurationMins: minutes }) => minutes > fiveHourMaxMinutes && minutes <= weekMaxMinutes,
  )
  if (!fiveHour && !week) throw new Error('Codex usage has no known window')
  return { fiveHour: readWindow(fiveHour), week: readWindow(week) }
}

export function readCodexUsage() {
  return withCodex(async (call) => {
    const { account } = await call<{ account: { type: string } | null }>('account/read', {
      refreshToken: false,
    })
    if (account?.type !== 'chatgpt') return null
    return parseCodexUsage(await call<RateLimits>('account/rateLimits/read', {}))
  })
}
