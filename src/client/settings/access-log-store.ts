import { computed, signal } from 'hono/jsx/signal'
import type { AccessLog, AccessLogSummary, ToolCall } from '../../shared/access-log'
import { api } from '../api'
import { agentStatuses } from '../projects/agent-status-store'
import { getSelectedAgent } from '../projects/projects-store'
import { openSettingsPage } from './settings-page-store'

export const accessLogs = signal<AccessLogSummary[] | null>(null)
export const accessLogError = signal('')
export const openedLogId = signal<string | null>(null)
const fetchedLogs = signal<Record<string, AccessLog | null>>({})

export const openedLog = computed(() => fetchedLogs.value[openedLogId.value ?? ''])

export const conversationLog = computed(() => fetchedLogs.value[getSelectedAgent()?.id ?? ''])

export const openedCallId = signal<string | null>(null)
const fetchedCall = signal<ToolCall | null>(null)
export const openedCall = computed(() =>
  fetchedCall.value?.id === openedCallId.value ? fetchedCall.value : null,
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

export function openToolCall(id: string) {
  openedCallId.value = id
  openSettingsPage('isolation/log/detail/call')
}

let latestCallRequest = 0

export async function loadOpenedCall() {
  const request = ++latestCallRequest
  const id = openedLogId.value!
  const callId = openedCallId.value!
  accessLogError.value = ''
  try {
    const response = await api.isolation.logs[':id'].calls[':callId'].$get({
      param: { id, callId },
    })
    const data = await response.json()
    if (request !== latestCallRequest) return
    if (response.status === 404) fetchedCall.value = null
    if ('error' in data) accessLogError.value = data.error
    else fetchedCall.value = data
  } catch {
    if (request === latestCallRequest) accessLogError.value = '記録を取得できませんでした'
  }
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
