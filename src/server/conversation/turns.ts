import type { Message } from './history'

export function startsTurn({
  role,
  ranBy,
  sentMidTurn,
  continuesMessage,
}: Pick<Message, 'role' | 'ranBy' | 'sentMidTurn' | 'continuesMessage'>) {
  if (sentMidTurn || continuesMessage) return false
  return role === 'user' || role === 'notification' || (role === 'command' && ranBy === 'user')
}
