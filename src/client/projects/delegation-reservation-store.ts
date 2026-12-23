import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { delegationReservations, markReservationSending, sendError } from './history-store'
import { selectedAgentId } from './projects-store'

export const updatingReservation = signal(false)

async function updateReservation(
  request: (agentId: string) => Promise<{ json(): Promise<{ ok: true } | { error: string }> }>,
  failureMessage: string,
) {
  const agentId = selectedAgentId.peek()
  if (!agentId || updatingReservation.value) return false
  updatingReservation.value = true
  sendError.value = ''
  try {
    const data = await (await request(agentId)).json()
    if (selectedAgentId.peek() !== agentId) return false
    if (!('error' in data)) return true
    sendError.value = data.error
  } catch {
    if (selectedAgentId.peek() === agentId) sendError.value = failureMessage
  } finally {
    updatingReservation.value = false
  }
  return false
}

export async function cancelDelegationReservation(id: string) {
  const cancelled = await updateReservation(
    (agentId) => api.conversation['delegation-reservation'].$delete({ query: { agentId, id } }),
    '依頼の予約を取り消せませんでした。もう一度お試しください',
  )
  if (cancelled)
    delegationReservations.value = delegationReservations.value.filter((item) => item.id !== id)
}

export async function retryDelegationReservation(id: string) {
  const reservation = delegationReservations.peek().find((item) => item.id === id)
  if (!reservation?.retryable) return
  const accepted = await updateReservation(
    (agentId) => api.conversation['delegation-reservation'].retry.$post({ query: { agentId, id } }),
    '依頼を送り直せませんでした。もう一度お試しください',
  )
  if (accepted) markReservationSending(reservation)
}
