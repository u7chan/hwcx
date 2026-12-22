import { signal } from 'hono/jsx/signal'
import type { PullRequest } from '../../server/conversation/pull-request'
import { api } from '../api'
import { pageVisible } from './agent-status-store'
import { working } from './history-store'
import { selectedAgentId } from './projects-store'

export const pullRequest = signal<PullRequest | null>(null)
let latestRequest = 0

async function loadPullRequest(agentId: string, refresh: boolean) {
  const request = ++latestRequest
  try {
    const response = await api.conversation['pull-request'].$get({
      query: { agentId, refresh: refresh ? '1' : '0' },
    })
    const data = await response.json()
    if (request === latestRequest && 'pullRequest' in data) pullRequest.value = data.pullRequest
  } catch {
    return
  }
}

export function watchPullRequest() {
  const agentId = selectedAgentId.value
  latestRequest++
  pullRequest.value = null
  if (agentId) void loadPullRequest(agentId, false)
}

export function refreshPullRequestAfterWork() {
  if (!pageVisible.value || working.value) return
  const agentId = selectedAgentId.peek()
  if (agentId) void loadPullRequest(agentId, true)
}
