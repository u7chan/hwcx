import { computed, signal } from 'hono/jsx/signal'
import type { PullRequest } from '../../server/conversation/pull-request'
import { api } from '../api'
import { pageVisible } from './agent-status-store'
import { historyState, working } from './history-store'
import { projectsState, selectedAgentId } from './projects-store'

const requests = signal<Record<string, PullRequest | null>>({})
const latestPullRequest = computed(() => requests.value[selectedAgentId.value ?? ''] ?? null)
export function agentPullRequest(id: string) {
  return selectedAgentId.value === id ? pullRequest.value : requests.value[id]
}

const hiddenAfterMerge = computed(() => {
  const mergedAtMs = latestPullRequest.value?.mergedAtMs ?? null
  if (mergedAtMs === null) return false
  const history = historyState.value
  if (history === null) return true
  if (!Array.isArray(history)) return false
  return history.some(
    ({ role, timestampMs }) => role === 'user' && timestampMs !== null && timestampMs > mergedAtMs,
  )
})

export const pullRequest = computed(() => (hiddenAfterMerge.value ? null : latestPullRequest.value))

const pending = new Map<string, AbortController>()

async function loadPullRequest(agentId: string, refresh: boolean) {
  if (pending.has(agentId) && !refresh) return
  pending.get(agentId)?.abort()
  const controller = new AbortController()
  pending.set(agentId, controller)
  try {
    const response = await api.conversation['pull-request'].$get(
      {
        query: { agentId, refresh: refresh ? '1' : '0' },
      },
      { init: { signal: controller.signal } },
    )
    const data = await response.json()
    if (!controller.signal.aborted && 'pullRequest' in data)
      requests.value = { ...requests.peek(), [agentId]: data.pullRequest }
  } catch {
    return
  } finally {
    if (!controller.signal.aborted) pending.delete(agentId)
  }
}

const agentIds = computed(() => {
  const state = projectsState.value
  if (state.status !== 'ready') return ''
  return state.projects
    .flatMap((project) => project.agents.map((agent) => agent.id))
    .sort()
    .join('\n')
})

export function watchPullRequests() {
  if (!pageVisible.value || !agentIds.value) return
  const ids = agentIds.value.split('\n')
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  async function update() {
    for (const id of ids) {
      if (stopped) return
      await loadPullRequest(id, false)
    }
    if (!stopped) timer = setTimeout(update, 60_000)
  }
  void update()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}

export function watchPullRequest() {
  const agentId = selectedAgentId.value
  if (agentId) void loadPullRequest(agentId, false)
}

export function refreshPullRequestAfterWork() {
  if (!pageVisible.value || working.value) return
  const agentId = selectedAgentId.peek()
  if (agentId) void loadPullRequest(agentId, true)
}
