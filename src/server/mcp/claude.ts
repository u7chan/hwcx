import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { McpServer, McpSource, McpStatus, McpToggleRequest, McpTool } from '../../shared/mcp'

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

export type ClaudeMcpReadResult = {
  servers: McpServer[]
  connectorsEnabled: boolean
}

export type ClaudeMcpSettings = {
  connectorsEnabled: boolean
  deniedServerNames: string[]
}

const connectorNamePrefix = 'claude.ai '
const pluginNamePrefix = 'plugin:'

function defaultClaudeSettingsPath() {
  return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')
}

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function simpleDeniedServerName(entry: unknown) {
  if (!isPlainObject(entry)) return ''
  const keys = Object.keys(entry)
  if (keys.length !== 1 || keys[0] !== 'serverName') return ''
  return nonEmptyString(entry.serverName)
}

function isSimpleServerNameDeny(entry: unknown, serverName: string) {
  if (!isPlainObject(entry)) return false
  const keys = Object.keys(entry)
  return keys.length === 1 && keys[0] === 'serverName' && entry.serverName === serverName
}

function isNotFound(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
}

async function readClaudeSettingsFile(settingsPath: string): Promise<{
  settings: Record<string, unknown>
  mode: number
}> {
  let raw: string
  let mode = 0o600
  try {
    raw = await readFile(settingsPath, 'utf8')
    mode = (await stat(settingsPath)).mode & 0o777
  } catch (error) {
    if (isNotFound(error)) return { settings: {}, mode }
    throw error
  }
  if (!raw.trim()) return { settings: {}, mode }
  const parsed: unknown = JSON.parse(raw)
  if (!isPlainObject(parsed)) throw new Error('Invalid Claude settings format')
  return { settings: parsed, mode }
}

export async function readClaudeMcpSettings(
  settingsPath = defaultClaudeSettingsPath(),
): Promise<ClaudeMcpSettings> {
  const { settings } = await readClaudeSettingsFile(settingsPath)
  const connectorsEnabled = settings.disableClaudeAiConnectors !== true
  const deniedServerNames: string[] = []
  const seen = new Set<string>()
  if (Array.isArray(settings.deniedMcpServers)) {
    for (const entry of settings.deniedMcpServers) {
      const name = simpleDeniedServerName(entry)
      if (!name || seen.has(name)) continue
      seen.add(name)
      deniedServerNames.push(name)
    }
  }
  return { connectorsEnabled, deniedServerNames }
}

export async function writeClaudeMcpToggle(
  request: McpToggleRequest,
  settingsPath = defaultClaudeSettingsPath(),
): Promise<void> {
  if (request.target === 'server') {
    if (!nonEmptyString(request.id) || request.id.startsWith(pluginNamePrefix))
      throw new Error('Unsupported Claude MCP toggle target')
  }
  const { settings, mode } = await readClaudeSettingsFile(settingsPath)
  if (request.target === 'connectors') {
    if (request.enabled) delete settings.disableClaudeAiConnectors
    else settings.disableClaudeAiConnectors = true
  } else {
    if (settings.deniedMcpServers !== undefined && !Array.isArray(settings.deniedMcpServers))
      throw new Error('Invalid deniedMcpServers format')
    const current = Array.isArray(settings.deniedMcpServers) ? settings.deniedMcpServers : []
    if (request.enabled) {
      const next = current.filter((entry) => !isSimpleServerNameDeny(entry, request.id))
      if (next.length > 0) settings.deniedMcpServers = next
      else delete settings.deniedMcpServers
    } else if (!current.some((entry) => isSimpleServerNameDeny(entry, request.id))) {
      settings.deniedMcpServers = [...current, { serverName: request.id }]
    }
  }
  const dir = dirname(settingsPath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tempPath = join(
    dir,
    `.settings.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`,
  )
  try {
    await writeFile(tempPath, JSON.stringify(settings, null, 2) + '\n', { mode })
    await rename(tempPath, settingsPath)
  } catch (error) {
    await rm(tempPath, { force: true })
    throw error
  }
}

function claudeSource(server: RawClaudeServer, name: string): McpSource {
  if (server.source === 'plugin' || server.scope === 'plugin' || name.startsWith(pluginNamePrefix))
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

export function parseClaudeMcp(
  response: RawClaudeMcpStatus | null | undefined,
  settings?: ClaudeMcpSettings,
): McpServer[] {
  const deniedSet = new Set(settings?.deniedServerNames ?? [])
  const connectorsEnabled = settings?.connectorsEnabled !== false
  const servers: McpServer[] = []
  const seen = new Set<string>()
  if (response && Array.isArray(response.mcpServers)) {
    for (const raw of response.mcpServers) {
      const name = nonEmptyString(raw?.name)
      if (!name) continue
      const source = claudeSource(raw, name)
      const rawStatus = claudeStatus(raw?.status)
      const toggleable = source === 'user' || source === 'connector'
      const denied = toggleable && deniedSet.has(name)
      if (denied) {
        seen.add(name)
        if (source === 'connector' && !connectorsEnabled) continue
        servers.push({ name, source, status: 'disabled', toggleId: name, enabled: false })
        continue
      }
      const tools = claudeTools(raw?.tools)
      seen.add(name)
      const toggleFields =
        toggleable && rawStatus !== 'disabled' ? { toggleId: name, enabled: true } : {}
      servers.push({
        name,
        source,
        status: rawStatus,
        ...toggleFields,
        ...(tools !== undefined ? { tools } : {}),
      })
    }
  }
  for (const name of settings?.deniedServerNames ?? []) {
    if (seen.has(name) || name.startsWith(pluginNamePrefix)) continue
    const source: McpSource = name.startsWith(connectorNamePrefix) ? 'connector' : 'user'
    if (source === 'connector' && !connectorsEnabled) continue
    servers.push({
      name,
      source,
      status: 'disabled',
      toggleId: name,
      enabled: false,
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
  options: { timeoutMs?: number; pollIntervalMs?: number; settingsPath?: string } = {},
): Promise<ClaudeMcpReadResult> {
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
  let settings: ClaudeMcpSettings = { connectorsEnabled: true, deniedServerNames: [] }
  const startedAt = Date.now()
  try {
    settings = await readClaudeMcpSettings(options.settingsPath)
    await call('initialize')
    latest = await pollClaudeMcp(
      async () => {
        const status = await call<RawClaudeMcpStatus>('mcp_status')
        latest = status
        return status
      },
      { timeoutMs: Math.max(0, timeoutMs - (Date.now() - startedAt)), pollIntervalMs },
    )
    return {
      servers: parseClaudeMcp(latest, settings),
      connectorsEnabled: settings.connectorsEnabled,
    }
  } catch (error) {
    if (timedOut && latest !== undefined) {
      return {
        servers: parseClaudeMcp(latest, settings),
        connectorsEnabled: settings.connectorsEnabled,
      }
    }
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
