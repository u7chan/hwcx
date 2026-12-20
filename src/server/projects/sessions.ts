import type { Provider } from '../../shared/project'
import { providers } from '../providers/providers'
import { readSettings, writeSettings } from '../settings'
import { uuidPattern } from '../uuid'
import type { Target } from './agents'

const sessionsFile = (dir: string) => dir + '/agent-sessions.json'

export function readAgentSessions(dir: string): Record<string, string> {
  return readSettings(sessionsFile(dir), {})
}

export function readAgentSession(dir: string, id: string) {
  const sessionId = readAgentSessions(dir)[id]
  return typeof sessionId === 'string' && uuidPattern.test(sessionId) ? sessionId : undefined
}

export function saveAgentSession(dir: string, id: string, sessionId: string | undefined) {
  const sessions = readAgentSessions(dir)
  const valid = sessionId && uuidPattern.test(sessionId) ? sessionId : undefined
  if (valid) {
    if (sessions[id] === valid) return
    sessions[id] = valid
  } else {
    if (!(id in sessions)) return
    delete sessions[id]
  }
  writeSettings(sessionsFile(dir), sessions)
}

export function removeAgentSession(dir: string, id: string) {
  saveAgentSession(dir, id, undefined)
}

export async function syncAgentSession(
  dir: string,
  id: string,
  provider: Provider,
  cwd: string,
  threadPrefix: string,
  resolve = providers[provider].resumableThread,
) {
  const saved = readAgentSession(dir, id)
  if (saved?.startsWith(threadPrefix)) return
  try {
    saveAgentSession(dir, id, await resolve(threadPrefix, cwd))
  } catch {}
}

export async function resumableSavedSession(
  dir: string,
  agent: Target,
  resolve = providers[agent.cli].resumableThread,
) {
  const saved = readAgentSession(dir, agent.id)
  if (!saved) return
  try {
    return await resolve(saved, agent.cwd)
  } catch {
    return
  }
}
