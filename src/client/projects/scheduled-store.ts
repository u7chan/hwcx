import { computed, signal } from 'hono/jsx/signal'
import { api } from '../api'
import { now } from '../now-store'
import { usages } from '../usage/usage-store'
import { restoreDraft } from './drafts-store'
import { currentThread, scheduledMessage, sendError } from './history-store'
import { getSelectedAgent, selectedAgentId } from './projects-store'

const minuteMs = 60_000
const dayMs = 24 * 60 * minuteMs
const resetMarginMs = 5 * minuteMs

const schedulingAgentId = signal<string | null>(null)
export const schedulingOn = computed(
  () => !!schedulingAgentId.value && schedulingAgentId.value === selectedAgentId.value,
)
export const scheduleDueAtMs = signal(0)
export const cancellingSchedule = signal(false)

export const fiveHourResetAtMs = computed(() => {
  const provider = getSelectedAgent()?.provider
  const window = usages.value.find((usage) => usage.provider === provider)?.fiveHour
  if (!window || window === 'unlimited' || !window.resetsAt || window.resetsAt <= now.value)
    return null
  return window.resetsAt
})

function nextOccurrence(hours: number, minutes: number, nowMs = Date.now()) {
  const due = new Date(nowMs)
  due.setHours(hours, minutes, 0, 0)
  return due.getTime() <= nowMs ? due.getTime() + dayMs : due.getTime()
}

function defaultDueAtMs() {
  const reset = fiveHourResetAtMs.value
  if (reset) return reset + resetMarginMs
  const inAnHour = new Date(Date.now() + 60 * minuteMs)
  return nextOccurrence(inAnHour.getHours(), Math.ceil(inAnHour.getMinutes() / 5) * 5)
}

export function setSchedulingOn(on: boolean) {
  if (on) scheduleDueAtMs.value = defaultDueAtMs()
  schedulingAgentId.value = on ? (selectedAgentId.peek() ?? null) : null
}

export function setScheduleTime(time: string) {
  const [hours, minutes] = time.split(':').map(Number)
  if (Number.isInteger(hours) && Number.isInteger(minutes))
    scheduleDueAtMs.value = nextOccurrence(hours!, minutes!)
}

export function scheduleAfterReset() {
  const reset = fiveHourResetAtMs.value
  if (reset) scheduleDueAtMs.value = reset + resetMarginMs
}

export async function scheduleMessage(text: string) {
  const agentId = selectedAgentId.peek()
  const threadPrefix = currentThread.value
  if (!agentId || !threadPrefix) return false
  const dueAtMs = scheduleDueAtMs.value
  sendError.value = ''
  try {
    const response = await api.conversation.scheduled.$post({
      query: { agentId },
      json: { text, threadPrefix, dueAtMs },
    })
    const data = await response.json()
    if ('error' in data) {
      if (selectedAgentId.peek() === agentId) sendError.value = data.error
      return false
    }
    if (schedulingAgentId.peek() === agentId) schedulingAgentId.value = null
    if (selectedAgentId.peek() === agentId) scheduledMessage.value = { text, dueAtMs }
    return true
  } catch {
    if (selectedAgentId.peek() === agentId)
      sendError.value = '予約できませんでした。もう一度お試しください'
    return false
  }
}

export async function cancelScheduledMessage() {
  const agent = getSelectedAgent()
  if (!agent || cancellingSchedule.value) return
  cancellingSchedule.value = true
  sendError.value = ''
  try {
    const response = await api.conversation.scheduled.$delete({ query: { agentId: agent.id } })
    const data = await response.json()
    if ('error' in data) {
      if (selectedAgentId.peek() === agent.id) sendError.value = data.error
      return
    }
    if (selectedAgentId.peek() === agent.id) scheduledMessage.value = null
    await restoreDraft(agent.projectId, agent.id, { unsent: data.text })
  } catch {
    if (selectedAgentId.peek() === agent.id)
      sendError.value = '予約を取り消せませんでした。もう一度お試しください'
  } finally {
    cancellingSchedule.value = false
  }
}
