import { signal } from 'hono/jsx/signal'
import type { McpErrorCode, McpServer } from '../../shared/mcp'
import type { Provider } from '../../shared/project'
import { api } from '../api'

export type ProviderMcpState = {
  servers: McpServer[] | null
  connectorsEnabled?: boolean
  loading: boolean
  error: McpErrorCode | null
  toggleError: string | null
  pendingToggles: ReadonlySet<string>
}

function initialState(): ProviderMcpState {
  return {
    servers: null,
    loading: false,
    error: null,
    toggleError: null,
    pendingToggles: new Set(),
  }
}

export const mcpProvider = signal<Provider>('codex')
export const selectedMcpServer = signal<McpServer | null>(null)
export const mcpByProvider = signal<Record<Provider, ProviderMcpState>>({
  codex: initialState(),
  claude: initialState(),
  agy: initialState(),
})

const requestSeq: Record<Provider, number> = { codex: 0, claude: 0, agy: 0 }
const queuedRefresh: Record<Provider, boolean> = { codex: false, claude: false, agy: false }

function updateProvider(provider: Provider, changes: Partial<ProviderMcpState>) {
  const current = mcpByProvider.value
  mcpByProvider.value = {
    ...current,
    [provider]: { ...current[provider], ...changes },
  }
}

function setPendingToggle(provider: Provider, key: string, pending: boolean) {
  const next = new Set(mcpByProvider.value[provider].pendingToggles)
  if (pending) next.add(key)
  else next.delete(key)
  updateProvider(provider, { pendingToggles: next })
}

async function readErrorMessage(response: { json: () => Promise<unknown> }) {
  try {
    const body = (await response.json()) as { error?: unknown }
    if (typeof body?.error === 'string' && body.error) return body.error
  } catch {}
  return 'MCP の設定を変更できませんでした'
}

export async function loadMcp(provider: Provider, refresh = false) {
  const current = mcpByProvider.value[provider]
  if (current.loading) {
    if (refresh) queuedRefresh[provider] = true
    return
  }
  const seq = ++requestSeq[provider]
  updateProvider(provider, { loading: true, toggleError: null })
  try {
    const response = await api.mcp[':provider'].$get({
      param: { provider },
      query: refresh ? { refresh: '1' } : {},
    })
    if (!response.ok) throw new Error()
    const data = await response.json()
    if (requestSeq[provider] === seq) {
      updateProvider(provider, {
        servers: data.servers,
        connectorsEnabled: data.connectorsEnabled,
        error: data.error ?? null,
        loading: false,
      })
    } else {
      updateProvider(provider, { loading: false })
    }
  } catch {
    updateProvider(provider, {
      error: 'failed',
      loading: false,
    })
  }
  if (queuedRefresh[provider]) {
    queuedRefresh[provider] = false
    void loadMcp(provider, true)
  }
}

export async function toggleMcpServer(provider: Provider, server: McpServer) {
  if (
    provider === 'agy' ||
    !server.toggleId ||
    (server.source !== 'user' && server.source !== 'connector')
  )
    return
  const current = mcpByProvider.value[provider]
  const key = `${server.source}:${server.toggleId}`
  if (current.pendingToggles.has(key) || current.pendingToggles.has('connectors')) return
  const nextEnabled = server.enabled === false
  setPendingToggle(provider, key, true)
  updateProvider(provider, { toggleError: null })
  try {
    const response = await api.mcp[':provider'].$put({
      param: { provider },
      json: {
        target: 'server',
        source: server.source,
        id: server.toggleId,
        enabled: nextEnabled,
      },
    })
    if (!response.ok) {
      updateProvider(provider, { toggleError: await readErrorMessage(response) })
      return
    }
    requestSeq[provider]++
    const servers = mcpByProvider.value[provider].servers
    if (servers) {
      updateProvider(provider, {
        servers: servers.map((item) => {
          if (item.source !== server.source || item.toggleId !== server.toggleId) return item
          if (!nextEnabled) {
            return {
              name: item.name,
              source: item.source,
              status: 'disabled',
              toggleId: item.toggleId,
              enabled: false,
            }
          }
          return {
            ...item,
            status: 'enabled',
            enabled: true,
          }
        }),
      })
    }
    if (nextEnabled) void loadMcp(provider, true)
  } catch {
    updateProvider(provider, { toggleError: 'MCP の設定を変更できませんでした' })
  } finally {
    setPendingToggle(provider, key, false)
  }
}

export async function toggleMcpConnectors(provider: Provider, enabled: boolean) {
  if (provider === 'agy') return
  const current = mcpByProvider.value[provider]
  if (current.pendingToggles.size > 0 || current.loading) return
  setPendingToggle(provider, 'connectors', true)
  updateProvider(provider, { toggleError: null })
  try {
    const response = await api.mcp[':provider'].$put({
      param: { provider },
      json: { target: 'connectors', enabled },
    })
    if (!response.ok) {
      updateProvider(provider, { toggleError: await readErrorMessage(response) })
      return
    }
    requestSeq[provider]++
    if (!enabled) {
      const servers = mcpByProvider.value[provider].servers
      updateProvider(provider, {
        connectorsEnabled: false,
        ...(servers ? { servers: servers.filter((item) => item.source !== 'connector') } : {}),
      })
    } else {
      updateProvider(provider, { connectorsEnabled: true })
      void loadMcp(provider, true)
    }
  } catch {
    updateProvider(provider, { toggleError: 'MCP の設定を変更できませんでした' })
  } finally {
    setPendingToggle(provider, 'connectors', false)
  }
}

export function selectMcpServer(server: McpServer) {
  selectedMcpServer.value = server
}

export function openMcp() {
  void loadMcp(mcpProvider.value, false)
}

export function selectMcpProvider(provider: Provider) {
  mcpProvider.value = provider
  void loadMcp(provider, false)
}

export function refreshMcp() {
  void loadMcp(mcpProvider.value, true)
}
