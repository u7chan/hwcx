import { computed, signal } from 'hono/jsx/signal'
import type { PullRequest } from '../../server/conversation/pull-request'
import { api } from '../api'
import { pageVisible } from './agent-status-store'
import { historyState, working } from './history-store'
import { selectedAgentId } from './projects-store'

const latestPullRequest = signal<PullRequest | null>(null)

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

let latestRequest = 0

async function loadPullRequest(agentId: string, refresh: boolean) {
  const request = ++latestRequest
  try {
    const response = await api.conversation['pull-request'].$get({
      query: { agentId, refresh: refresh ? '1' : '0' },
    })
    const data = await response.json()
    if (request === latestRequest && 'pullRequest' in data)
      latestPullRequest.value = data.pullRequest
  } catch {
    return
  }
}

export function watchPullRequest() {
  const agentId = selectedAgentId.value
  latestRequest++
  latestPullRequest.value = null
  if (agentId) void loadPullRequest(agentId, false)
}

export function refreshPullRequestAfterWork() {
  if (!pageVisible.value || working.value) return
  const agentId = selectedAgentId.peek()
  if (agentId) void loadPullRequest(agentId, true)
}
