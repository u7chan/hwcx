import type { Exchange } from '../../shared/messaging'
import type { PermissionRequest } from '../../shared/permission-request'
import { readPermissionRequest } from './permission-request'
import type { Target } from '../projects/agents'
import { readAgentSession, saveAgentSession } from '../projects/sessions'
import type { LinkedFile } from './linked-files'
import { requireCli } from '../terminal/installation'
import { findTerminal, isStartingTerminal } from '../terminal/terminal'
import {
  parseModelInfo,
  parseScreenSettings,
  readModelSources,
  type ScreenSettings,
} from '../providers/model-info'
import { asksRepositoryTrust, showsTrustPrompt } from '../terminal/trust'
import { claudeHomeOf } from '../providers/claude'
import { providerOf } from '../providers/providers'
import { uuidPattern } from '../uuid'

export type Message = {
  id?: string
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
  mcpTool?: { server: string; name: string }
  slashCommand?: boolean
  commandFailed?: boolean
  exitCode?: number
  taskStatus?: string
  output?: string
  outputUnrecorded?: boolean
  sentMidTurn?: boolean
  continuesMessage?: true
  timestampMs: number | null
  durationMs?: number
  failureReason?: string
  turnEndStatus?: 'working' | 'completed' | 'interrupted' | 'failed'
}

export function messagesIn(history: Awaited<ReturnType<typeof readConversation>>): Message[] {
  return history && typeof history === 'object' ? history.messages : []
}

export function conversationId({
  sessionId,
  threadPrefix,
}: {
  sessionId?: string
  threadPrefix: string
}) {
  return sessionId ?? threadPrefix
}

export function listThreads(agent: Target) {
  return providerOf(agent).listThreads(agent.cwd)
}

function formatConversation(
  history: NonNullable<Awaited<ReturnType<ReturnType<typeof providerOf>['readHistory']>>>,
  modelInfo: ReturnType<typeof parseModelInfo>,
  threadPrefix: string,
  state: {
    screenSettings?: ScreenSettings
    statusSinceMs?: number
    working: boolean
    blocked: boolean
    stopped?: true
    permissionRequest?: PermissionRequest
  },
) {
  const { context } = history
  if (modelInfo && history.modelId?.startsWith(modelInfo.id)) modelInfo.id = history.modelId
  return {
    messages: history.messages,
    ...(history.sessionId ? { sessionId: history.sessionId } : {}),
    ...(context ? { context } : {}),
    ...(history.cacheExpiresAt ? { cacheExpiresAt: history.cacheExpiresAt } : {}),
    modelInfo,
    ...(state.screenSettings ? { screenSettings: state.screenSettings } : {}),
    threadPrefix,
    ...(state.statusSinceMs ? { statusSinceMs: state.statusSinceMs } : {}),
    working: state.working,
    blocked: state.blocked,
    ...(state.stopped ? { stopped: true as const } : {}),
    ...(state.permissionRequest ? { permissionRequest: state.permissionRequest } : {}),
  }
}

export async function readConversation(agent: Target, dir?: string) {
  if (isStartingTerminal(agent.id)) return 'starting' as const
  const { cli } = agent
  const terminal = agent.paused ? undefined : await findTerminal(agent)
  if (!terminal) {
    if (!agent.paused) await requireCli(cli)
    const saved = dir ? readAgentSession(dir, agent.id) : undefined
    if (!saved) return 'stopped' as const
    const [history, sources] = await Promise.all([
      providerOf(agent).readHistory(saved, agent, false, null),
      readModelSources(agent, undefined, saved),
    ])
    if (!history?.messages.length) return 'stopped' as const
    const modelInfo = parseModelInfo(cli, '', history.selection ?? sources.selection)
    return formatConversation(history, modelInfo, saved, {
      working: false,
      blocked: false,
      stopped: true,
    })
  }
  if (!terminal.threadPrefix) {
    if (terminal.starting) return 'starting' as const
    const screen = await Bun.$`hc read ${terminal.address}`.quiet().nothrow()
    if (screen.exitCode !== 0 || !showsTrustPrompt(cli, screen.text())) return null
    return asksRepositoryTrust(cli, screen.text())
      ? ('trustRepository' as const)
      : ('trust' as const)
  }
  const { threadPrefix } = terminal
  const active = terminal.status === 'working' || terminal.status === 'blocked'
  const [history, sources] = await Promise.all([
    providerOf(agent).readHistory(threadPrefix, agent, active, terminal.context),
    readModelSources(agent, terminal.address, threadPrefix),
  ])
  if (!history) return null
  if (dir) {
    const sessionId =
      history.sessionId ?? (uuidPattern.test(threadPrefix) ? threadPrefix : undefined)
    saveAgentSession(dir, agent.id, history.messages.length ? sessionId : undefined)
  }
  const modelInfo = parseModelInfo(
    cli,
    sources.screen,
    terminal.selection ?? history.selection ?? sources.selection,
  )
  const blocked = terminal.status === 'blocked'
  const permissionRequest =
    cli === 'claude' && blocked && terminal.statusSinceMs
      ? await readPermissionRequest(
          claudeHomeOf(agent).contextDir,
          history.sessionId ?? threadPrefix,
          terminal.statusSinceMs,
        )
      : undefined
  return formatConversation(history, modelInfo, threadPrefix, {
    screenSettings: parseScreenSettings(cli, sources.screen),
    statusSinceMs: terminal.statusSinceMs,
    working: terminal.status === 'working',
    blocked,
    permissionRequest,
  })
}
