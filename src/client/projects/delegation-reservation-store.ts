import { signal } from 'hono/jsx/signal'
import type { DelegationReservation } from '../../shared/delegation'
import { api } from '../api'
import { delegationReservations, markReservationSending, sendError } from './history-store'
import { selectedAgentId } from './projects-store'

type DelegationRequest = { text: string; message: string; sourceInstruction: string }

export const updatingReservation = signal(false)
export const openedDelegationRequest = signal<(DelegationReservation & DelegationRequest) | null>(
  null,
)
type RequestSide = 'source' | 'recipient'
export const openedRequestSide = signal<RequestSide>('recipient')

export function selectRequestSide(side: RequestSide) {
  openedRequestSide.value = side
}

async function requestReservation<Result extends object>(
  request: (agentId: string) => Promise<{ json(): Promise<Result | { error: string }> }>,
  failureMessage: string,
) {
  const agentId = selectedAgentId.peek()
  if (!agentId || updatingReservation.value) return
  updatingReservation.value = true
  sendError.value = ''
  try {
    const data = await (await request(agentId)).json()
    if (selectedAgentId.peek() !== agentId) return
    if (!('error' in data)) return data
    sendError.value = data.error
  } catch {
    if (selectedAgentId.peek() === agentId) sendError.value = failureMessage
  } finally {
    updatingReservation.value = false
  }
}

export async function loadDelegationRequest(reservation: DelegationReservation) {
  const request = await requestReservation<DelegationRequest>(
    (agentId) =>
      api.conversation['delegation-reservation'].$get({ query: { agentId, id: reservation.id } }),
    '依頼の内容を取得できませんでした。もう一度お試しください',
  )
  if (!request) return false
  openedRequestSide.value = 'recipient'
  openedDelegationRequest.value = { ...reservation, ...request }
  return true
}

export async function cancelDelegationReservation(id: string) {
  const cancelled = await requestReservation(
    (agentId) => api.conversation['delegation-reservation'].$delete({ query: { agentId, id } }),
    '依頼の予約を取り消せませんでした。もう一度お試しください',
  )
  if (cancelled)
    delegationReservations.value = delegationReservations.value.filter((item) => item.id !== id)
}

export async function retryDelegationReservation(id: string) {
  const reservation = delegationReservations.peek().find((item) => item.id === id)
  if (!reservation?.retryable) return
  const accepted = await requestReservation(
    (agentId) => api.conversation['delegation-reservation'].retry.$post({ query: { agentId, id } }),
    '依頼を送り直せませんでした。もう一度お試しください',
  )
  if (accepted) markReservationSending(reservation)
}
