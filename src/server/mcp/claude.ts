import type { McpServer, McpSource, McpStatus, McpTool } from '../../shared/mcp'

const claudeMcpCommand = [
  'claude',
  '-p',
  '--verbose',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--no-session-persistence',
  '--tools',
  '',
  '--settings',
  JSON.stringify({ disableAllHooks: true }),
]

const defaultTimeoutMs = 9000
const defaultPollIntervalMs = 300

const allowedStatuses = new Set<McpStatus>([
  'enabled',
  'disabled',
  'connected',
  'pending',
  'needs-auth',
  'failed',
])

type RawClaudeTool = {
  name?: unknown
}

type RawClaudeServer = {
  name?: unknown
  status?: unknown
  source?: unknown
  scope?: unknown
  config?: { type?: unknown } | null
  tools?: RawClaudeTool[] | null
}

export type RawClaudeMcpStatus = {
  connectorsPending?: unknown
  mcpServers?: RawClaudeServer[] | null
}

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function claudeSource(server: RawClaudeServer, name: string): McpSource {
  if (server.source === 'plugin' || server.scope === 'plugin' || name.startsWith('plugin:'))
    return 'plugin'
  if (
    server.source === 'claudeai' ||
    server.scope === 'claudeai' ||
    server.config?.type === 'claudeai-proxy'
  )
    return 'connector'
  return 'user'
}

function claudeStatus(value: unknown): McpStatus {
  return typeof value === 'string' && allowedStatuses.has(value as McpStatus)
    ? (value as McpStatus)
    : 'failed'
}

function claudeTools(rawTools: RawClaudeServer['tools']): McpTool[] | undefined {
  if (!Array.isArray(rawTools)) return undefined
  const tools: McpTool[] = []
  for (const item of rawTools) {
    const name = nonEmptyString(item?.name)
    if (name) tools.push({ name })
  }
  return tools
}

export function isClaudeMcpPending(response: RawClaudeMcpStatus | null | undefined) {
  if (!response || typeof response !== 'object') return false
  if (response.connectorsPending === true) return true
  return (
    Array.isArray(response.mcpServers) &&
    response.mcpServers.some((server) => server?.status === 'pending')
  )
}

export function parseClaudeMcp(response: RawClaudeMcpStatus | null | undefined): McpServer[] {
  if (!response || !Array.isArray(response.mcpServers)) return []
  const servers: McpServer[] = []
  for (const raw of response.mcpServers) {
    const name = nonEmptyString(raw?.name)
    if (!name) continue
    const source = claudeSource(raw, name)
    const status = claudeStatus(raw?.status)
    const tools = claudeTools(raw?.tools)
    servers.push({
      name,
      source,
      status,
      ...(tools !== undefined ? { tools } : {}),
    })
  }
  return servers
}

type PollOptions = {
  timeoutMs?: number
  pollIntervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export async function pollClaudeMcp(
  requestStatus: () => Promise<RawClaudeMcpStatus>,
  options: PollOptions = {},
) {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs
  const pollIntervalMs = options.pollIntervalMs ?? defaultPollIntervalMs
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  const deadline = now() + timeoutMs
  let latest: RawClaudeMcpStatus | undefined

  while (true) {
    latest = await requestStatus()
    if (!isClaudeMcpPending(latest)) return latest
    const remaining = deadline - now()
    if (remaining <= 0) return latest
    await sleep(Math.min(pollIntervalMs, remaining))
  }
}

export async function readClaudeMcp(
  cwd: string,
  options: { timeoutMs?: number; pollIntervalMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? defaultTimeoutMs
  const pollIntervalMs = options.pollIntervalMs ?? defaultPollIntervalMs
  const proc = Bun.spawn(claudeMcpCommand, {
    cwd,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'ignore',
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      proc.kill('SIGKILL')
    } catch {}
  }, timeoutMs)

  const reader = proc.stdout.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let sequence = 0

  async function call<T>(subtype: string): Promise<T> {
    const requestId = `mcp-${++sequence}`
    proc.stdin.write(
      JSON.stringify({
        type: 'control_request',
        request_id: requestId,
        request: { subtype },
      }) + '\n',
    )
    await proc.stdin.flush()
    while (true) {
      const end = buffer.indexOf('\n')
      if (end < 0) {
        const { value, done } = await reader.read()
        if (done) throw new Error('Claude disconnected')
        buffer += value
        continue
      }
      const line = buffer.slice(0, end).trim()
      buffer = buffer.slice(end + 1)
      if (!line) continue
      let message: {
        type?: string
        response?: { request_id?: string; subtype?: string; response?: T }
      }
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message.type !== 'control_response' || message.response?.request_id !== requestId)
        continue
      if (message.response.subtype && message.response.subtype !== 'success')
        throw new Error('Claude request failed')
      return message.response.response as T
    }
  }

  let latest: RawClaudeMcpStatus | undefined
  const startedAt = Date.now()
  try {
    await call('initialize')
    latest = await pollClaudeMcp(
      async () => {
        const status = await call<RawClaudeMcpStatus>('mcp_status')
        latest = status
        return status
      },
      { timeoutMs: Math.max(0, timeoutMs - (Date.now() - startedAt)), pollIntervalMs },
    )
    return parseClaudeMcp(latest)
  } catch (error) {
    if (timedOut && latest !== undefined) return parseClaudeMcp(latest)
    throw error
  } finally {
    clearTimeout(timer)
    try {
      proc.stdin.end()
    } catch {}
    try {
      proc.kill('SIGKILL')
    } catch {}
  }
}
