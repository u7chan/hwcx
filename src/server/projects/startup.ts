import { readAppSettings } from '../app-settings/app-settings'
import { isHcInstalled } from '../terminal/installation'
import { startAgyConversation } from '../terminal/messages'
import { agentStatuses, listTerminals, openTerminal } from '../terminal/terminal'
import type { HistoryEvents } from '../conversation/events'
import { findTarget, savedAgents } from './agents'
import { readAgentSession } from './sessions'

const maxListAttempts = 5
const retryDelayMs = 2000

type StartupDeps = {
  hasHc: typeof isHcInstalled
  list: typeof listTerminals
  syncStatuses: typeof agentStatuses
  open: typeof openTerminal
  startAgy: typeof startAgyConversation
  sleep: (ms: number) => Promise<unknown>
}

const defaultDeps: StartupDeps = {
  hasHc: isHcInstalled,
  list: listTerminals,
  syncStatuses: agentStatuses,
  open: openTerminal,
  startAgy: startAgyConversation,
  sleep: Bun.sleep,
}

async function listTerminalsWithRetry(deps: StartupDeps) {
  for (let attempt = 1; attempt <= maxListAttempts; attempt++) {
    try {
      return await deps.list()
    } catch (error) {
      if (attempt === maxListAttempts) {
        console.error('startup listTerminals', error)
        return
      }
      await deps.sleep(retryDelayMs)
    }
  }
}

export async function restoreAgentsOnStartup(
  dir: string,
  events: Pick<HistoryEvents, 'changed'>,
  overrides: Partial<StartupDeps> = {},
) {
  const deps = { ...defaultDeps, ...overrides }
  if (!deps.hasHc()) return
  const terminals = await listTerminalsWithRetry(deps)
  if (!terminals) return
  const agents = savedAgents(dir)
  if (terminals.length && agents.length) {
    try {
      await deps.syncStatuses(agents, dir)
    } catch (error) {
      console.error('startup syncStatuses', error)
    }
  }
  if (!readAppSettings(dir).autoStartAgents) return
  const running = new Set(terminals.map((terminal) => terminal.name))
  for (const agent of agents) {
    if (!readAppSettings(dir).autoStartAgents) break
    if (running.has('hwcx-' + agent.id)) continue
    const target = findTarget(dir, agent.id)
    if (!target) continue
    try {
      const address = await deps.open(target, undefined, dir)
      events.changed()
      if (target.cli === 'agy' && !readAgentSession(dir, target.id))
        void deps.startAgy(target, address, events as HistoryEvents).then(() => events.changed())
    } catch (error) {
      console.error('auto-start', target.id, error)
    }
  }
  events.changed()
}
