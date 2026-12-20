import { signal } from 'hono/jsx/signal'
import type { McpErrorCode, McpServer } from '../../shared/mcp'
import type { Provider } from '../../shared/project'
import { api } from '../api'

export type ProviderMcpState = {
  servers: McpServer[] | null
  loading: boolean
  error: McpErrorCode | null
}

function initialState(): ProviderMcpState {
  return { servers: null, loading: false, error: null }
}

export const mcpProvider = signal<Provider>('codex')
export const mcpByProvider = signal<Record<Provider, ProviderMcpState>>({
  codex: initialState(),
  claude: initialState(),
  agy: initialState(),
})

function updateProvider(provider: Provider, changes: Partial<ProviderMcpState>) {
  const current = mcpByProvider.value
  mcpByProvider.value = {
    ...current,
    [provider]: { ...current[provider], ...changes },
  }
}

export async function loadMcp(provider: Provider, refresh = false) {
  const current = mcpByProvider.value[provider]
  if (current.loading) return
  updateProvider(provider, { loading: true })
  try {
    const response = await api.mcp[':provider'].$get({
      param: { provider },
      query: refresh ? { refresh: '1' } : {},
    })
    if (!response.ok) throw new Error()
    const data = await response.json()
    updateProvider(provider, {
      servers: data.servers,
      error: data.error ?? null,
      loading: false,
    })
  } catch {
    updateProvider(provider, {
      error: 'failed',
      loading: false,
    })
  }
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
