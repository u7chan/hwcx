import { signal } from 'hono/jsx/signal'
import { api } from '../api'
import { delegationReservations, sendError } from './history-store'
import { selectedAgentId } from './projects-store'

export const cancellingReservation = signal(false)

export async function cancelDelegationReservation(id: string) {
  const agentId = selectedAgentId.peek()
  if (!agentId || cancellingReservation.value) return
  cancellingReservation.value = true
  sendError.value = ''
  try {
    const response = await api.conversation['delegation-reservation'].$delete({
      query: { agentId, id },
    })
    const data = await response.json()
    if ('error' in data) sendError.value = data.error
    else if (selectedAgentId.peek() === agentId)
      delegationReservations.value = delegationReservations.value.filter((item) => item.id !== id)
  } catch {
    sendError.value = '依頼の予約を取り消せませんでした。もう一度お試しください'
  } finally {
    cancellingReservation.value = false
  }
}
