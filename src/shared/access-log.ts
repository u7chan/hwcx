import type { Provider } from './project'

export type HostAccess = { host: string; allowed: boolean; count: number; lastAt: number }

export type AccessLogSummary = {
  agentId: string
  name: string
  provider: Provider
  model?: string
  folder: string
  startedAt: number
  ended: boolean
  hostCount: number
}

export type AccessLog = AccessLogSummary & { hosts: HostAccess[] }

export const otherHosts = '*'
export const accessLogDays = 90
