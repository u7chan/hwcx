import { computed, signal } from 'hono/jsx/signal'
import type { SlashItem } from '../../shared/slash-items'
import { api } from '../api'
import { conversationMode } from './navigation-store'
import { getSelectedAgent, restartingAgentIds, selectedAgentId } from './projects-store'

const itemsByAgent = signal<Record<string, SlashItem[]>>({})

export const slashItems = computed(() => itemsByAgent.value[selectedAgentId.value ?? ''] ?? [])

const readyAgentId = computed(() => {
  const agent = getSelectedAgent()
  if (!agent || agent.paused || conversationMode.value !== 'GUI') return
  return restartingAgentIds.value.has(agent.id) ? undefined : agent.id
})

export async function loadSlashItems(agentId: string) {
  try {
    const response = await api.conversation['slash-items'].$get({ query: { agentId } })
    if (!response.ok) return
    itemsByAgent.value = { ...itemsByAgent.value, [agentId]: await response.json() }
  } catch {
    return
  }
}

export function prepareSlashItems() {
  if (readyAgentId.value) void loadSlashItems(readyAgentId.value)
}
