import type { Target } from '../projects/agents'
import { findTerminal } from '../terminal/terminal'
import { readModelInfo } from '../providers/model-info'
import { providers } from '../providers/providers'

export type Message = {
  images?: string[]
  role: 'user' | 'assistant'
  text: string
  timestampMs: number | null
  durationMs?: number
  // Only the last visible message of a turn carries its status.
  turnStatus?: 'working' | 'completed' | 'interrupted' | 'failed'
}

export function listThreads({ cli, cwd }: Target) {
  return providers[cli].listThreads(cwd)
}

export async function readConversation(agent: Target) {
  const { cli, cwd } = agent
  const terminal = await findTerminal(agent)
  if (!terminal?.threadPrefix) return null
  const { threadPrefix } = terminal
  const active = terminal.status === 'working' || terminal.status === 'blocked'
  const [history, modelInfo] = await Promise.all([
    providers[cli].readHistory(threadPrefix, cwd, active),
    readModelInfo(cli, terminal.address),
  ])
  if (!history) return null
  const context = history.context ?? terminal.context
  if (modelInfo && history.modelId?.startsWith(modelInfo.id)) modelInfo.id = history.modelId
  return {
    messages: history.messages,
    ...(context ? { context } : {}),
    modelInfo,
    threadPrefix,
    working: terminal.status === 'working',
  }
}
