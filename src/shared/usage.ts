import type { Provider } from './project'

export type UsageWindow = { percent: number; resetsAt: number | null } | 'unlimited'

export type UsageWindows = { fiveHour: UsageWindow; week: UsageWindow }

export type ProviderUsage = {
  provider: Provider
  failed: boolean
  fiveHour: UsageWindow | null
  week: UsageWindow | null
  fetchedAt: number | null
}
