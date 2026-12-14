import type { Target } from '../projects/agents'
import { findTerminal } from '../terminal/terminal'
import { readModelInfo } from '../providers/model-info'
import { listAgyThreads, readAgyHistory } from '../providers/agy'
import { listClaudeThreads, readClaudeHistory } from '../providers/claude'
import { listCodexThreads, readCodexHistory } from '../providers/codex'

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
  return cli === 'agy'
    ? listAgyThreads(cwd)
    : cli === 'claude'
      ? listClaudeThreads(cwd)
      : listCodexThreads(cwd)
}

export async function readConversation(agent: Target) {
  const { cli, cwd } = agent
  const terminal = await findTerminal(agent)
  if (!terminal?.threadPrefix) return null
  const { threadPrefix } = terminal
  const [history, modelInfo] = await Promise.all([
    cli === 'agy'
      ? readAgyHistory(threadPrefix)
      : cli === 'claude'
        ? readClaudeHistory(threadPrefix, cwd)
        : readCodexHistory(
            threadPrefix,
            cwd,
            terminal.status === 'working' || terminal.status === 'blocked',
          ),
    readModelInfo(cli, terminal.address),
  ])
  if (!history) return null
  const context = Array.isArray(history) ? terminal.context : history.context
  if (!Array.isArray(history) && modelInfo && history.modelId?.startsWith(modelInfo.id)) {
    modelInfo.id = history.modelId
  }
  return {
    messages: Array.isArray(history) ? history : history.messages,
    ...(context ? { context } : {}),
    modelInfo,
    threadPrefix,
    working: terminal.status === 'working',
  }
}
