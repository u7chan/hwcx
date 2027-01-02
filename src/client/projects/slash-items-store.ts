import { computed, signal } from 'hono/jsx/signal'
import type { SlashItem } from '../../shared/slash-items'
import { api } from '../api'
import { conversationMode } from './navigation-store'
import { getSelectedAgent, restartingAgentIds, selectedAgentId } from './projects-store'

const itemsByAgent = signal<Record<string, SlashItem[]>>({})
const latestRequests = new Map<string, symbol>()

export const slashItems = computed(() => itemsByAgent.value[selectedAgentId.value ?? ''] ?? [])

const readyAgentId = computed(() => {
  const agent = getSelectedAgent()
  if (!agent || agent.paused || conversationMode.value !== 'GUI') return
  return restartingAgentIds.value.has(agent.id) ? undefined : agent.id
})

export async function loadSlashItems(agentId: string) {
  const request = Symbol()
  latestRequests.set(agentId, request)
  try {
    const response = await api.conversation['slash-items'].$get({ query: { agentId } })
    if (!response.ok) return
    const items = await response.json()
    if (latestRequests.get(agentId) === request)
      itemsByAgent.value = { ...itemsByAgent.value, [agentId]: items }
  } catch {
    return
  }
}

export function prepareSlashItems() {
  if (readyAgentId.value) void loadSlashItems(readyAgentId.value)
}
