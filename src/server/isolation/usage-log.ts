import type { AccessLog, AccessLogSummary, ToolCall } from '../../shared/access-log'
import type { Agent } from '../../shared/project'
import { keepNameInLog, listAccessLogs, readAccessLog, removeExpiredLogs } from './access-log'
import { keepNameInToolLog, loggedToolUsers, readToolLog, removeExpiredCalls } from './tool-log'

const sweepIntervalMs = 3_600_000

function currentNames(agents: Agent[]) {
  return new Map(agents.map(({ id, name }) => [id, name]))
}

function withoutInput({ id, server, tool, state, startedAt }: ToolCall) {
  return { id, server, tool, state, startedAt }
}

function addToolLog(
  dir: string,
  agents: Agent[],
  id: string,
  accessLog: AccessLog | undefined,
): AccessLog | undefined {
  const toolLog = readToolLog(dir, id)
  const agent = agents.find((item) => item.id === id)
  if (!toolLog)
    return accessLog && agent?.isolation?.tools
      ? { ...accessLog, callCount: 0, calls: [] }
      : accessLog
  const { calls, ...info } = toolLog
  const firstCallAt = calls.at(-1)!.startedAt
  const log = accessLog ?? {
    ...info,
    agentId: id,
    name: agent?.name ?? info.name,
    startedAt: firstCallAt,
    ended: !agent,
    hostCount: 0,
    hosts: [],
  }
  return {
    ...log,
    startedAt: Math.min(log.startedAt, firstCallAt),
    callCount: calls.length,
    calls: calls.map(withoutInput),
  }
}

export function readUsageLog(dir: string, agents: Agent[], id: string) {
  return addToolLog(dir, agents, id, readAccessLog(dir, id, currentNames(agents)))
}

export function readToolCall(dir: string, id: string, callId: string) {
  return readToolLog(dir, id)?.calls.find((call) => call.id === callId)
}

export function listUsageLogs(dir: string, agents: Agent[]): AccessLogSummary[] {
  const accessLogs = new Map(
    listAccessLogs(dir, currentNames(agents)).map((log) => [log.agentId, log]),
  )
  return [...new Set([...accessLogs.keys(), ...loggedToolUsers(dir)])]
    .flatMap((id) => {
      try {
        const accessLog = accessLogs.get(id)
        const log = addToolLog(dir, agents, id, accessLog && { ...accessLog, hosts: [] })
        if (!log) return []
        const { hosts: _hosts, calls: _calls, ...summary } = log
        return summary
      } catch (error) {
        console.error('tool log', id, error)
        return accessLogs.get(id) ?? []
      }
    })
    .sort((a, b) => b.startedAt - a.startedAt)
}

export function keepNameInUsageLog(dir: string, id: string, name: string, folder?: string) {
  keepNameInLog(dir, id, name, folder)
  keepNameInToolLog(dir, id, name, folder)
}

function removeExpiredUsage(dir: string) {
  removeExpiredLogs(dir)
  removeExpiredCalls(dir)
}

export function expireUsageLogs(dir: string) {
  removeExpiredUsage(dir)
  setInterval(() => removeExpiredUsage(dir), sweepIntervalMs).unref()
}
