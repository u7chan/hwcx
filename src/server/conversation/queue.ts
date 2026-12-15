import type { Message } from './history'

type QueuedMessage = Message & { timestampMs: number }

const comparedLength = 200

function arrived({ text, timestampMs }: QueuedMessage, messages: Message[]) {
  const sentSecondMs = Math.floor(timestampMs / 1000) * 1000
  const opening = text.trim().slice(0, comparedLength)
  return messages.some(
    (message) =>
      message.role === 'user' &&
      (message.timestampMs ?? 0) >= sentSecondMs &&
      message.text.includes(opening),
  )
}

export class MessageQueues {
  private queues = new Map<string, QueuedMessage[]>()

  add(agentId: string, text: string, timestampMs: number) {
    this.queues.set(agentId, [...this.get(agentId), { role: 'user', text, timestampMs }])
  }

  waiting(agentId: string, history: { messages: Message[]; working: boolean; blocked: boolean }) {
    const active = history.working || history.blocked
    const queue = this.get(agentId).filter((item) => active && !arrived(item, history.messages))
    this.queues.set(agentId, queue)
    return queue
  }

  joinedText(agentId: string) {
    return this.get(agentId)
      .map(({ text }) => text)
      .join('\n')
  }

  clear(agentId: string) {
    this.queues.delete(agentId)
  }

  private get(agentId: string) {
    return this.queues.get(agentId) ?? []
  }
}
