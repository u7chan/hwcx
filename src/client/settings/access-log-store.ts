import { computed, signal } from 'hono/jsx/signal'
import type { AccessLog, AccessLogSummary } from '../../shared/access-log'
import { api } from '../api'
import { agentStatuses } from '../projects/agent-status-store'
import { getSelectedAgent } from '../projects/projects-store'
import { openSettingsPage } from './settings-page-store'

export const accessLogs = signal<AccessLogSummary[] | null>(null)
export const accessLogError = signal('')
export const openedLogId = signal<string | null>(null)
const openedLogDetail = signal<AccessLog | null>(null)
const conversationLog = signal<Pick<AccessLog, 'agentId' | 'hostCount'> | null>(null)

export const openedLog = computed(() =>
  openedLogDetail.value?.agentId === openedLogId.value ? openedLogDetail.value : null,
)

export const conversationHostCount = computed(() =>
  conversationLog.value?.agentId === getSelectedAgent()?.id
    ? conversationLog.value!.hostCount
    : null,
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

async function fetchLog(id: string) {
  const data = await (await api.isolation.logs[':id'].$get({ param: { id } })).json()
  if ('error' in data) throw new Error(data.error)
  return data
}

export async function loadOpenedLog() {
  const id = openedLogId.value!
  accessLogError.value = ''
  try {
    const log = await fetchLog(id)
    if (openedLogId.value === id) openedLogDetail.value = log
  } catch {
    if (openedLogId.value === id) accessLogError.value = '記録を取得できませんでした'
  }
}

export function openAccessLog(id: string) {
  openedLogId.value = id
  openSettingsPage('isolation/log/detail')
}

let latestConversationRequest = 0

const isolatedAgentTurn = computed(() => {
  const agent = getSelectedAgent()
  return agent?.isolation ? `${agent.id} ${agentStatuses.value[agent.id]?.state}` : ''
})

export function refreshConversationLog() {
  const [agentId] = isolatedAgentTurn.value.split(' ')
  if (!agentId) return
  const request = ++latestConversationRequest
  void fetchLog(agentId).then(
    (log) => {
      if (request === latestConversationRequest) conversationLog.value = log
    },
    () => {},
  )
}
