import type { DisplayedMessage } from './command-output'
import type { readConversation } from './history'
import type { ScheduledMessage } from '../../shared/scheduled'
import type { DelegationReservation } from '../../shared/delegation'

export type History = Omit<
  Exclude<
    Awaited<ReturnType<typeof readConversation>>,
    'stopped' | 'starting' | 'trust' | 'trustRepository' | null
  >,
  'messages'
> & {
  messages: DisplayedMessage[]
  before: string | null
  olderVersion: string
  queued?: DisplayedMessage[]
  compactingSinceMs?: number
  scheduled?: ScheduledMessage
  delegationReservations?: DelegationReservation[]
}

export function historyDelta(previous: History | undefined, next: History) {
  const { messages, ...state } = next
  const before = previous?.threadPrefix === next.threadPrefix ? previous.messages : []
  let keep = 0
  while (
    keep < before.length &&
    keep < messages.length &&
    Bun.deepEquals(before[keep], messages[keep])
  )
    keep++
  const old = before[keep]
  const current = messages[keep]
  let append = ''
  if (
    old?.role === 'assistant' &&
    current?.role === 'assistant' &&
    current.text.startsWith(old.text) &&
    Bun.deepEquals({ ...old, text: current.text }, current)
  ) {
    append = current.text.slice(old.text.length)
    keep++
  }
  return { ...state, keep, append, messages: messages.slice(keep) }
}

export type HistoryUpdate =
  | ReturnType<typeof historyDelta>
  | { starting: true }
  | {
      tuiNotice: string
      stopped: boolean
      switchable: boolean
      notInstalled?: boolean
      trustFolder?: string
    }
  | { error: string }
