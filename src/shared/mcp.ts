import type { Provider } from './project'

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
  tools?: McpTool[]
}

export type McpErrorCode = 'not-installed' | 'failed'

export type ProviderMcpResult = {
  provider: Provider
  servers: McpServer[]
  error?: McpErrorCode
}
