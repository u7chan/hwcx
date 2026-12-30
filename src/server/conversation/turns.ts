import type { Message } from './history'

export function startsTurn({
  role,
  ranBy,
  sentMidTurn,
}: Pick<Message, 'role' | 'ranBy' | 'sentMidTurn'>) {
  if (sentMidTurn) return false
  return role === 'user' || role === 'notification' || (role === 'command' && ranBy === 'user')
}
