import type { Provider } from './project'

export const hwcxMcpName = 'hwcx'

export type McpSource = 'builtin' | 'user' | 'plugin' | 'connector'

export type McpStatus = 'enabled' | 'disabled' | 'connected' | 'pending' | 'needs-auth' | 'failed'

export type McpTool = {
  name: string
  description?: string
}

export type McpServer = {
  name: string
  source: McpSource
  status: McpStatus
  toggleId?: string
  enabled?: boolean
  tools?: McpTool[]
}

export type McpErrorCode = 'not-installed' | 'failed'

export type ProviderMcpResult = {
  provider: Provider
  servers: McpServer[]
  connectorsEnabled?: boolean
  error?: McpErrorCode
}

export type McpToggleRequest =
  | { target: 'connectors'; enabled: boolean }
  | { target: 'server'; source: 'user' | 'connector'; id: string; enabled: boolean }

export type RemoteMcpServer = {
  name: string
  url: string
}

export type RegisteredRemoteMcpServer = RemoteMcpServer & {
  enabled: boolean
}

export type RemoteMcpFailure = 'unreachable' | 'timeout' | 'not-mcp' | 'tools-failed'

export type RemoteMcpCheck =
  | { ok: true; elapsedMs: number; tools: McpTool[] }
  | { ok: false; reason: RemoteMcpFailure; httpStatus?: number }
