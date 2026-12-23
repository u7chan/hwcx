import type { Agent } from '../../shared/project'
import { runInBackground } from '../background'
import type { DelegationPrompt, DelegationResult } from '../../shared/delegation'
import type { HistoryEvents } from '../conversation/events'
import type { AgentMessages } from '../messaging/messages'
import { writeSettings } from '../settings'
import { startAgyConversation } from '../terminal/messages'
import type { openTerminal } from '../terminal/terminal'
import { findTarget, newAgentId, savedAgents, type Target } from './agents'
import { readAgentSession } from './sessions'

export type NewAgentSettings = Omit<Agent, 'id'>

export type LaunchDelegation = {
  sourceAgentId: string
  sourceSession?: string
  prompt: DelegationPrompt
  message: string
}

export function startFirstAgyConversation(
  dir: string,
  events: HistoryEvents,
  agent: Target,
  address: string,
  start = startAgyConversation,
) {
  if (agent.cli !== 'agy' || readAgentSession(dir, agent.id)) return
  runInBackground(
    'startAgyConversation ' + agent.id,
    start(agent, address, events).finally(() => events.changed()),
  )
}

export function createLauncher(
  dir: string,
  {
    open,
    events,
    messages,
  }: {
    open: typeof openTerminal
    events: HistoryEvents
    messages: Pick<AgentMessages, 'delegate'>
  },
) {
  return async function launch(
    projectId: string,
    settings: NewAgentSettings,
    {
      newWorktree = false,
      delegation,
      onConfirming,
    }: { newWorktree?: boolean; delegation?: LaunchDelegation; onConfirming?: () => void },
  ) {
    const agent = { ...settings, id: newAgentId(dir) }
    writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...agent, projectId }])
    let delegated: DelegationResult | undefined = delegation && 'failed'
    try {
      const target = findTarget(dir, agent.id)!
      const address = await open({ ...target, newWorktree })
      startFirstAgyConversation(dir, events, target, address)
      if (delegation)
        delegated = await messages.delegate(
          delegation.sourceAgentId,
          agent.id,
          delegation.prompt,
          delegation.message,
          { sourceSession: delegation.sourceSession, onConfirming },
        )
    } catch (error) {
      console.error('launch', agent.id, error)
    }
    return { agent, delegated }
  }
}

export type Launch = ReturnType<typeof createLauncher>
