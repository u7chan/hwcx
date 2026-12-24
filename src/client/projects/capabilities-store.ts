import { signal } from 'hono/jsx/signal'
import type { Capabilities } from '../../shared/capabilities'
import { api } from '../api'

type CapabilitiesState = Capabilities | 'loading' | 'unrecorded' | 'failed'

export const shownCapabilities = signal<{ agentId: string; state: CapabilitiesState } | null>(null)

async function fetchCapabilities(agentId: string): Promise<CapabilitiesState> {
  try {
    const response = await api.conversation.capabilities.$get({ query: { agentId } })
    if (!response.ok) return 'failed'
    return (await response.json()).capabilities ?? 'unrecorded'
  } catch {
    return 'failed'
  }
}

export async function loadCapabilities(agentId: string) {
  const loading = { agentId, state: 'loading' as const }
  shownCapabilities.value = loading
  const state = await fetchCapabilities(agentId)
  if (shownCapabilities.value === loading) shownCapabilities.value = { agentId, state }
}
