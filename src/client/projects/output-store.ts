import { signal } from 'hono/jsx/signal'
import type { DisplayedMessage } from '../../server/conversation/command-output'
import { api } from '../api'

type Conversation = { agentId: string; id: string; resync: () => void }
type OutputMessage = Pick<DisplayedMessage, 'id' | 'outputStatus' | 'outputVersion'>
export type LoadState =
  { status: 'idle' | 'loading' | 'failed' } | { status: 'loaded'; text: string }

let conversation: Conversation | undefined
let requests = new AbortController()
const outputs = new Map<string, ReturnType<typeof createOutput>>()
const openCommandIds = new Set<string>()

function createOutput(version: string | undefined) {
  return { version, state: signal<LoadState>({ status: 'idle' }) }
}

function outputOf({ id, outputVersion }: OutputMessage) {
  const known = outputs.get(id)
  if (known && known.version === outputVersion) return known
  const output = createOutput(outputVersion)
  outputs.set(id, output)
  return output
}

export function outputStateOf(message: OutputMessage) {
  return message.outputStatus === 'available' ? outputOf(message).state : undefined
}

export function resetOutputs(next?: Conversation) {
  requests.abort()
  requests = new AbortController()
  outputs.clear()
  openCommandIds.clear()
  conversation = next
}

export function showOutputsOf(next: Conversation) {
  if (conversation?.agentId !== next.agentId || conversation.id !== next.id) resetOutputs(next)
}

export function setCommandOpen(message: OutputMessage, open: boolean) {
  if (!open) {
    openCommandIds.delete(message.id)
    return
  }
  openCommandIds.add(message.id)
  if (message.outputStatus === 'available') void loadOutput(message)
}

export function loadOutputsOfOpenCommands(messages: OutputMessage[]) {
  for (const message of messages)
    if (openCommandIds.has(message.id) && outputStateOf(message)?.value.status === 'idle')
      void loadOutput(message)
}

export async function loadOutput(message: OutputMessage) {
  const { state, version } = outputOf(message)
  const current = conversation
  const { signal } = requests
  if (!current || !version || ['loading', 'loaded'].includes(state.value.status)) return
  state.value = { status: 'loading' }
  try {
    const response = await api.conversation.output.$get(
      { query: { agentId: current.agentId, conversation: current.id, id: message.id, version } },
      { init: { signal } },
    )
    const data = await response.json()
    if (signal.aborted) return
    state.value = 'output' in data ? { status: 'loaded', text: data.output } : { status: 'failed' }
    if (Number(response.status) === 409) current.resync()
  } catch {
    if (!signal.aborted) state.value = { status: 'failed' }
  }
}
