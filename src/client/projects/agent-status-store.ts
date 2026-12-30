import { computed, effect, signal, untracked } from 'hono/jsx/signal'
import { providerLabels, type Agent, type AgentStatuses } from '../../shared/project'
import { openUpdateStream } from '../update-stream'
import { syncProjectAgents, selectedAgentId } from './projects-store'
import { api } from '../api'
import { startupModelName } from './models-store'

const fetchedAgentStatuses = signal<AgentStatuses>({})
export const pageVisible = signal(!document.hidden)
const seenDoneAgentIds = signal<ReadonlySet<string>>(new Set())
const statusesBeforeClosing = signal<AgentStatuses>({})

export const agentStatuses = computed<AgentStatuses>(() => {
  const seen = seenDoneAgentIds.value
  const latest = Object.fromEntries(
    Object.entries(fetchedAgentStatuses.value).map(([id, status]) => [
      id,
      status.state === 'done' && seen.has(id) ? { ...status, state: 'idle' } : status,
    ]),
  )
  return { ...latest, ...statusesBeforeClosing.value }
})

export async function keepStatusesWhileClosing<T>(ids: string[], close: () => Promise<T>) {
  const statuses = agentStatuses.peek()
  statusesBeforeClosing.value = {
    ...statusesBeforeClosing.peek(),
    ...Object.fromEntries(ids.flatMap((id) => (statuses[id] ? [[id, statuses[id]]] : []))),
  }
  try {
    return await close()
  } finally {
    statusesBeforeClosing.value = Object.fromEntries(
      Object.entries(statusesBeforeClosing.peek()).filter(([id]) => !ids.includes(id)),
    )
  }
}

export function agentDisplayName(agent: Agent) {
  if (agent.name !== providerLabels[agent.provider]) return agent.name
  return (
    agent.delegatedFrom?.promptName ||
    agentStatuses.value[agent.id]?.title ||
    startupModelName(agent) ||
    agent.name
  )
}

export const hasWorkingAgent = computed(() =>
  Object.values(agentStatuses.value).some(({ state }) => state === 'working'),
)

export function watchAgentStatuses() {
  document.addEventListener('visibilitychange', () => {
    pageVisible.value = !document.hidden
  })

  effect(() => {
    const statuses = fetchedAgentStatuses.value
    const openedId = selectedAgentId.value
    const seenIds = [...untracked(() => seenDoneAgentIds.value)].filter(
      (id) => statuses[id]?.state === 'done',
    )
    if (pageVisible.value && openedId && statuses[openedId]?.state === 'done')
      seenIds.push(openedId)
    seenDoneAgentIds.value = new Set(seenIds)
  })

  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
  const base = icon.href
  effect(() => {
    const states = new Set(Object.values(agentStatuses.value).map(({ state }) => state))
    if (states.has('confirm')) states.add('blocked')
    const status = ['blocked', 'done', 'working'].find((state) => states.has(state))
    const href = status ? base + '?status=' + status : base
    if (icon.href !== href) icon.href = href
  })

  openUpdateStream<AgentStatuses>(
    () => '/api' + api.agents.statuses.$path(),
    (statuses) => {
      fetchedAgentStatuses.value = statuses
      void syncProjectAgents(statuses)
    },
    () => {
      fetchedAgentStatuses.value = {}
    },
  )
}
