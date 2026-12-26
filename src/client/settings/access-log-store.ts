import { computed, signal } from 'hono/jsx/signal'
import type { AccessLog, AccessLogSummary } from '../../shared/access-log'
import { api } from '../api'
import { agentStatuses } from '../projects/agent-status-store'
import { getSelectedAgent } from '../projects/projects-store'
import { openSettingsPage } from './settings-page-store'

export const accessLogs = signal<AccessLogSummary[] | null>(null)
export const accessLogError = signal('')
export const openedLogId = signal<string | null>(null)
const fetchedLogs = signal<Record<string, AccessLog | null>>({})

export const openedLog = computed(() => fetchedLogs.value[openedLogId.value ?? ''])

export const conversationHostCount = computed(
  () => fetchedLogs.value[getSelectedAgent()?.id ?? '']?.hostCount ?? null,
)

export async function loadAccessLogs() {
  accessLogError.value = ''
  try {
    const response = await api.isolation.logs.$get()
    if (!response.ok) throw new Error('failed')
    accessLogs.value = await response.json()
  } catch {
    accessLogError.value = '記録を取得できませんでした'
  }
}

let latestRequest = 0
const answeredRequests = new Map<string, number>()

async function fetchLog(id: string) {
  const request = ++latestRequest
  const response = await api.isolation.logs[':id'].$get({ param: { id } })
  const data = await response.json()
  const missing = response.status === 404
  if ('error' in data && !missing) throw new Error(data.error)
  if (request < (answeredRequests.get(id) ?? 0)) return
  answeredRequests.set(id, request)
  fetchedLogs.value = { ...fetchedLogs.value, [id]: 'error' in data ? null : data }
}

export async function loadOpenedLog() {
  const id = openedLogId.value!
  accessLogError.value = ''
  try {
    await fetchLog(id)
  } catch {
    if (openedLogId.value === id) accessLogError.value = '記録を取得できませんでした'
  }
}

export function openAccessLog(id: string) {
  openedLogId.value = id
  openSettingsPage('isolation/log/detail')
}

const isolatedAgentTurn = computed(() => {
  const agent = getSelectedAgent()
  return agent?.isolation ? `${agent.id} ${agentStatuses.value[agent.id]?.state}` : ''
})

export function refreshConversationLog() {
  const [agentId] = isolatedAgentTurn.value.split(' ')
  if (!agentId) return
  void fetchLog(agentId).catch(() => {})
}
