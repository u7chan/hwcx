import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import {
  accessLogDays,
  otherHosts,
  type AccessLog,
  type AccessLogSummary,
  type HostAccess,
} from '../../shared/access-log'
import { isProvider, type Agent } from '../../shared/project'
import { isGeneratedAgentId } from '../projects/agent-id'
import { readSettings, writeSettings } from '../settings'

type StoredLog = Omit<AccessLog, 'agentId' | 'ended' | 'hostCount'>
type LoggedAgent = Pick<Agent, 'id' | 'name' | 'provider' | 'model' | 'isolation'>

const maxHosts = 200
const maxHostLength = 260
const saveIntervalMs = 1000
const sweepIntervalMs = 3_600_000
const keptMs = accessLogDays * 86_400_000
const recorders = new Map<string, AccessRecorder>()

const logsDir = (dir: string) => dir + '/isolation-log'
const logPath = (dir: string, id: string) => `${logsDir(dir)}/${id}.json`

function isHostAccess(value: unknown): value is HostAccess {
  const { host, allowed, count, lastAt } = (value ?? {}) as Partial<HostAccess>
  return (
    typeof host === 'string' &&
    typeof allowed === 'boolean' &&
    Number.isFinite(count) &&
    Number.isFinite(lastAt)
  )
}

function readStoredLog(path: string): StoredLog | undefined {
  if (!existsSync(path)) return
  const log = readSettings<StoredLog | null>(path, null)
  const valid =
    typeof log?.name === 'string' &&
    isProvider(log.provider) &&
    typeof log.folder === 'string' &&
    Number.isFinite(log.startedAt) &&
    Array.isArray(log.hosts) &&
    log.hosts.every(isHostAccess)
  if (!valid) throw new Error('Unexpected access log: ' + path)
  return log
}

function isKept(timeMs: number, now = Date.now()) {
  return now - timeMs <= keptMs
}

function keptPart(log: StoredLog, now?: number): StoredLog | undefined {
  const hosts = log.hosts.filter(({ lastAt }) => isKept(lastAt, now))
  if (hosts.length || isKept(log.startedAt, now)) return { ...log, hosts }
}

const keyOf = ({ host, allowed }: Pick<HostAccess, 'host' | 'allowed'>) => allowed + ' ' + host

function addAccess(hosts: Map<string, HostAccess>, added: HostAccess) {
  const listed =
    added.host.length <= maxHostLength && (hosts.has(keyOf(added)) || hosts.size < maxHosts)
  const access = listed ? added : { ...added, host: otherHosts }
  const known = hosts.get(keyOf(access))
  hosts.set(keyOf(access), {
    ...access,
    count: access.count + (known?.count ?? 0),
    lastAt: Math.max(access.lastAt, known?.lastAt ?? 0),
  })
}

class AccessRecorder {
  private unsaved = new Map<string, HostAccess>()
  private pendingSave?: Timer
  private failed = false

  constructor(
    private readonly path: string,
    private readonly agent: Omit<StoredLog, 'startedAt' | 'hosts'>,
  ) {}

  record(host: string, allowed: boolean) {
    addAccess(this.unsaved, { host, allowed, count: 1, lastAt: Date.now() })
    this.pendingSave ??= setTimeout(() => this.save(), saveIntervalMs)
  }

  withUnsaved(stored: StoredLog | undefined): StoredLog {
    const log = (stored && keptPart(stored)) ?? {
      ...this.agent,
      name: stored?.name ?? this.agent.name,
      startedAt: Date.now(),
      hosts: [],
    }
    const hosts = new Map(log.hosts.map((access) => [keyOf(access), access]))
    for (const access of this.unsaved.values()) addAccess(hosts, access)
    return { ...log, hosts: [...hosts.values()] }
  }

  save() {
    clearTimeout(this.pendingSave)
    this.pendingSave = undefined
    try {
      const stored = readStoredLog(this.path)
      if (stored && !this.unsaved.size) return
      writeSettings(this.path, this.withUnsaved(stored))
      this.unsaved.clear()
      this.failed = false
    } catch (error) {
      if (!this.failed) console.error('isolation log', this.path, error)
      this.failed = true
    }
  }
}

function logFailure(action: () => void) {
  try {
    action()
  } catch (error) {
    console.error('isolation log', error)
  }
}

export function openAccessLog(dir: string, { id, name, provider, model, isolation }: LoggedAgent) {
  logFailure(() => mkdirSync(logsDir(dir), { recursive: true, mode: 0o700 }))
  const agent = { name, provider, model, folder: isolation!.folder }
  const recorder = new AccessRecorder(logPath(dir, id), agent)
  recorders.set(id, recorder)
  recorder.save()
  return recorder
}

export function closeAccessLog(id: string) {
  recorders.get(id)?.save()
  recorders.delete(id)
}

export function saveAccessLogs() {
  for (const recorder of recorders.values()) recorder.save()
}

export function keepNameInLog(dir: string, id: string, name: string) {
  logFailure(() => {
    const stored = readStoredLog(logPath(dir, id))
    if (stored) writeSettings(logPath(dir, id), { ...stored, name })
  })
}

function sweepLog(path: string, now: number) {
  let kept: StoredLog | undefined
  let stored: StoredLog | undefined
  try {
    stored = readStoredLog(path)
    kept = stored && keptPart(stored, now)
  } catch {
    if (isKept(statSync(path).mtimeMs, now)) return
  }
  if (!kept) rmSync(path, { force: true })
  else if (kept.hosts.length < stored!.hosts.length) writeSettings(path, kept)
}

export function removeExpiredLogs(dir: string, now = Date.now()) {
  logFailure(() => {
    if (!existsSync(logsDir(dir))) return
    for (const file of readdirSync(logsDir(dir)))
      logFailure(() => sweepLog(logsDir(dir) + '/' + file, now))
  })
}

export function expireAccessLogs(dir: string) {
  removeExpiredLogs(dir)
  setInterval(() => removeExpiredLogs(dir), sweepIntervalMs).unref()
}

export function readAccessLog(
  dir: string,
  id: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLog | undefined {
  if (!isGeneratedAgentId(id)) return
  const stored = readStoredLog(logPath(dir, id))
  const recorder = recorders.get(id)
  const log = recorder ? recorder.withUnsaved(stored) : stored && keptPart(stored)
  if (!log) return
  return {
    ...log,
    agentId: id,
    name: currentNames.get(id) ?? log.name,
    ended: !currentNames.has(id),
    hostCount: log.hosts.length,
    hosts: log.hosts.sort((a, b) => b.lastAt - a.lastAt),
  }
}

export function listAccessLogs(
  dir: string,
  currentNames: ReadonlyMap<string, string>,
): AccessLogSummary[] {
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
