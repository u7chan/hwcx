import type { Provider } from './project'

export const autoRefreshIntervalMs = 10 * 60_000

export type UsageWindow = { percent: number; resetsAt: number | null } | 'unlimited'

export type UsageWindows = {
  fiveHour: UsageWindow
  week: UsageWindow
  claudeInAgy?: { fiveHour: UsageWindow; week: UsageWindow }
}

export type ProviderUsage = {
  provider: Provider
  version: string | null
  updateVersion: string | null
  failed: boolean
  fiveHour: UsageWindow | null
  week: UsageWindow | null
  claudeInAgy?: UsageWindows['claudeInAgy']
  fetchedAt: number | null
}
