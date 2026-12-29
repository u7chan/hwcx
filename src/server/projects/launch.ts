import type { Agent } from '../../shared/project'
import { runInBackground } from '../background'
import type { DelegationPrompt } from '../../shared/delegation'
import type { HistoryEvents } from '../conversation/events'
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
  sourceMessage?: string
}

export function startFirstAgyConversation(
  dir: string,
  events: HistoryEvents,
  agent: Target,
  address: string,
  start = startAgyConversation,
) {
  const startsItself = !!agent.isolation?.unsentTask || !!readAgentSession(dir, agent.id)
  if (agent.cli !== 'agy' || startsItself) return
  runInBackground(
    'startAgyConversation ' + agent.id,
    start(agent, address, events).finally(() => events.changed()),
  )
}

export function createLauncher(dir: string, open: typeof openTerminal, events: HistoryEvents) {
  return async function launch(
    projectId: string,
    settings: NewAgentSettings,
    id = newAgentId(dir),
  ) {
    const agent = { ...settings, id }
    writeSettings(dir + '/agents.json', [...savedAgents(dir), { ...agent, projectId }])
    try {
      const target = findTarget(dir, id)!
      const address = await open(target, null, dir)
      startFirstAgyConversation(dir, events, target, address)
      return { agent, started: true }
    } catch (error) {
      console.error('launch', id, error)
      return { agent, started: false }
    }
  }
}

export type Launch = ReturnType<typeof createLauncher>
