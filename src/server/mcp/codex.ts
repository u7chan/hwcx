import type { McpServer, McpSource, McpStatus, McpToggleRequest, McpTool } from '../../shared/mcp'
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
export type RawCodexAppsConfig = Record<string, { enabled?: unknown } | null | undefined>

export type CodexMcpReadResult = {
  servers: McpServer[]
  connectorsEnabled: boolean
}

type CodexConfigReadResult = {
  config?: {
    mcp_servers?: RawCodexConfiguredServers | null
    apps?: RawCodexAppsConfig | null
    features?: { apps?: unknown } | null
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
const bareTomlKey = /^[A-Za-z0-9_-]+$/

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : ''
}

function formatTomlKey(key: string) {
  return bareTomlKey.test(key) ? key : JSON.stringify(key)
}

export function codexToggleKeyPath(request: McpToggleRequest) {
  if (request.target === 'connectors') return 'features.apps'
  const section = request.source === 'connector' ? 'apps' : 'mcp_servers'
  return `${section}.${formatTomlKey(request.id)}.enabled`
}

function isConnectorEnabled(
  appsConfig: RawCodexAppsConfig | null | undefined,
  connectorId: string,
) {
  const entry =
    appsConfig && Object.hasOwn(appsConfig, connectorId) ? appsConfig[connectorId] : null
  if (typeof entry?.enabled === 'boolean') return entry.enabled
  return appsConfig?._default?.enabled !== false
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

function splitCodexApps(
  entry: RawCodexServerStatus,
  appsConfig?: RawCodexAppsConfig | null,
): McpServer[] {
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

  function pushConnector(connectorId: string, name: string, tools: McpTool[]) {
    const enabled = isConnectorEnabled(appsConfig, connectorId)
    if (!enabled) {
      servers.push({
        name,
        source: 'connector',
        status: 'disabled',
        toggleId: connectorId,
        enabled: false,
      })
      return
    }
    const status = connectorStatus(entry, tools.length)
    servers.push({
      name,
      source: 'connector',
      status,
      toggleId: connectorId,
      enabled: true,
      ...(status === 'connected' ? { tools } : {}),
    })
  }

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
    pushConnector(connectorId, name || connectorId, tools)
  }

  for (const [connectorId, tools] of toolsByConnector) {
    if (seen.has(connectorId)) continue
    const name = namesFromTools.get(connectorId) || connectorId
    pushConnector(connectorId, name, tools)
  }

  return servers
}

export function parseCodexMcp(
  configuredServers: RawCodexConfiguredServers | null | undefined,
  statusEntries: RawCodexServerStatus[],
  appsConfig?: RawCodexAppsConfig | null,
): McpServer[] {
  const servers: McpServer[] = []
  const seen = new Set<string>()

  for (const entry of statusEntries) {
    const name = nonEmptyString(entry?.name)
    if (!name) continue
    if (name === 'codex_apps') {
      servers.push(...splitCodexApps(entry, appsConfig))
      continue
    }
    seen.add(name)
    const hasConfigured = !!configuredServers && Object.hasOwn(configuredServers, name)
    const configured = hasConfigured ? configuredServers[name] : undefined
    const source: McpSource = nonEmptyString(entry.pluginId) ? 'plugin' : 'user'
    const toggleFields =
      source === 'user' && hasConfigured
        ? { toggleId: name, enabled: configured?.enabled !== false }
        : {}
    if (configured?.enabled === false) {
      servers.push({ name, source, status: 'disabled', ...toggleFields })
      continue
    }
    const tools = extractTools(entry.tools)
    if (entry.authStatus === 'notLoggedIn' && !entry.serverInfo && tools.length === 0) {
      servers.push({ name, source, status: 'needs-auth', ...toggleFields })
      continue
    }
    if (nonEmptyString(entry.toolsError)) {
      servers.push({ name, source, status: 'failed', ...toggleFields })
      continue
    }
    if (entry.serverInfo != null || tools.length > 0) {
      servers.push({ name, source, status: 'connected', ...toggleFields, tools })
      continue
    }
    servers.push({ name, source, status: 'enabled', ...toggleFields })
  }

  if (configuredServers && typeof configuredServers === 'object') {
    for (const [name, config] of Object.entries(configuredServers)) {
      if (!name || name === 'codex_apps' || seen.has(name)) continue
      const enabled = config?.enabled !== false
      const status: McpStatus = enabled ? 'enabled' : 'disabled'
      servers.push({ name, source: 'user', status, toggleId: name, enabled })
    }
  }

  return servers
}

export function readCodexMcp(
  cwd: string,
  runCodex: CodexRunner = withCodex,
): Promise<CodexMcpReadResult> {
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
      const config = configResult?.config
      return {
        servers: parseCodexMcp(config?.mcp_servers, statuses, config?.apps),
        connectorsEnabled: config?.features?.apps !== false,
      }
    },
    { cwd, timeoutMs: codexMcpTimeoutMs },
  )
}

export function writeCodexMcpToggle(
  cwd: string,
  request: McpToggleRequest,
  runCodex: CodexRunner = withCodex,
): Promise<void> {
  return runCodex(
    async (call) => {
      await call('config/value/write', {
        keyPath: codexToggleKeyPath(request),
        value: request.enabled,
        mergeStrategy: 'upsert',
      })
    },
    { cwd, timeoutMs: codexMcpTimeoutMs },
  )
}
