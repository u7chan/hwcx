import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  accessLogDays,
  otherHosts,
  type AccessLog,
  type AccessLogSummary,
  type HostAccess,
} from '../../shared/access-log'
import type { Agent } from '../../shared/project'
import { isGeneratedAgentId } from '../projects/agent-id'
import { readSettings, writeSettings } from '../settings'

type StoredLog = Omit<AccessLog, 'agentId' | 'ended' | 'hostCount'>
type LoggedAgent = Pick<Agent, 'id' | 'name' | 'provider' | 'model' | 'isolation'>

const maxHosts = 200
const saveIntervalMs = 1000
const keptMs = accessLogDays * 86_400_000
const openLogs = new Map<string, AccessRecorder>()

const logsDir = (dir: string) => dir + '/isolation-log'
const logPath = (dir: string, id: string) => `${logsDir(dir)}/${id}.json`

class AccessRecorder {
  private readonly hosts: Map<string, HostAccess>
  private pendingSave?: Timer

  constructor(
    private readonly path: string,
    private readonly log: StoredLog,
  ) {
    this.hosts = new Map(log.hosts.map((access) => [this.keyOf(access), access]))
    this.save()
  }

  private keyOf({ host, allowed }: Pick<HostAccess, 'host' | 'allowed'>) {
    return allowed + ' ' + host
  }

  record(host: string, allowed: boolean) {
    const known = this.hosts.get(this.keyOf({ host, allowed }))
    const listed = known || this.hosts.size < maxHosts ? host : otherHosts
    const key = this.keyOf({ host: listed, allowed })
    const access = this.hosts.get(key) ?? { host: listed, allowed, count: 0, lastAt: 0 }
    this.hosts.set(key, { ...access, count: access.count + 1, lastAt: Date.now() })
    this.pendingSave ??= setTimeout(() => this.save(), saveIntervalMs)
  }

  save() {
    clearTimeout(this.pendingSave)
    this.pendingSave = undefined
    try {
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 })
      writeSettings(this.path, { ...this.log, hosts: [...this.hosts.values()] })
    } catch (error) {
      console.error('isolation log', this.path, error)
    }
  }
}

function readStoredLog(path: string): Partial<StoredLog> {
  try {
    return readSettings(path, {})
  } catch (error) {
    console.error('isolation log', path, error)
    return {}
  }
}

export function openAccessLog(dir: string, { id, name, provider, model, isolation }: LoggedAgent) {
  removeExpiredLogs(dir)
  const path = logPath(dir, id)
  const { startedAt = Date.now(), hosts = [] } = readStoredLog(path)
  const log = { name, provider, model, folder: isolation!.folder, startedAt, hosts }
  const recorder = new AccessRecorder(path, log)
  openLogs.set(id, recorder)
  return recorder
}

export function closeAccessLog(id: string) {
  openLogs.get(id)?.save()
  openLogs.delete(id)
}

export function keepNameInLog(dir: string, id: string, name: string) {
  const path = logPath(dir, id)
  if (existsSync(path)) writeSettings(path, { ...readSettings<object>(path, {}), name })
}

export function removeExpiredLogs(dir: string, now = Date.now()) {
  try {
    if (!existsSync(logsDir(dir))) return
    for (const file of readdirSync(logsDir(dir))) {
      const path = logsDir(dir) + '/' + file
      if (now - statSync(path).mtimeMs > keptMs) rmSync(path, { force: true })
    }
  } catch (error) {
    console.error('isolation log', error)
  }
}

export function readAccessLog(
  dir: string,
  id: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLog | undefined {
  if (!isGeneratedAgentId(id) || !existsSync(logPath(dir, id))) return
  openLogs.get(id)?.save()
  const { hosts, ...log } = readSettings<StoredLog>(logPath(dir, id), null!)
  return {
    ...log,
    agentId: id,
    name: currentNames.get(id) ?? log.name,
    ended: !currentNames.has(id),
    hostCount: hosts.length,
    hosts: hosts.sort((a, b) => b.lastAt - a.lastAt),
  }
}

export function listAccessLogs(
  dir: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLogSummary[] {
  removeExpiredLogs(dir)
  if (!existsSync(logsDir(dir))) return []
  return readdirSync(logsDir(dir))
    .flatMap((file) => {
      try {
        const log = readAccessLog(dir, file.replace(/\.json$/, ''), currentNames)
        if (!log) return []
        const { hosts: _hosts, ...summary } = log
        return summary
      } catch (error) {
        console.error('isolation log', file, error)
        return []
      }
    })
    .sort((a, b) => b.startedAt - a.startedAt)
}
