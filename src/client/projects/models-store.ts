import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import type { Agent, Catalog } from '../../shared/project'

export const catalog = signal<Catalog | null | undefined>(undefined)
export async function loadModels() {
  catalog.value ??= undefined
  try {
    const response = await api.models.$get()
    if (!response.ok) throw new Error()
    catalog.value = await response.json()
  } catch {
    catalog.value ??= null
  }
}

export function startupModelName(agent: Agent) {
  return catalog.value?.[agent.provider]?.find((m) =>
    agent.model ? m.id === agent.model : m.isDefault,
  )?.name
}

export function claudeAliasName(agent: Agent, modelId: string) {
  if (agent.provider !== 'claude') return undefined
  return catalog.value?.claude.find((m) => m.id === modelId)?.name
}
