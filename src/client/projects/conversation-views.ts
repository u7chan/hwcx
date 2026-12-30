export type VisibleItem = { id: string; offset: number }
type ConversationView = { oldestId: string; atBottom: boolean; topItem?: VisibleItem }

const views = new Map<string, ConversationView>()
const lastConversationIds = new Map<string, string>()

function viewKey(agentId: string, conversationId: string) {
  return `${agentId}:${conversationId}`
}

export function conversationView(agentId: string, conversationId: string) {
  return views.get(viewKey(agentId, conversationId))
}

export function lastConversationRange(agentId: string) {
  const conversation = lastConversationIds.get(agentId)
  const view = conversation && conversationView(agentId, conversation)
  return view ? { conversation, from: view.oldestId } : undefined
}

export function rememberLastConversation(agentId: string, conversationId: string) {
  lastConversationIds.set(agentId, conversationId)
}

export function rememberOldestItem(agentId: string, conversationId: string, oldestId: string) {
  const known = conversationView(agentId, conversationId) ?? { atBottom: true }
  views.set(viewKey(agentId, conversationId), { ...known, oldestId })
}

export function rememberScrollPosition(
  agentId: string,
  conversationId: string,
  position: Pick<ConversationView, 'atBottom' | 'topItem'>,
) {
  const known = conversationView(agentId, conversationId)
  if (known) views.set(viewKey(agentId, conversationId), { ...known, ...position })
}

export function forgetConversationView(agentId: string, conversationId: string) {
  views.delete(viewKey(agentId, conversationId))
}
