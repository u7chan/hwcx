import type { McpServer, McpSource, McpStatus, McpTool } from '../../shared/mcp'
import { withCodex } from '../providers/codex'

type RawCodexTool = {
  name?: unknown
  description?: unknown
  _meta?: Record<string, unknown> | null
}

type RawCodexAppMeta = {
  connectorId?: unknown
  connector_id?: unknown
  connectorName?: unknown
  connector_name?: unknown
}

export type RawCodexServerStatus = {
  name?: unknown
  pluginId?: unknown
  serverInfo?: unknown
  tools?: Record<string, RawCodexTool> | RawCodexTool[] | null
  toolListMeta?: Record<string, unknown> | null
  toolsError?: unknown
  authStatus?: unknown
}

export type RawCodexConfiguredServers = Record<string, { enabled?: unknown } | null | undefined>

type CodexConfigReadResult = {
  config?: {
    mcp_servers?: RawCodexConfiguredServers | null
  } | null
}

type CodexMcpServerStatusPage = {
  data?: RawCodexServerStatus[]
  nextCursor?: string | null
}

type CodexCaller = <T>(method: string, params: object) => Promise<T>
type CodexRunner = <T>(
  read: (call: CodexCaller) => Promise<T>,
  options?: { cwd?: string; timeoutMs?: number },
) => Promise<T>

const codexMcpTimeoutMs = 15000

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function toAllowedTool(raw: RawCodexTool | null | undefined, fallbackName = ''): McpTool | null {
  const name = nonEmptyString(raw?.name) || fallbackName
  if (!name) return null
  const description = nonEmptyString(raw?.description)
  return description ? { name, description } : { name }
}

function rawToolEntries(
  rawTools: RawCodexServerStatus['tools'],
): [fallbackName: string, tool: RawCodexTool][] {
  if (!rawTools || typeof rawTools !== 'object') return []
  if (Array.isArray(rawTools))
    return rawTools.filter((item): item is RawCodexTool => !!item).map((item) => ['', item])
  return Object.entries(rawTools).filter(([, value]) => !!value && typeof value === 'object')
}

function extractTools(rawTools: RawCodexServerStatus['tools']): McpTool[] {
  const tools: McpTool[] = []
  for (const [fallbackName, raw] of rawToolEntries(rawTools)) {
    const tool = toAllowedTool(raw, fallbackName)
    if (tool) tools.push(tool)
  }
  return tools
}

function connectorStatus(entry: RawCodexServerStatus, toolCount: number): McpStatus {
  if (entry.authStatus === 'notLoggedIn' && !entry.serverInfo && toolCount === 0)
    return 'needs-auth'
  if (nonEmptyString(entry.toolsError)) return 'failed'
  return 'connected'
}

function splitCodexApps(entry: RawCodexServerStatus): McpServer[] {
  const metaList = Array.isArray(entry.toolListMeta?.['openai/apps'])
    ? (entry.toolListMeta['openai/apps'] as RawCodexAppMeta[])
    : []
  const toolsByConnector = new Map<string, McpTool[]>()
  const namesFromTools = new Map<string, string>()

  for (const [fallbackName, raw] of rawToolEntries(entry.tools)) {
    const connectorId =
      nonEmptyString(raw._meta?.connector_id) || nonEmptyString(raw._meta?.connectorId)
    if (!connectorId) continue
    const tool = toAllowedTool(raw, fallbackName)
    if (tool) {
      const list = toolsByConnector.get(connectorId)
      if (list) list.push(tool)
      else toolsByConnector.set(connectorId, [tool])
    }
    const metaName =
      nonEmptyString(raw._meta?.connector_name) || nonEmptyString(raw._meta?.connectorName)
    if (metaName && !namesFromTools.has(connectorId)) namesFromTools.set(connectorId, metaName)
  }

  const servers: McpServer[] = []
  const seen = new Set<string>()

  for (const app of metaList) {
    const connectorId = nonEmptyString(app?.connectorId) || nonEmptyString(app?.connector_id)
    if (!connectorId || seen.has(connectorId)) continue
    seen.add(connectorId)
    const name =
      nonEmptyString(app?.connectorName) ||
      nonEmptyString(app?.connector_name) ||
      namesFromTools.get(connectorId) ||
      ''
    const tools = toolsByConnector.get(connectorId) ?? []
    if (!name && tools.length === 0) continue
    const status = connectorStatus(entry, tools.length)
    servers.push({
      name: name || connectorId,
      source: 'connector',
      status,
      ...(status === 'connected' ? { tools } : {}),
    })
  }

  for (const [connectorId, tools] of toolsByConnector) {
    if (seen.has(connectorId)) continue
    const name = namesFromTools.get(connectorId) || connectorId
    const status = connectorStatus(entry, tools.length)
    servers.push({
      name,
      source: 'connector',
      status,
      ...(status === 'connected' ? { tools } : {}),
    })
  }

  return servers
}

export function parseCodexMcp(
  configuredServers: RawCodexConfiguredServers | null | undefined,
  statusEntries: RawCodexServerStatus[],
): McpServer[] {
  const servers: McpServer[] = []
  const seen = new Set<string>()

  for (const entry of statusEntries) {
    const name = nonEmptyString(entry?.name)
    if (!name) continue
    if (name === 'codex_apps') {
      servers.push(...splitCodexApps(entry))
      continue
    }
    seen.add(name)
    const configured = configuredServers?.[name]
    const source: McpSource = nonEmptyString(entry.pluginId) ? 'plugin' : 'user'
    if (configured?.enabled === false) {
      servers.push({ name, source, status: 'disabled' })
      continue
    }
    const tools = extractTools(entry.tools)
    if (entry.authStatus === 'notLoggedIn' && !entry.serverInfo && tools.length === 0) {
      servers.push({ name, source, status: 'needs-auth' })
      continue
    }
    if (nonEmptyString(entry.toolsError)) {
      servers.push({ name, source, status: 'failed' })
      continue
    }
    if (entry.serverInfo != null || tools.length > 0) {
      servers.push({ name, source, status: 'connected', tools })
      continue
    }
    servers.push({ name, source, status: 'enabled' })
  }

  if (configuredServers && typeof configuredServers === 'object') {
    for (const [name, config] of Object.entries(configuredServers)) {
      if (!name || name === 'codex_apps' || seen.has(name)) continue
      const status: McpStatus = config?.enabled === false ? 'disabled' : 'enabled'
      servers.push({ name, source: 'user', status })
    }
  }

  return servers
}

export function readCodexMcp(cwd: string, runCodex: CodexRunner = withCodex) {
  return runCodex(
    async (call) => {
      const configResult = await call<CodexConfigReadResult>('config/read', {})
      const statuses: RawCodexServerStatus[] = []
      const visitedCursors = new Set<string>()
      let cursor: string | null = null
      do {
        const page: CodexMcpServerStatusPage = await call('mcpServerStatus/list', {
          detail: 'toolsAndAuthOnly',
          ...(cursor ? { cursor } : {}),
        })
        if (Array.isArray(page?.data)) statuses.push(...page.data)
        const next: string | null = nonEmptyString(page?.nextCursor) || null
        if (next && visitedCursors.has(next)) break
        if (next) visitedCursors.add(next)
        cursor = next
      } while (cursor)
      return parseCodexMcp(configResult?.config?.mcp_servers, statuses)
    },
    { cwd, timeoutMs: codexMcpTimeoutMs },
  )
}
