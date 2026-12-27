import type { Provider } from './project'

export type HostAccess = { host: string; allowed: boolean; count: number; lastAt: number }

export function isAgyTelemetryHost(provider: Provider, host: string) {
  return provider === 'agy' && host === 'play.googleapis.com'
}

export type AccessLogSummary = {
  agentId: string
  name: string
  provider: Provider
  model?: string
  folder: string
  startedAt: number
  ended: boolean
  hostCount: number
  callCount?: number
}

export type ToolCallState = 'running' | 'done' | 'failed' | 'refused' | 'unknown'

export type ToolCallSummary = {
  id: string
  server: string
  tool: string
  state: ToolCallState
  startedAt: number
}

export type ToolInput = { name: string; value: string }

export type ToolOutput = {
  kind: 'text' | 'image' | 'audio' | 'file'
  mimeType?: string
  size: number
}

export type ToolCall = ToolCallSummary & {
  endedAt?: number
  input: ToolInput[]
  omittedInput?: number
  output: ToolOutput[]
  reason?: string
}

export type AccessLog = AccessLogSummary & { hosts: HostAccess[]; calls?: ToolCallSummary[] }

export const otherHosts = '*'
export const accessLogDays = 90
export const maxToolCalls = 1000
