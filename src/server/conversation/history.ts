import type { Exchange } from '../../shared/messaging'
import type { Target } from '../projects/agents'
import type { LinkedFile } from './linked-files'
import { requireCli } from '../terminal/installation'
import { findTerminal, isRestarting } from '../terminal/terminal'
import { parseModelInfo, readModelSources } from '../providers/model-info'
import { providers } from '../providers/providers'

export type Message = {
  exchange?: Exchange
  images?: string[]
  inlineImages?: Record<string, string>
  files?: string[]
  references?: string[]
  links?: LinkedFile[]
  commits?: string[]
  role: 'exchange' | 'user' | 'assistant' | 'command' | 'notification' | 'compaction'
  text: string
  ranBy?: 'user' | 'agent'
  description?: string
  slashCommand?: boolean
  commandFailed?: boolean
  exitCode?: number
  taskStatus?: string
  output?: string
  outputUnrecorded?: boolean
  sentMidTurn?: boolean
  timestampMs: number | null
  durationMs?: number
  failureReason?: string
  turnEndStatus?: 'working' | 'completed' | 'interrupted' | 'failed'
}

export function listThreads({ cli, cwd }: Target) {
  return providers[cli].listThreads(cwd)
}

export async function readConversation(agent: Target) {
  if (isRestarting(agent.id)) return 'starting' as const
  const { cli, cwd } = agent
  const terminal = await findTerminal(agent)
  if (!terminal) {
    await requireCli(cli)
    return 'stopped' as const
  }
  if (!terminal.threadPrefix) return terminal.starting ? ('starting' as const) : null
  const { threadPrefix } = terminal
  const active = terminal.status === 'working' || terminal.status === 'blocked'
  const [history, sources] = await Promise.all([
    providers[cli].readHistory(threadPrefix, cwd, active, terminal.context),
    readModelSources(agent, terminal.address, threadPrefix),
  ])
  if (!history) return null
  const modelInfo = parseModelInfo(
    cli,
    sources.screen,
    terminal.selection ?? history.selection ?? sources.selection,
  )
  const { context } = history
  if (modelInfo && history.modelId?.startsWith(modelInfo.id)) modelInfo.id = history.modelId
  return {
    messages: history.messages,
    ...(history.sessionId ? { sessionId: history.sessionId } : {}),
    ...(context ? { context } : {}),
    ...(history.cacheExpiresAt ? { cacheExpiresAt: history.cacheExpiresAt } : {}),
    modelInfo,
    threadPrefix,
    ...(terminal.statusSinceMs ? { statusSinceMs: terminal.statusSinceMs } : {}),
    working: terminal.status === 'working',
    blocked: terminal.status === 'blocked',
  }
}
