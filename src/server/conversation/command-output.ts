import type { Message } from './history'
import { startsTurn } from './turns'

type Activity = { working: boolean; blocked: boolean; stopped?: boolean }

export type DisplayedMessage = Omit<Message, 'id' | 'output' | 'outputUnrecorded'> & {
  id: string
  outputStatus?: 'running' | 'empty' | 'available' | 'unrecorded'
  outputVersion?: string
}

export function outputVersion(output: string) {
  return Bun.hash(output).toString(36)
}

export function withoutOutputs(messages: Message[], activity: Activity): DisplayedMessage[] {
  const active = activity.working || activity.blocked
  const currentTurnStart = messages.findLastIndex(startsTurn)

  function awaitsOutput({ ranBy, slashCommand, turnEndStatus }: Message, index: number) {
    if (turnEndStatus && turnEndStatus !== 'working') return false
    if (ranBy === 'agent') return active && index > currentTurnStart
    const isLast = index === messages.length - 1
    return isLast && !activity.stopped && (active || !slashCommand)
  }

  function outputState(message: Message, index: number) {
    const { role, output, outputUnrecorded } = message
    if (role !== 'command' && role !== 'notification') return {}
    if (outputUnrecorded) return { outputStatus: 'unrecorded' as const }
    if (output) return { outputStatus: 'available' as const, outputVersion: outputVersion(output) }
    if (output === undefined && awaitsOutput(message, index))
      return { outputStatus: 'running' as const }
    return { outputStatus: 'empty' as const }
  }

  return messages.map((message, index) => {
    const { output, outputUnrecorded, ...displayed } = message
    return {
      ...displayed,
      id: message.id ?? `${message.role}-${index}`,
      ...outputState(message, index),
    }
  })
}
